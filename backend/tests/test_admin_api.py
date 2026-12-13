"""
HTTP-level tests for the admin API, using the real router with an in-memory
repository in place of PostgreSQL.

admin.py is loaded straight from its file: importing it through the api.v1
package would import every router, including ones that need torch.
"""
import importlib.util
from datetime import datetime, timezone
from pathlib import Path

import pytest
from admin_auth import LoginRateLimiter, hash_password, hash_session_token
from fastapi import FastAPI
from fastapi.testclient import TestClient

_spec = importlib.util.spec_from_file_location(
    "admin_api_under_test", Path(__file__).resolve().parents[1] / "api" / "v1" / "admin.py"
)
admin_api = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(admin_api)

PASSWORD = "a long enough password"
HEADERS = {"X-MeetMemo-Admin": "1"}


class FakeAdminRepository:
    def __init__(self, configured: bool = True):
        self.credentials = (
            {"username": "admin", "password_hash": hash_password(PASSWORD)} if configured else None
        )
        self.sessions: dict[str, dict] = {}
        self.settings = None
        self.audit: list[tuple] = []

    async def get_credentials(self):
        return self.credentials

    async def create_session(self, token_hash, username, expires_at):
        self.sessions[token_hash] = {"username": username, "expires_at": expires_at}

    async def get_session(self, token_hash):
        session = self.sessions.get(token_hash)
        if session and session["expires_at"] > datetime.now(timezone.utc):
            return session
        return None

    async def delete_session(self, token_hash):
        self.sessions.pop(token_hash, None)

    async def update_password(self, username, password_hash, keep_session_hash):
        self.credentials["password_hash"] = password_hash
        self.sessions = {k: v for k, v in self.sessions.items() if k == keep_session_hash}
        self.audit.append((username, "admin_password", None, None))

    async def get_runtime_settings(self):
        return self.settings

    async def save_runtime_settings(self, data, actor, changes):
        self.settings = data
        self.audit.extend((actor, key, old, new) for key, old, new in changes)

    async def record_audit(self, actor, key, old, new):
        self.audit.append((actor, key, old, new))

    async def list_audit(self, limit=100):
        return [
            {"actor": a, "setting_key": k, "old_value": o, "new_value": n}
            for a, k, o, n in reversed(self.audit)
        ][:limit]


class StubSettings:
    whisper_model_name = "large-v3"
    job_retention_hours = 12
    admin_session_hours = 8

    def system_info(self):
        return {
            "resolved_profile": "cpu",
            "device": "cpu",
            "compute_type": "int8",
            "pyannote_model_name": "pyannote/speaker-diarization-3.1",
        }


def make_client(repo: FakeAdminRepository) -> TestClient:
    app = FastAPI()
    app.include_router(admin_api.router, prefix="/api/v1")
    app.dependency_overrides[admin_api.get_admin_repository] = lambda: repo
    app.dependency_overrides[admin_api.get_settings] = StubSettings
    return TestClient(app)


@pytest.fixture(autouse=True)
def fresh_rate_limiter():
    admin_api._rate_limiter = LoginRateLimiter()  # pylint: disable=protected-access


@pytest.fixture
def repo():
    return FakeAdminRepository()


@pytest.fixture
def client(repo):
    return make_client(repo)


def login(client, password=PASSWORD, username="admin", headers=HEADERS):
    return client.post(
        "/api/v1/admin/login", json={"username": username, "password": password}, headers=headers
    )


def test_status_reports_whether_an_admin_exists():
    assert make_client(FakeAdminRepository()).get("/api/v1/admin/status").json() == {"configured": True}
    assert make_client(FakeAdminRepository(configured=False)).get(
        "/api/v1/admin/status"
    ).json() == {"configured": False}


def test_login_requires_the_admin_header(client):
    assert login(client, headers={}).status_code == 403


def test_login_when_no_admin_is_configured():
    assert login(make_client(FakeAdminRepository(configured=False))).status_code == 503


def test_wrong_credentials_get_the_same_generic_error(client):
    wrong_password = login(client, password="not the password")
    wrong_user = login(client, username="root")
    assert wrong_password.status_code == wrong_user.status_code == 401
    assert wrong_password.json() == wrong_user.json()


