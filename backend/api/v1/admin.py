"""
Admin panel API: login/logout, runtime settings, audit trail and password
change.

Sessions are server-side: the browser holds a random token in an HttpOnly,
SameSite=Strict cookie scoped to this router's path, and the database holds
only its SHA-256. State-changing requests must also carry a custom header,
which a cross-site form cannot send.
"""
import asyncio
import hashlib
import hmac
import logging
import os
from datetime import datetime
from typing import Literal, Optional
from uuid import UUID

from access import ADMIN_COOKIE, client_key, cookie_values, token_state
from admin_auth import (
    DUMMY_PASSWORD_HASH,
    MAX_PASSWORD_LENGTH,
    hash_password,
    hash_session_token,
    login_rate_limiter,
    password_problem,
    verify_password,
)
from config import Settings, get_settings
from dependencies import (
    get_admin_repository,
    get_docx_template_repository,
    get_http_client,
    get_job_repository,
    get_project_repository,
    get_token_repository,
    get_user_repository,
)
from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, Response, UploadFile
from llm_prompts import QWEN3_NO_THINK, TRANSLATION_OUTPUT_CONTRACT
from pydantic import BaseModel, Field, field_validator
from repositories.admin_repository import AdminRepository
from repositories.docx_template_repository import DocxTemplateRepository
from repositories.job_repository import JobRepository
from repositories.project_repository import ProjectRepository
from repositories.token_repository import NegativeBalanceError, TokenRepository
from repositories.user_repository import UsernameTakenError, UserRepository
from runtime_settings import (
    MAX_DAILY_TOKENS,
    PORTUGUESE_WHISPER_MODELS,
    WHISPER_LANGUAGE_CODES,
    RuntimeSettings,
    normalize_llm_url,
)
from services.error_log import MAX_ENTRIES, clear_errors, list_errors
from services.expiry import extension_error, job_expires_at
from services.llm_status import display_url, llm_status
from services.processing_info import processing_info
from services.runtime_settings_service import RuntimeSettingsService
from services.user_service import UserService
from sessions import close_admin_sessions, open_admin_session
from utils.docx_template import MARKERS, MAX_TEMPLATE_BYTES, TemplateError, check_template

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/admin")

# Set and cleared in sessions.py, for the whole API (the administrator opens
# users' audios and projects in the app).
SESSION_COOKIE = ADMIN_COOKIE
CSRF_HEADER = "x-meetmemo-admin"

_rate_limiter = login_rate_limiter


class LoginRequest(BaseModel):
    """Admin login credentials."""
    username: str = Field(min_length=1, max_length=200)
    password: str = Field(min_length=1, max_length=MAX_PASSWORD_LENGTH)


class LlmCheckRequest(BaseModel):
    """An LLM server to check before it is saved: which models it has."""
    llm_mode: Literal["local", "external"]
    llm_external_url: Optional[str] = Field(default=None, max_length=500)
    llm_model_name: Optional[str] = Field(default=None, max_length=200)

    @field_validator("llm_external_url", mode="before")
    @classmethod
    def _url(cls, url):
        if url is not None and not isinstance(url, str):
            raise ValueError("the address must be text")
        return normalize_llm_url(url)


class PasswordChangeRequest(BaseModel):
    """Admin password change."""
    current_password: str = Field(min_length=1, max_length=MAX_PASSWORD_LENGTH)
    new_password: str = Field(min_length=1, max_length=MAX_PASSWORD_LENGTH)


def _client_key(request: Request) -> str:
    return client_key(request)


async def _verify_password(password: str, stored_hash: str) -> bool:
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(None, verify_password, password, stored_hash)


def require_admin_header(request: Request) -> None:
    """Reject state-changing requests that lack the custom admin header."""
    if request.headers.get(CSRF_HEADER) != "1":
        raise HTTPException(status_code=403, detail="Missing admin request header")


async def require_admin(
    request: Request, repo: AdminRepository = Depends(get_admin_repository)
) -> dict:
    """Resolve the logged-in admin from the session cookie, or 401."""
    for token in cookie_values(request, SESSION_COOKIE):
        token_hash = hash_session_token(token)
        session = await repo.get_session(token_hash)
        if session:
            return {"username": session["username"], "token_hash": token_hash}
    raise HTTPException(status_code=401, detail="Not authenticated")


