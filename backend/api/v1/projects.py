"""
Projects router: group several audios under one case, process them with the
server-side queue, and delete everything when the project expires.
"""
import logging
import os
import uuid as uuid_lib
from datetime import datetime, timedelta, timezone
from typing import Optional
from uuid import UUID

import aiofiles.os as aioos
import asyncpg
from access import (
    NO_TOKENS_DETAIL,
    Principal,
    authorize_path,
    get_principal,
    require_request_header,
    require_user,
)
from config import Settings, get_settings
from database import InsufficientTokensError
from dependencies import (
    get_audio_service,
    get_call_record_repository,
    get_project_repository,
    get_user_repository,
)
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile
from pydantic import BaseModel, Field, field_validator
from repositories.call_record_repository import CallRecordRepository
from repositories.project_repository import ProjectRepository
from runtime_settings import AUTO_DETECT, WHISPER_LANGUAGE_CODES
from services.eta import eta_fields, job_remaining, load_step_rates, queue_remaining
from services.expiry import NEVER_EXPIRES
from services.project_service import MAX_FILES_PER_UPLOAD, ProjectService, audio_status
from services.runtime_settings_service import RuntimeSettingsService
from utils.call_record_text import call_names, national_number

logger = logging.getLogger(__name__)

router = APIRouter(dependencies=[Depends(require_request_header), Depends(authorize_path)])


class ProjectRequest(BaseModel):
    """A project's editable details."""

    name: str = Field(min_length=1, max_length=200)
    reference: Optional[str] = Field(default=None, max_length=100)
    description: Optional[str] = Field(default=None, max_length=2000)
    nai: Optional[str] = Field(default=None, max_length=100)
    operator: Optional[str] = Field(default=None, max_length=100)

    @field_validator("name", "reference", "description", "nai", "operator", mode="before")
    @classmethod
    def _strip(cls, value):
        if isinstance(value, str):
            value = value.strip()
            return value or None
        return value


class NewProjectRequest(ProjectRequest):
    """A new project: its details, and whether it never expires."""

    never_expires: bool = False


def get_project_service(
    settings: Settings = Depends(get_settings),
    repo: ProjectRepository = Depends(get_project_repository),
    audio_service=Depends(get_audio_service),
) -> ProjectService:
    """ProjectService dependency."""
    return ProjectService(settings, repo, audio_service)


def _queue(request: Request):
    """The running project queue, if the app started one."""
    return getattr(request.app.state, "project_queue", None)


async def _require_unlimited(users, principal: Principal) -> None:
    account = await users.get(principal.user_uuid)
    if not (account and account.get("unlimited_tokens")):
        raise HTTPException(
            status_code=403,
            detail="Only users with unlimited tokens may have projects that never expire.",
        )


async def _project_or_404(repo: ProjectRepository, project_uuid: UUID) -> dict:
    project = await repo.get(project_uuid)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


@router.get("/projects")
async def list_projects(
    principal: Principal = Depends(get_principal),
    repo: ProjectRepository = Depends(get_project_repository),
    settings: Settings = Depends(get_settings),
) -> dict:
    """The caller's unexpired projects (everyone's for the administrator), newest first."""
    runtime = await RuntimeSettingsService(settings).get()
    owner = None if principal.is_admin else principal.user_uuid
    return {
        "projects": await repo.list_active(owner),
        "retention_days": runtime.project_retention_days,
    }


@router.post("/projects", status_code=201)
async def create_project(
    body: NewProjectRequest,
    principal: Principal = Depends(require_user),
    service: ProjectService = Depends(get_project_service),
    users=Depends(get_user_repository),
) -> dict:
    """
    Create a project; it expires after the retention set in the admin panel,
    or never, if its user has unlimited tokens and asks for that.
    """
    if body.never_expires:
        await _require_unlimited(users, principal)
    return await service.create(
        body.name, body.reference, body.description, principal.user_uuid, body.never_expires,
        nai=body.nai, operator=body.operator,
    )