def test_successful_login_sets_a_hardened_cookie_and_stores_only_its_hash(client, repo):
    response = login(client)
    assert response.status_code == 200
    assert response.json() == {"username": "admin"}

    cookies = [c.lower() for c in response.headers.get_list("set-cookie")]
    session_cookie = next(c for c in cookies if "max-age=0" not in c and '=""' not in c)
    assert "httponly" in session_cookie
    assert "samesite=strict" in session_cookie
    # The whole API, so the admin can open users' content in the app.
    assert "path=/api/v1;" in session_cookie or session_cookie.endswith("path=/api/v1")
    # The copy an older version set at /api/v1/admin is removed.
    assert any("path=/api/v1/admin" in c and "max-age=0" in c for c in cookies)

    token = response.cookies.get(admin_api.SESSION_COOKIE)
    assert token and token not in repo.sessions
    assert hash_session_token(token) in repo.sessions

    assert client.get("/api/v1/admin/session").json() == {"username": "admin"}


def test_cookie_is_secure_behind_an_https_proxy(client):
    response = login(client, headers={**HEADERS, "X-Forwarded-Proto": "https"})
    assert "secure" in response.headers["set-cookie"].lower()


def test_repeated_failures_lock_out_even_the_right_password(client):
    for _ in range(5):
        assert login(client, password="nope nope nope").status_code == 401
    assert login(client).status_code == 429


def test_protected_endpoints_require_a_session(client):
    assert client.get("/api/v1/admin/session").status_code == 401
    assert client.get("/api/v1/admin/settings").status_code == 401
    assert client.get("/api/v1/admin/audit").status_code == 401


def test_get_settings_returns_values_defaults_and_restart_only_config(client):
    login(client)
    body = client.get("/api/v1/admin/settings").json()
    assert body["settings"]["whisper_model_name"] == "large-v3"
    assert body["defaults"]["beam_size"] == 5
    assert "turbo" in body["allowed_models"]
    assert "pt" in body["languages"]
    assert body["restart_only"]["device"] == "cpu"


def test_updating_settings_validates_saves_and_audits(client, repo):
    login(client)
    current = client.get("/api/v1/admin/settings").json()["settings"]

    assert client.put("/api/v1/admin/settings", json=current).status_code == 403  # no header

    bad_vad = {**current, "vad_onset": 0.2, "vad_offset": 0.3}
    assert client.put("/api/v1/admin/settings", json=bad_vad, headers=HEADERS).status_code == 422

    bad_model = {**current, "whisper_model_name": "someone/evil-model"}
    assert client.put("/api/v1/admin/settings", json=bad_model, headers=HEADERS).status_code == 422

    changed = {**current, "beam_size": 3, "default_language": "pt"}
    response = client.put("/api/v1/admin/settings", json=changed, headers=HEADERS)
    assert response.status_code == 200
    assert sorted(response.json()["changed"]) == ["beam_size", "default_language"]
    assert response.json()["settings"]["beam_size"] == 3
    assert repo.settings["default_language"] == "pt"

    audit = client.get("/api/v1/admin/audit").json()
    assert {(e["setting_key"], e["old_value"], e["new_value"]) for e in audit} == {
        ("beam_size", 5, 3),
        ("default_language", None, "pt"),
    }


def test_logout_ends_the_session(client):
    login(client)
    assert client.post("/api/v1/admin/logout", headers=HEADERS).status_code == 204
    assert client.get("/api/v1/admin/session").status_code == 401


def test_password_change_checks_the_current_password_and_policy(client, repo):
    login(client)
    other_device = make_client(repo)
    login(other_device)
    assert len(repo.sessions) == 2

    def change(current, new, headers=HEADERS):
        return client.post(
            "/api/v1/admin/password",
            json={"current_password": current, "new_password": new},
            headers=headers,
        )

    assert change(PASSWORD, "brand new password", headers={}).status_code == 403
    assert change("wrong current pw", "brand new password").status_code == 403
    assert change(PASSWORD, "short").status_code == 422
    assert change(PASSWORD, PASSWORD).status_code == 422

    assert change(PASSWORD, "brand new password").status_code == 204
    assert len(repo.sessions) == 1  # the other device was signed out
    assert client.get("/api/v1/admin/session").status_code == 200
    assert other_device.get("/api/v1/admin/session").status_code == 401

    fresh = make_client(repo)
    assert login(fresh).status_code == 401
    assert login(fresh, password="brand new password").status_code == 200