@router.get("/status")
async def admin_status(repo: AdminRepository = Depends(get_admin_repository)) -> dict:
    """Whether an admin account exists (public)."""
    return {"configured": await repo.get_credentials() is not None}


@router.post("/login", dependencies=[Depends(require_admin_header)])
async def login(
    body: LoginRequest,
    request: Request,
    response: Response,
    repo: AdminRepository = Depends(get_admin_repository),
    users: UserRepository = Depends(get_user_repository),
    settings: Settings = Depends(get_settings),
) -> dict:
    """Start an admin session (the app signs in through /auth/login; kept for scripts)."""
    client = _client_key(request)
    credentials = await repo.get_credentials()
    if credentials is None:
        raise HTTPException(
            status_code=503,
            detail="Admin account not configured. Set ADMIN_PASSWORD and restart the backend.",
        )
    if not _rate_limiter.attempt(client, body.username):
        raise HTTPException(
            status_code=429, detail="Too many failed attempts. Try again later."
        )

    username_ok = hmac.compare_digest(
        body.username.encode("utf-8"), credentials["username"].encode("utf-8")
    )
    # Always run the (slow) hash check so timing doesn't reveal the username.
    stored_hash = credentials["password_hash"] if username_ok else DUMMY_PASSWORD_HASH
    password_ok = await _verify_password(body.password, stored_hash)
    if not (username_ok and password_ok):
        logger.warning("Failed admin login from %s", client)
        raise HTTPException(status_code=401, detail="Invalid username or password.")

    _rate_limiter.reset(client, body.username)
    await open_admin_session(
        request, response, users, repo, credentials["username"], settings.admin_session_hours
    )
    logger.info("Admin %s logged in from %s", credentials["username"], client)
    return {"username": credentials["username"]}


@router.post("/logout", status_code=204, dependencies=[Depends(require_admin_header)])
async def logout(
    request: Request, repo: AdminRepository = Depends(get_admin_repository)
) -> Response:
    """End the current admin session (idempotent)."""
    response = Response(status_code=204)
    await close_admin_sessions(request, response, repo)
    return response


@router.get("/session")
async def session(admin: dict = Depends(require_admin)) -> dict:
    """The logged-in admin."""
    return {"username": admin["username"]}


@router.get("/settings")
async def get_runtime_settings(
    _admin: dict = Depends(require_admin),
    repo: AdminRepository = Depends(get_admin_repository),
    settings: Settings = Depends(get_settings),
) -> dict:
    """Current runtime settings, their defaults, and the restart-only config."""
    service = RuntimeSettingsService(settings, repo)
    system = settings.system_info()
    return {
        "settings": (await service.get()).model_dump(),
        "defaults": service.defaults().model_dump(),
        "allowed_models": service.allowed_models(),
        "allowed_diarization_models": service.allowed_diarization_models(),
        "allowed_portuguese_whisper_models": list(PORTUGUESE_WHISPER_MODELS),
        "languages": sorted(WHISPER_LANGUAGE_CODES),
        # The address of the "local Ollama" choice (set in the environment).
        "llm_local_url": display_url(settings.llm_local_url),
        "restart_only": {
            "hardware_profile": system["resolved_profile"],
            "device": system["device"],
            "compute_type": system["compute_type"],
        },
        # Prompt parts the code depends on, shown read-only.
        "fixed_prompts": {
            "translation_output_contract": TRANSLATION_OUTPUT_CONTRACT,
            "qwen3_no_think": QWEN3_NO_THINK,
        },
    }


@router.put("/settings", dependencies=[Depends(require_admin_header)])
async def update_runtime_settings(
    body: RuntimeSettings,
    admin: dict = Depends(require_admin),
    repo: AdminRepository = Depends(get_admin_repository),
    settings: Settings = Depends(get_settings),
) -> dict:
    """Replace the runtime settings; applies to jobs started from now on."""
    service = RuntimeSettingsService(settings, repo)
    try:
        changed = await service.update(body, admin["username"])
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    return {"settings": (await service.get()).model_dump(), "changed": changed}