@router.get("/projects/{project_uuid}")
async def get_project(  # pylint: disable=too-many-arguments,too-many-positional-arguments
    project_uuid: UUID,
    request: Request,
    principal: Principal = Depends(get_principal),
    repo: ProjectRepository = Depends(get_project_repository),
    settings: Settings = Depends(get_settings),
    records: CallRecordRepository = Depends(get_call_record_repository),
) -> dict:
    """A project with the status of each of its audios (and who called whom)."""
    project = await _project_or_404(repo, project_uuid)
    queue = _queue(request)
    current = queue.current_job if queue else None
    order = [job for job in await repo.queue_order() if job != current]
    audios = [audio_status(job, current, order) for job in await repo.jobs(project_uuid)]
    await add_estimates(repo, settings, audios, current, order)
    calls = await records.summaries([audio["uuid"] for audio in audios])
    targets = await repo.named_numbers(project_uuid, "targets")
    contacts = await repo.named_numbers(project_uuid, "contacts")
    for audio in audios:
        summary = calls.get(audio["uuid"])
        audio["call"] = {
            **{key: summary.get(key) for key in CALL_LIST_FIELDS},
            **call_names(summary, targets, contacts),
        } if summary else None
        audio["has_summary"] = await aioos.path.exists(
            os.path.join(settings.summary_dir, f"{audio['uuid']}.txt")
        )
    return {**project, "audios": audios, "controls": await repo.controls(project_uuid),
            "targets": targets, "contacts": contacts,
            "members": await repo.members(str(project_uuid)),
            # Its owner or the administrator: may delete it and say who else has access.
            "can_manage": principal.may_access(project.get("user_uuid"))}


# What the list of a project's audios shows of each call record.
CALL_LIST_FIELDS = ("caller", "callee", "start", "duration_seconds", "target_product_number",
                    "target")


async def add_estimates(
    repo: ProjectRepository, settings: Settings, audios: list[dict],
    current: Optional[str], order: list[str],
) -> None:
    """
    How long each audio still being processed or waiting has left: the one
    being processed, what it has left; one in the queue, what the audio being
    processed and those queued ahead of it have left, then its own processing.
    """
    now = datetime.now(timezone.utc)
    pending = [a for a in audios if a["status"] in ("processing", "queued")]
    for audio in audios:
        audio.update(eta_fields(None, now))
    if not pending:
        return
    rows = await repo.estimate_rows(
        list({*order, *([current] if current else []), *(a["uuid"] for a in pending)})
    )
    rates = await load_step_rates()
    runtime = await RuntimeSettingsService(settings).get()
    queued = queue_remaining(
        rows.get(current) if current else None,
        [rows[uuid] for uuid in order if uuid in rows],
        rates, runtime, now,
    )
    for audio in pending:
        if audio["status"] == "queued":
            seconds = queued.get(audio["uuid"])
        elif audio["uuid"] in rows:
            seconds = job_remaining(rows[audio["uuid"]], rates, runtime, now)
        else:
            seconds = None
        audio.update(eta_fields(seconds, now))


@router.patch("/projects/{project_uuid}")
async def update_project(
    project_uuid: UUID,
    body: ProjectRequest,
    repo: ProjectRepository = Depends(get_project_repository),
) -> dict:
    """Change a project's name, reference or description (not its expiry)."""
    project = await repo.update(project_uuid, body.name, body.reference, body.description,
                                body.nai, body.operator)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


class NamedNumbersRequest(BaseModel):
    """A name of the project and its phone numbers (a target, or a contact)."""

    name: str = Field(min_length=1, max_length=200)
    numbers: list[str] = Field(min_length=1, max_length=50)

    @field_validator("name", mode="before")
    @classmethod
    def _strip_name(cls, value):
        return value.strip() if isinstance(value, str) else value

    @field_validator("numbers")
    @classmethod
    def _clean_numbers(cls, value: list[str]) -> list[str]:
        numbers = [n.strip() for n in value if n.strip()]
        if not numbers:
            raise ValueError("A name needs at least one number")
        if any(len(n) > 40 for n in numbers):
            raise ValueError("A number is too long")
        return list(dict.fromkeys(numbers))


class TargetsRequest(BaseModel):
    """All the project's targets (replacing the ones it had)."""

    targets: list[NamedNumbersRequest] = Field(max_length=100)


class ContactsRequest(BaseModel):
    """All the project's contacts (replacing the ones it had)."""

    contacts: list[NamedNumbersRequest] = Field(max_length=500)