def test_prompts_are_editable_audited_and_reset_by_clearing(client, repo):
    login(client)
    body = client.get("/api/v1/admin/settings").json()
    current = body["settings"]
    default_prompt = body["defaults"]["llm_summary_system_prompt"]
    assert current["llm_summary_system_prompt"] == default_prompt
    assert body["fixed_prompts"]["qwen3_no_think"] == "/no_think"
    assert '"i"' in body["fixed_prompts"]["translation_output_contract"]

    edited = {**current, "llm_summary_system_prompt": "Resume em três tópicos."}
    response = client.put("/api/v1/admin/settings", json=edited, headers=HEADERS)
    assert response.json()["changed"] == ["llm_summary_system_prompt"]
    assert repo.settings["llm_summary_system_prompt"] == "Resume em três tópicos."
    # Prompts left at their default are not stored.
    assert "llm_translation_instructions" not in repo.settings

    too_long = {**current, "llm_language_reminder": "x" * 1001}
    assert client.put("/api/v1/admin/settings", json=too_long, headers=HEADERS).status_code == 422

    cleared = {**current, "llm_summary_system_prompt": "   "}
    response = client.put("/api/v1/admin/settings", json=cleared, headers=HEADERS)
    assert response.json()["settings"]["llm_summary_system_prompt"] == default_prompt
    assert "llm_summary_system_prompt" not in repo.settings

    audit = client.get("/api/v1/admin/audit").json()
    assert [(e["setting_key"], e["old_value"], e["new_value"]) for e in audit] == [
        ("llm_summary_system_prompt", "Resume em três tópicos.", default_prompt),
        ("llm_summary_system_prompt", default_prompt, "Resume em três tópicos."),
    ]


def test_llm_status_is_for_the_administrator_only(client):
    assert client.get("/api/v1/admin/llm-status").status_code == 401

    async def fake_status(http_client, settings):
        return {"reachable": True, "configured_model": "qwen3:1.7b"}

    original = admin_api.llm_status
    admin_api.llm_status = fake_status
    try:
        client.app.dependency_overrides[admin_api.get_http_client] = lambda: None
        login(client)
        response = client.get("/api/v1/admin/llm-status")
    finally:
        admin_api.llm_status = original
    assert response.status_code == 200
    assert response.json() == {"reachable": True, "configured_model": "qwen3:1.7b"}


def osmocom_export(entries: int) -> bytes:
    """An Osmocom export with `entries` TACs, the first one the Oppo N1's."""
    rows = ["35675904,Oppo,N1,someone,,,,"] + [
        f"{10000000 + n},Brand{n},Model{n},,,,," for n in range(1, entries)
    ]
    head = "Osmocom TAC database under CC-BY-SA v3.0 (c) Harald Welte 2016\n"
    head += "tac,name,name,contributor,comment,gsmarena,gsmarena,aka\n"
    return (head + "\n".join(rows) + "\n").encode()


class FakeTacRepository:
    def __init__(self):
        self.saved = None

    async def status(self):
        return self.saved and {k: v for k, v in self.saved.items() if k != "content"}

    async def save(self, content, entries, sha256, source_url, updated_by):
        self.saved = {"source": "osmocom", "content": content, "entries": entries,
                      "sha256": sha256, "source_url": source_url, "updated_by": updated_by,
                      "updated_at": "2026-12-11T22:00:00Z"}
        return await self.status()


@pytest.fixture
def tacs(client):
    fake = FakeTacRepository()
    client.app.dependency_overrides[admin_api.get_tac_repository] = lambda: fake
    yield fake
    admin_api.use_downloaded(None)  # back to the bundled database for the other tests