@router.get("/llm-status")
async def get_llm_status(
    _admin: dict = Depends(require_admin),
    repo: AdminRepository = Depends(get_admin_repository),
    settings: Settings = Depends(get_settings),
    client=Depends(get_http_client),
) -> dict:
    """Whether the LLM server answers, the configured model and what it has loaded.

    Only status endpoints are asked (short timeouts): checking never makes the
    server load a model. The URL is reported without credentials and the API
    key never leaves the backend.
    """
    service = RuntimeSettingsService(settings, repo)
    return await llm_status(client, (await service.get()).llm_connection(settings))


@router.post("/llm-status/check", dependencies=[Depends(require_admin_header)])
async def check_llm_server(
    body: LlmCheckRequest,
    _admin: dict = Depends(require_admin),
    settings: Settings = Depends(get_settings),
    client=Depends(get_http_client),
) -> dict:
    """Whether an LLM server (not saved yet) answers, and the models it has.

    Only read-only status endpoints of the given address are asked, with
    short timeouts, by the administrator alone.
    """
    if body.llm_mode == "external" and not body.llm_external_url:
        raise HTTPException(status_code=422, detail="Enter the LLM server's address.")
    candidate = RuntimeSettings(
        whisper_model_name=settings.whisper_model_name,
        llm_mode=body.llm_mode,
        llm_external_url=body.llm_external_url,
        llm_model_name=body.llm_model_name,
    )
    return await llm_status(client, candidate.llm_connection(settings))


@router.get("/audit")
async def audit_log(
    limit: int = Query(default=100, ge=1, le=500),
    actor: Optional[str] = Query(default=None, max_length=200),
    _admin: dict = Depends(require_admin),
    repo: AdminRepository = Depends(get_admin_repository),
) -> list[dict]:
    """The change history (settings, accounts, and every user's changes), newest first."""
    return await repo.list_audit(limit, actor or None)


@router.get("/audit/actors")
async def audit_actors(
    _admin: dict = Depends(require_admin),
    repo: AdminRepository = Depends(get_admin_repository),
) -> list[str]:
    """Who has entries in the audit trail (to read one's alone)."""
    return await repo.audit_actors()


@router.get("/errors")
async def error_log(
    limit: int = Query(default=200, ge=1, le=MAX_ENTRIES),
    _admin: dict = Depends(require_admin),
) -> list[dict]:
    """The server's and the browsers' errors, newest first."""
    return await list_errors(limit)


@router.delete("/errors", dependencies=[Depends(require_admin_header)])
async def clear_error_log(
    admin: dict = Depends(require_admin),
    repo: AdminRepository = Depends(get_admin_repository),
) -> dict:
    """Empty the error log (kept in the audit trail)."""
    deleted = await clear_errors()
    await repo.record_audit(admin["username"], "error_log_cleared", deleted, None)
    return {"deleted": deleted}


@router.post("/password", status_code=204, dependencies=[Depends(require_admin_header)])
async def change_password(
    body: PasswordChangeRequest,
    admin: dict = Depends(require_admin),
    repo: AdminRepository = Depends(get_admin_repository),
) -> Response:
    """Change the admin password and sign out every other session."""
    credentials = await repo.get_credentials()
    if credentials is None or not await _verify_password(
        body.current_password, credentials["password_hash"]
    ):
        raise HTTPException(status_code=403, detail="Current password is incorrect.")
    problem = password_problem(body.new_password)
    if problem:
        raise HTTPException(status_code=422, detail=problem)
    if body.new_password == body.current_password:
        raise HTTPException(
            status_code=422, detail="New password must differ from the current one."
        )

    loop = asyncio.get_running_loop()
    new_hash = await loop.run_in_executor(None, hash_password, body.new_password)
    await repo.update_password(admin["username"], new_hash, admin["token_hash"])
    logger.info("Admin %s changed the password", admin["username"])
    return Response(status_code=204)


# ============================================================================
# User accounts
# ============================================================================

USERNAME_PATTERN = r"^[A-Za-z0-9._@-]{3,100}$"


MAX_TOKEN_CHANGE = 10000