async def _set_named_numbers(
    repo: ProjectRepository, project_uuid: UUID, kind: str, entries: list[NamedNumbersRequest]
) -> list[dict]:
    """
    Keep which name each phone number belongs to: a name may have several
    numbers, a number (with or without 351) only one name, and no name twice.
    """
    names: set[str] = set()
    owner: dict[str, str] = {}
    for entry in entries:
        if entry.name.casefold() in names:
            raise HTTPException(status_code=422, detail=f"Duplicate name: {entry.name}")
        names.add(entry.name.casefold())
        for number in entry.numbers:
            key = national_number(number)
            if key in owner and owner[key] != entry.name:
                raise HTTPException(
                    status_code=422,
                    detail=f"The number {number} has two names: {owner[key]}, {entry.name}",
                )
            owner[key] = entry.name
    saved = [entry.model_dump() for entry in entries]
    if not await repo.set_named_numbers(str(project_uuid), kind, saved):
        raise HTTPException(status_code=404, detail="Project not found")
    return saved


@router.put("/projects/{project_uuid}/targets")
async def set_project_targets(
    project_uuid: UUID,
    body: TargetsRequest,
    repo: ProjectRepository = Depends(get_project_repository),
) -> list[dict]:
    """Set the project's targets: the name each target of the calls belongs to."""
    return await _set_named_numbers(repo, project_uuid, "targets", body.targets)


@router.put("/projects/{project_uuid}/contacts")
async def set_project_contacts(
    project_uuid: UUID,
    body: ContactsRequest,
    repo: ProjectRepository = Depends(get_project_repository),
) -> list[dict]:
    """Set the project's contacts: who is behind each "De" / "Para" number."""
    return await _set_named_numbers(repo, project_uuid, "contacts", body.contacts)


class NeverExpiresRequest(BaseModel):
    """Whether the project never expires."""

    never_expires: bool


@router.put("/projects/{project_uuid}/never-expires")
async def set_project_never_expires(  # pylint: disable=too-many-arguments,too-many-positional-arguments
    project_uuid: UUID,
    body: NeverExpiresRequest,
    principal: Principal = Depends(require_user),
    repo: ProjectRepository = Depends(get_project_repository),
    users=Depends(get_user_repository),
    settings: Settings = Depends(get_settings),
) -> dict:
    """
    Make an existing project never expire (users with unlimited tokens), or
    expire again: then it gets the admin panel's retention, counted from now.
    """
    await _require_unlimited(users, principal)
    await _project_or_404(repo, project_uuid)
    if body.never_expires:
        expires_at = NEVER_EXPIRES
    else:
        runtime = await RuntimeSettingsService(settings).get()
        expires_at = datetime.now(timezone.utc) + timedelta(days=runtime.project_retention_days)
    project = await repo.set_expiry(str(project_uuid), expires_at)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    logger.info(
        "Project %s %s by %s", project_uuid,
        "set never to expire" if body.never_expires else f"set to expire {expires_at.isoformat()}",
        principal.username,
    )
    return project


@router.delete("/projects/{project_uuid}", status_code=204)
async def delete_project(
    project_uuid: UUID,
    principal: Principal = Depends(get_principal),
    repo: ProjectRepository = Depends(get_project_repository),
    service: ProjectService = Depends(get_project_service),
) -> Response:
    """Delete the project and every file of every audio in it (its owner or the administrator)."""
    await _managed_project(repo, project_uuid, principal)
    await service.delete(str(project_uuid))
    return Response(status_code=204)


async def _managed_project(repo: ProjectRepository, project_uuid: UUID,
                           principal: Principal) -> dict:
    """The project, if the caller is its owner or the administrator (not a member): else 403."""
    project = await _project_or_404(repo, project_uuid)
    if not principal.may_access(project.get("user_uuid")):
        raise HTTPException(status_code=403, detail="Only the project's owner may do this.")
    return project


class MembersRequest(BaseModel):
    """The usernames of the users given access to a project (all of them)."""

    usernames: list[str] = Field(default_factory=list, max_length=100)