def test_the_tac_database_is_downloaded_checked_and_used(client, repo, tacs, monkeypatch):
    from services.imei import analyse_imei  # pylint: disable=import-outside-toplevel

    login(client)
    bundled = client.get("/api/v1/admin/tac-database").json()
    assert bundled["source"] == "bundled" and bundled["entries"] > 20000

    async def download():
        return osmocom_export(12000)

    monkeypatch.setattr(admin_api, "download_osmocom", download)
    assert client.post("/api/v1/admin/tac-database/update").status_code == 403  # no header
    response = client.post("/api/v1/admin/tac-database/update", headers=HEADERS)
    assert response.status_code == 200, response.text
    status = response.json()
    assert (status["source"], status["entries"], status["updated_by"]) == ("osmocom", 12000, "admin")
    assert client.get("/api/v1/admin/tac-database").json()["sha256"] == status["sha256"]
    # IMEIs are looked up in the download from now on.
    assert analyse_imei("100000011234560")["brand"] == "Brand1"
    actor, key, old, new = repo.audit[-1]
    assert (actor, key, old["entries"], new) == (
        "admin", "tac_database_updated", bundled["entries"],
        {"entries": 12000, "sha256": status["sha256"]},
    )


@pytest.mark.parametrize("download", [
    b"<html>Not found</html>",          # an error page
    osmocom_export(500),                # truncated
])
def test_a_bad_download_changes_nothing(client, repo, tacs, monkeypatch, download):
    login(client)

    async def fake():
        return download

    monkeypatch.setattr(admin_api, "download_osmocom", fake)
    response = client.post("/api/v1/admin/tac-database/update", headers=HEADERS)
    assert response.status_code == 502
    assert tacs.saved is None and repo.audit == []
    assert client.get("/api/v1/admin/tac-database").json()["source"] == "bundled"



class FakeDocxTemplateRepository:
    def __init__(self):
        self.saved = None

    async def status(self):
        return self.saved and {k: v for k, v in self.saved.items() if k != "content"}

    async def content(self):
        return self.saved and self.saved["content"]

    async def save(self, file_name, content, sha256, updated_by):
        self.saved = {"file_name": file_name, "content": content, "size": len(content),
                      "sha256": sha256, "updated_by": updated_by,
                      "updated_at": "2026-12-13T10:00:00Z"}
        return await self.status()

    async def delete(self):
        existed, self.saved = self.saved is not None, None
        return existed


def test_the_word_template_is_checked_kept_audited_and_removed(client, repo):
    from io import BytesIO  # pylint: disable=import-outside-toplevel

    from docx import Document  # pylint: disable=import-outside-toplevel

    templates = FakeDocxTemplateRepository()
    client.app.dependency_overrides[admin_api.get_docx_template_repository] = lambda: templates
    login(client)
    first = client.get("/api/v1/admin/docx-template").json()
    assert first["template"] is None
    assert first["markers"][:4] == ["titulo", "data_exportacao", "transcricao", "dados_chamada"]
    assert "caller_imei" in first["markers"]

    buffer = BytesIO()
    Document().save(buffer)
    upload = {"file": ("C:\\modelos\\Relatório.docx", buffer.getvalue(), "application/octet-stream")}
    assert client.put("/api/v1/admin/docx-template", files=upload).status_code == 403  # no header
    bad = {"file": ("x.docx", b"not a word file", "application/octet-stream")}
    assert client.put("/api/v1/admin/docx-template", files=bad, headers=HEADERS).status_code == 422
    assert templates.saved is None

    response = client.put("/api/v1/admin/docx-template", files=upload, headers=HEADERS)
    assert response.status_code == 200, response.text
    status = response.json()["template"]
    assert (status["file_name"], status["updated_by"]) == ("Relatório.docx", "admin")
    assert repo.audit[-1] == ("admin", "docx_template_uploaded", None,
                              {"file_name": "Relatório.docx", "sha256": status["sha256"]})

    response = client.delete("/api/v1/admin/docx-template", headers=HEADERS)
    assert response.json()["template"] is None and templates.saved is None
    assert repo.audit[-1][1] == "docx_template_removed"