class UserCreateRequest(BaseModel):
    """A new user account, with a temporary password and a starting balance."""
    username: str = Field(pattern=USERNAME_PATTERN)
    display_name: str = Field(min_length=1, max_length=200)
    password: str = Field(min_length=1, max_length=MAX_PASSWORD_LENGTH)
    initial_tokens: int = Field(default=0, ge=0, le=MAX_TOKEN_CHANGE)
    # None: follow the panel's default daily quota.
    daily_token_quota: Optional[int] = Field(default=None, ge=0, le=MAX_DAILY_TOKENS)


class DailyQuotaRequest(BaseModel):
    """The account's own daily quota, or None to follow the panel's default."""
    daily_token_quota: Optional[int] = Field(ge=0, le=MAX_DAILY_TOKENS)


class UnlimitedTokensRequest(BaseModel):
    """Whether the account is never charged for transcriptions."""
    unlimited_tokens: bool


class TokenChangeRequest(BaseModel):
    """Tokens to give (positive) or take (negative), with an optional reason."""
    delta: int = Field(ge=-MAX_TOKEN_CHANGE, le=MAX_TOKEN_CHANGE)
    note: Optional[str] = Field(default=None, max_length=500)

    @field_validator("delta")
    @classmethod
    def _not_zero(cls, delta: int) -> int:
        if delta == 0:
            raise ValueError("delta must not be zero")
        return delta

    @field_validator("note", mode="before")
    @classmethod
    def _strip(cls, note):
        if isinstance(note, str):
            return note.strip() or None
        return note


class UserUpdateRequest(BaseModel):
    """Changes to an account; omitted fields stay as they are."""
    display_name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    is_active: Optional[bool] = None


class PasswordResetRequest(BaseModel):
    """A temporary password the user must replace at next login."""
    password: str = Field(min_length=1, max_length=MAX_PASSWORD_LENGTH)


def get_user_service(settings: Settings = Depends(get_settings)) -> UserService:
    """UserService dependency."""
    return UserService(settings)


async def _user_or_404(users: UserRepository, user_uuid: UUID) -> dict:
    user = await users.get(str(user_uuid))
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    return user


@router.get("/users")
async def list_users(
    _admin: dict = Depends(require_admin),
    users: UserRepository = Depends(get_user_repository),
) -> list[dict]:
    """Every account, with how many projects and audios it owns."""
    return await users.list_with_counts()


@router.post("/users", status_code=201, dependencies=[Depends(require_admin_header)])
async def create_user(
    body: UserCreateRequest,
    admin: dict = Depends(require_admin),
    repo: AdminRepository = Depends(get_admin_repository),
    service: UserService = Depends(get_user_service),
    users: UserRepository = Depends(get_user_repository),
    tokens: TokenRepository = Depends(get_token_repository),
) -> dict:
    """Create an account; the user must choose a new password at first login."""
    problem = password_problem(body.password)
    if problem:
        raise HTTPException(status_code=422, detail=problem)
    # Everyone signs in on the same page: the administrator's username must
    # stay unambiguous.
    credentials = await repo.get_credentials()
    if credentials and body.username.lower() == credentials["username"].lower():
        raise HTTPException(
            status_code=409, detail="This username is reserved for the administrator."
        )
    try:
        user = await service.create(body.username, body.display_name.strip(), body.password)
    except UsernameTakenError as e:
        raise HTTPException(status_code=409, detail="This username is already taken.") from e
    await repo.record_audit(admin["username"], "user_created", None, user["username"])
    if body.initial_tokens:
        user["token_balance"] = await tokens.adjust(
            str(user["uuid"]), body.initial_tokens, admin["username"], "Initial tokens"
        )
        await repo.record_audit(
            admin["username"], "user_tokens", 0, user["token_balance"]
        )
    if body.daily_token_quota is not None:
        user = await users.set_daily_quota(str(user["uuid"]), body.daily_token_quota)
        await repo.record_audit(
            admin["username"], "user_daily_tokens", None, body.daily_token_quota
        )
    logger.info("Admin %s created user %s", admin["username"], user["username"])
    return user