@router.put("/projects/{project_uuid}/members")
async def set_members(
    project_uuid: UUID,
    body: MembersRequest,
    principal: Principal = Depends(get_principal),
    repo: ProjectRepository = Depends(get_project_repository),
    users=Depends(get_user_repository),
) -> list[dict]:
    """Give exactly these users access to the project (its owner or the administrator)."""
    project = await _managed_project(repo, project_uuid, principal)
    wanted = []
    for username in dict.fromkeys(name.strip() for name in body.usernames if name.strip()):
        account = await users.get_credentials(username)
        if not account:
            raise HTTPException(status_code=422, detail=f"There is no user «{username}».")
        if str(account["uuid"]) != str(project["user_uuid"]):
            wanted.append(str(account["uuid"]))
    await repo.set_members(str(project_uuid), list(dict.fromkeys(wanted)))
    return await repo.members(str(project_uuid))


class MoveAudioRequest(BaseModel):
    """The project an audio moves to."""

    project_uuid: UUID


@router.post("/projects/{project_uuid}/audios/{job_uuid}/move", status_code=204)
async def move_audio(
    project_uuid: UUID,
    job_uuid: UUID,
    body: MoveAudioRequest,
    principal: Principal = Depends(get_principal),
    repo: ProjectRepository = Depends(get_project_repository),
) -> Response:
    """
    Move a processed audio to another project (the administrator only); it then
    belongs to that project's owner, and leaves its control.
    """
    if not principal.is_admin:
        raise HTTPException(status_code=403, detail="Only the administrator may move audios.")
    job = next((j for j in await repo.jobs(project_uuid) if str(j["uuid"]) == str(job_uuid)),
               None)
    if job is None:
        raise HTTPException(status_code=404, detail="Audio not found in this project")
    if job["workflow_state"] not in ("completed", "error"):
        raise HTTPException(status_code=409, detail="The audio is still being processed.")
    if body.project_uuid == project_uuid:
        return Response(status_code=204)
    if not await repo.move_audio(str(job_uuid), str(project_uuid), str(body.project_uuid)):
        raise HTTPException(status_code=404, detail="Project not found")
    logger.info("Moved audio %s from project %s to %s", job_uuid, project_uuid, body.project_uuid)
    return Response(status_code=204)


@router.post("/projects/{project_uuid}/audios")
async def add_audios(  # pylint: disable=too-many-arguments,too-many-positional-arguments
    project_uuid: UUID,
    request: Request,
    files: list[UploadFile] = File(...),
    language: Optional[str] = Form(default=None),
    num_speakers: Optional[int] = Form(default=None, ge=2, le=6),
    control_uuid: Optional[UUID] = Form(default=None),
    _user: Principal = Depends(require_user),
    repo: ProjectRepository = Depends(get_project_repository),
    service: ProjectService = Depends(get_project_service),
) -> dict:
    """
    Upload audios to the project. Each is queued for processing on the
    server, unless the project already has the same file.
    """
    await _project_or_404(repo, project_uuid)
    if len(files) > MAX_FILES_PER_UPLOAD:
        raise HTTPException(
            status_code=400, detail=f"At most {MAX_FILES_PER_UPLOAD} files per upload"
        )
    language = language or None
    if language not in (None, AUTO_DETECT) and language not in WHISPER_LANGUAGE_CODES:
        raise HTTPException(status_code=400, detail=f"Unsupported language: {language}")

    if control_uuid and not await repo.control_exists(project_uuid, control_uuid):
        raise HTTPException(status_code=404, detail="Control not found in this project")

    results = await service.add_audios(
        str(project_uuid), files, language, num_speakers,
        str(control_uuid) if control_uuid else None,
    )
    queue = _queue(request)
    if queue and any(r["status"] == "queued" for r in results):
        queue.notify()
    return {"results": results}


@router.post("/projects/{project_uuid}/audios/{job_uuid}/retry", status_code=204)
async def retry_audio(
    project_uuid: UUID,
    job_uuid: UUID,
    request: Request,
    repo: ProjectRepository = Depends(get_project_repository),
) -> Response:
    """Queue an audio that failed again, from the start."""
    await _project_or_404(repo, project_uuid)
    try:
        retried = await repo.retry_job(project_uuid, job_uuid)
    except InsufficientTokensError as e:
        raise HTTPException(status_code=402, detail=NO_TOKENS_DETAIL) from e
    if not retried:
        raise HTTPException(status_code=409, detail="Only a failed audio can be retried")
    queue = _queue(request)
    if queue:
        queue.notify()
    return Response(status_code=204)