@router.patch("/users/{user_uuid}", dependencies=[Depends(require_admin_header)])
async def update_user(
    user_uuid: UUID,
    body: UserUpdateRequest,
    admin: dict = Depends(require_admin),
    repo: AdminRepository = Depends(get_admin_repository),
    users: UserRepository = Depends(get_user_repository),
) -> dict:
    """Rename an account or (de)activate it; deactivating signs the user out."""
    before = await _user_or_404(users, user_uuid)
    user = await users.update(str(user_uuid), body.display_name, body.is_active)
    if body.display_name is not None and body.display_name != before["display_name"]:
        await repo.record_audit(
            admin["username"], "user_renamed", before["display_name"], user["display_name"]
        )
    if body.is_active is not None and body.is_active != before["is_active"]:
        key = "user_activated" if body.is_active else "user_deactivated"
        await repo.record_audit(admin["username"], key, None, user["username"])
    return user


@router.post(
    "/users/{user_uuid}/password", status_code=204, dependencies=[Depends(require_admin_header)]
)
async def reset_user_password(
    user_uuid: UUID,
    body: PasswordResetRequest,
    admin: dict = Depends(require_admin),
    repo: AdminRepository = Depends(get_admin_repository),
    users: UserRepository = Depends(get_user_repository),
    service: UserService = Depends(get_user_service),
) -> Response:
    """Set a temporary password and sign the user out everywhere."""
    user = await _user_or_404(users, user_uuid)
    problem = password_problem(body.password)
    if problem:
        raise HTTPException(status_code=422, detail=problem)
    await service.reset_password(str(user_uuid), body.password)
    await repo.record_audit(admin["username"], "user_password_reset", None, user["username"])
    return Response(status_code=204)


@router.delete("/users/{user_uuid}", status_code=204, dependencies=[Depends(require_admin_header)])
async def delete_user(
    user_uuid: UUID,
    admin: dict = Depends(require_admin),
    repo: AdminRepository = Depends(get_admin_repository),
    users: UserRepository = Depends(get_user_repository),
    service: UserService = Depends(get_user_service),
) -> Response:
    """Delete the account and every audio, project and file it owns."""
    user = await _user_or_404(users, user_uuid)
    await service.delete(str(user_uuid))
    await repo.record_audit(admin["username"], "user_deleted", user["username"], None)
    logger.info("Admin %s deleted user %s", admin["username"], user["username"])
    return Response(status_code=204)


@router.get("/users/{user_uuid}/content")
async def user_content(
    user_uuid: UUID,
    _admin: dict = Depends(require_admin),
    users: UserRepository = Depends(get_user_repository),
    settings: Settings = Depends(get_settings),
) -> dict:
    """The account's projects and audios (outside projects), to open in the app."""
    await _user_or_404(users, user_uuid)
    runtime = await RuntimeSettingsService(settings).get()
    return await users.content(str(user_uuid), runtime.job_retention_hours)


class ExpiryRequest(BaseModel):
    """The new date an audio or project is deleted on (with its time zone)."""

    expires_at: datetime


def _check_extension(current: datetime, new: datetime) -> None:
    error = extension_error(current, new)
    if error:
        raise HTTPException(status_code=422, detail=error)


@router.get("/jobs/{job_uuid}/processing")
async def job_processing_info(
    job_uuid: UUID,
    _admin: dict = Depends(require_admin),
    jobs: JobRepository = Depends(get_job_repository),
) -> dict:
    """How an audio was processed: its models, language and the settings used."""
    job = await jobs.get(str(job_uuid))
    if not job:
        raise HTTPException(status_code=404, detail="Audio not found")
    return processing_info(
        job,
        await jobs.get_transcription(str(job_uuid)),
        await jobs.get_diarization(str(job_uuid)),
    )


async def extend_audio(  # pylint: disable=too-many-arguments,too-many-positional-arguments
    job_uuid: str,
    expires_at: datetime,
    actor: str,
    repo: AdminRepository,
    jobs: JobRepository,
    settings: Settings,
) -> dict:
    """Keep an audio (outside a project) until a later date, in the audit trail."""
    job = await jobs.get(job_uuid)
    if not job:
        raise HTTPException(status_code=404, detail="Audio not found")
    if job.get("project_uuid"):
        raise HTTPException(
            status_code=409,
            detail="This audio lives until its project expires: extend the project instead",
        )
    runtime = await RuntimeSettingsService(settings).get()
    current = job_expires_at(job, runtime.job_retention_hours)
    _check_extension(current, expires_at)
    if not await jobs.set_expiry(job_uuid, expires_at):
        raise HTTPException(status_code=404, detail="Audio not found")
    await repo.record_audit(
        actor, "expiry_job",
        f"{job['file_name']}: {current.isoformat()}",
        f"{job['file_name']}: {expires_at.isoformat()}",
    )
    logger.info("%s extended audio %s to %s", actor, job_uuid, expires_at)
    return {"expires_at": expires_at}


@router.put("/jobs/{job_uuid}/expiry", dependencies=[Depends(require_admin_header)])
async def extend_job_expiry(  # pylint: disable=too-many-arguments,too-many-positional-arguments
    job_uuid: UUID,
    body: ExpiryRequest,
    admin: dict = Depends(require_admin),
    repo: AdminRepository = Depends(get_admin_repository),
    jobs: JobRepository = Depends(get_job_repository),
    settings: Settings = Depends(get_settings),
) -> dict:
    """Keep an audio (outside a project) until a later date."""
    return await extend_audio(str(job_uuid), body.expires_at, admin["username"], repo, jobs,
                              settings)


@router.put("/projects/{project_uuid}/expiry", dependencies=[Depends(require_admin_header)])
async def extend_project_expiry(
    project_uuid: UUID,
    body: ExpiryRequest,
    admin: dict = Depends(require_admin),
    repo: AdminRepository = Depends(get_admin_repository),
    projects: ProjectRepository = Depends(get_project_repository),
) -> dict:
    """Keep a project (and its audios) until a later date."""
    project = await projects.get(str(project_uuid))
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    _check_extension(project["expires_at"], body.expires_at)
    updated = await projects.set_expiry(str(project_uuid), body.expires_at)
    if not updated:
        raise HTTPException(status_code=404, detail="Project not found")
    await repo.record_audit(
        admin["username"], "expiry_project",
        f"{project['name']}: {project['expires_at'].isoformat()}",
        f"{project['name']}: {updated['expires_at'].isoformat()}",
    )
    logger.info(
        "Admin %s extended project %s to %s",
        admin["username"], project_uuid, updated["expires_at"],
    )
    return {"expires_at": updated["expires_at"]}


@router.post("/users/{user_uuid}/tokens", dependencies=[Depends(require_admin_header)])
async def change_user_tokens(
    user_uuid: UUID,
    body: TokenChangeRequest,
    admin: dict = Depends(require_admin),
    repo: AdminRepository = Depends(get_admin_repository),
    users: UserRepository = Depends(get_user_repository),
    tokens: TokenRepository = Depends(get_token_repository),
) -> dict:
    """Give or take tokens; the balance never drops below zero."""
    user = await _user_or_404(users, user_uuid)
    try:
        balance = await tokens.adjust(str(user_uuid), body.delta, admin["username"], body.note)
    except NegativeBalanceError as e:
        raise HTTPException(
            status_code=409,
            detail=f"The user has only {e.args[0]} token(s); the balance cannot go below zero.",
        ) from e
    if balance is None:
        raise HTTPException(status_code=404, detail="User not found")
    await repo.record_audit(
        admin["username"], "user_tokens", user["token_balance"], balance
    )
    logger.info(
        "Admin %s changed %s's tokens by %+d to %d",
        admin["username"], user["username"], body.delta, balance,
    )
    return token_state(await users.get(str(user_uuid)))


@router.put("/users/{user_uuid}/daily-quota", dependencies=[Depends(require_admin_header)])
async def set_user_daily_quota(
    user_uuid: UUID,
    body: DailyQuotaRequest,
    admin: dict = Depends(require_admin),
    repo: AdminRepository = Depends(get_admin_repository),
    users: UserRepository = Depends(get_user_repository),
) -> dict:
    """Give the account its own daily quota, or make it follow the panel's default (null)."""
    before = await _user_or_404(users, user_uuid)
    user = await users.set_daily_quota(str(user_uuid), body.daily_token_quota)
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")
    if before["daily_token_quota"] != user["daily_token_quota"]:
        await repo.record_audit(
            admin["username"], "user_daily_tokens",
            before["daily_token_quota"], user["daily_token_quota"],
        )
    return {"daily_token_quota": user["daily_token_quota"], **token_state(user)}