@router.delete("/projects/{project_uuid}/audios/{job_uuid}", status_code=204)
async def delete_audio(
    project_uuid: UUID,
    job_uuid: UUID,
    repo: ProjectRepository = Depends(get_project_repository),
    service: ProjectService = Depends(get_project_service),
) -> Response:
    """Delete one audio of the project with every file it produced."""
    await _project_or_404(repo, project_uuid)
    if not await service.delete_audio(str(project_uuid), str(job_uuid)):
        raise HTTPException(status_code=404, detail="Audio not found in this project")
    return Response(status_code=204)


class ControlRequest(BaseModel):
    """A control's name."""

    name: str = Field(min_length=1, max_length=200)

    @field_validator("name", mode="before")
    @classmethod
    def _strip(cls, value):
        return value.strip() if isinstance(value, str) else value


class ControlOrderRequest(BaseModel):
    """All the project's controls, in the order the user wants them."""

    control_uuids: list[UUID] = Field(max_length=10000)


class AudioControlRequest(BaseModel):
    """The control an audio goes to (None: none)."""

    control_uuid: Optional[UUID] = None


_DUPLICATE_CONTROL = "The project already has a control with that name"


@router.post("/projects/{project_uuid}/controls", status_code=201)
async def create_control(
    project_uuid: UUID,
    body: ControlRequest,
    repo: ProjectRepository = Depends(get_project_repository),
) -> dict:
    """Create a control (a sub-group of the project's audios)."""
    await _project_or_404(repo, project_uuid)
    control = await repo.add_control(uuid_lib.uuid4(), project_uuid, body.name)
    if not control:
        raise HTTPException(status_code=409, detail=_DUPLICATE_CONTROL)
    return control


@router.put("/projects/{project_uuid}/controls/order", status_code=204)
async def order_controls(
    project_uuid: UUID,
    body: ControlOrderRequest,
    repo: ProjectRepository = Depends(get_project_repository),
) -> Response:
    """Put the project's controls in the order given."""
    if not await repo.order_controls(project_uuid, body.control_uuids):
        raise HTTPException(status_code=409, detail="The project's controls have changed")
    return Response(status_code=204)


@router.patch("/projects/{project_uuid}/controls/{control_uuid}")
async def rename_control(
    project_uuid: UUID,
    control_uuid: UUID,
    body: ControlRequest,
    repo: ProjectRepository = Depends(get_project_repository),
) -> dict:
    """Rename a control."""
    try:
        control = await repo.rename_control(project_uuid, control_uuid, body.name)
    except asyncpg.UniqueViolationError as e:
        raise HTTPException(status_code=409, detail=_DUPLICATE_CONTROL) from e
    if not control:
        raise HTTPException(status_code=404, detail="Control not found in this project")
    return control


@router.delete("/projects/{project_uuid}/controls/{control_uuid}", status_code=204)
async def delete_control(
    project_uuid: UUID,
    control_uuid: UUID,
    repo: ProjectRepository = Depends(get_project_repository),
) -> Response:
    """Delete a control; its audios stay in the project, without a control."""
    if not await repo.delete_control(project_uuid, control_uuid):
        raise HTTPException(status_code=404, detail="Control not found in this project")
    return Response(status_code=204)


@router.put("/projects/{project_uuid}/audios/{job_uuid}/control", status_code=204)
async def set_audio_control(
    project_uuid: UUID,
    job_uuid: UUID,
    body: AudioControlRequest,
    repo: ProjectRepository = Depends(get_project_repository),
) -> Response:
    """Move an audio of the project to one of its controls, or to none."""
    if body.control_uuid and not await repo.control_exists(project_uuid, body.control_uuid):
        raise HTTPException(status_code=404, detail="Control not found in this project")
    if not await repo.set_job_control(project_uuid, job_uuid, body.control_uuid):
        raise HTTPException(status_code=404, detail="Audio not found in this project")
    return Response(status_code=204)