@router.put("/users/{user_uuid}/unlimited-tokens", dependencies=[Depends(require_admin_header)])
async def set_user_unlimited_tokens(
    user_uuid: UUID,
    body: UnlimitedTokensRequest,
    admin: dict = Depends(require_admin),
    repo: AdminRepository = Depends(get_admin_repository),
    users: UserRepository = Depends(get_user_repository),
) -> dict:
    """Give the account unlimited tokens (never charged), or take them away.

    Its extra balance and daily quota stay as they are, and count again once
    the account is no longer unlimited.
    """
    before = await _user_or_404(users, user_uuid)
    user = await users.set_unlimited_tokens(str(user_uuid), body.unlimited_tokens)
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")
    if before["unlimited_tokens"] != user["unlimited_tokens"]:
        key = "user_unlimited_on" if user["unlimited_tokens"] else "user_unlimited_off"
        await repo.record_audit(admin["username"], key, None, user["username"])
        logger.info(
            "Admin %s %s unlimited tokens for %s", admin["username"],
            "granted" if user["unlimited_tokens"] else "removed", user["username"],
        )
    return token_state(user)


@router.get("/users/{user_uuid}/tokens")
async def user_token_history(
    user_uuid: UUID,
    limit: int = Query(default=200, ge=1, le=1000),
    _admin: dict = Depends(require_admin),
    users: UserRepository = Depends(get_user_repository),
    tokens: TokenRepository = Depends(get_token_repository),
) -> dict:
    """The tokens (extra balance and today's quota) and every movement, newest first."""
    user = await _user_or_404(users, user_uuid)
    return {
        **token_state(user),
        "daily_token_quota": user["daily_token_quota"],
        "transactions": await tokens.history(str(user_uuid), limit),
    }


@router.get("/docx-template")
async def docx_template_status(
    _admin: dict = Depends(require_admin),
    templates: DocxTemplateRepository = Depends(get_docx_template_repository),
) -> dict:
    """The Word template of the transcript export (None: built-in layout) and its markers."""
    return {"template": await templates.status(), "markers": list(MARKERS)}


@router.put("/docx-template", dependencies=[Depends(require_admin_header)])
async def upload_docx_template(
    file: UploadFile = File(...),
    admin: dict = Depends(require_admin),
    repo: AdminRepository = Depends(get_admin_repository),
    templates: DocxTemplateRepository = Depends(get_docx_template_repository),
) -> dict:
    """Use this Word document (.docx) as the template of the transcript export."""
    content = await file.read(MAX_TEMPLATE_BYTES + 1)
    try:
        content = check_template(content)  # a .dotx is kept as the .docx it holds
    except TemplateError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    # Only the name, not a path the browser may send.
    name = os.path.basename((file.filename or "").replace("\\", "/"))[:255] or "template.docx"
    before = await templates.status()
    status = await templates.save(name, content, hashlib.sha256(content).hexdigest(),
                                  admin["username"])
    await repo.record_audit(
        admin["username"], "docx_template_uploaded",
        before and {"file_name": before["file_name"], "sha256": before["sha256"]},
        {"file_name": name, "sha256": status["sha256"]},
    )
    logger.info("Admin %s imported the Word template %s (sha256 %s)",
                admin["username"], name, status["sha256"])
    return {"template": status, "markers": list(MARKERS)}


@router.delete("/docx-template", dependencies=[Depends(require_admin_header)])
async def delete_docx_template(
    admin: dict = Depends(require_admin),
    repo: AdminRepository = Depends(get_admin_repository),
    templates: DocxTemplateRepository = Depends(get_docx_template_repository),
) -> dict:
    """Export the transcript in the built-in layout again."""
    before = await templates.status()
    if before and await templates.delete():
        await repo.record_audit(
            admin["username"], "docx_template_removed",
            {"file_name": before["file_name"], "sha256": before["sha256"]}, None,
        )
        logger.info("Admin %s removed the Word template", admin["username"])
    return {"template": None, "markers": list(MARKERS)}
