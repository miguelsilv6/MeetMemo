"""
Sharing a project with other users, and the administrator moving an audio to
another project, against a real PostgreSQL database.

Skipped unless MEETMEMO_TEST_DATABASE_URL points at a disposable database
(reset before the test runs).
"""
import importlib.util
from contextlib import asynccontextmanager
from pathlib import Path

import pytest

from tests.test_projects_integration import TEST_DATABASE_URL, _reset_database, _settings

pytestmark = pytest.mark.skipif(
    not TEST_DATABASE_URL, reason="MEETMEMO_TEST_DATABASE_URL not set"
)

ANA, RUI, EVA = (f"{n}1111111-aaaa-bbbb-cccc-111111111111" for n in "123")
JOB = "44444444-aaaa-bbbb-cccc-111111111111"


def test_shared_projects_and_moved_audios(monkeypatch, tmp_path):
    # pylint: disable=import-outside-toplevel,too-many-locals,too-many-statements
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    _reset_database()
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)

    import database
    from access import Principal
    from repositories.job_repository import JobRepository
    from repositories.project_repository import ProjectRepository
    from repositories.token_repository import TokenRepository
    from repositories.user_repository import UserRepository
    from services.audio_service import AudioService

    from tests.auth_helpers import REQUEST_HEADERS, sign_in

    def load(name):
        spec = importlib.util.spec_from_file_location(
            f"{name}_members_integration",
            Path(__file__).resolve().parents[1] / "api" / "v1" / f"{name}.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module

    projects_api, notes_api = load("projects"), load("notes")
    settings = _settings(tmp_path)
    repo = ProjectRepository()
    made = {}

    @asynccontextmanager
    async def lifespan(_app):
        await database.init_database()
        await database.ensure_projects_schema()
        await database.ensure_users_schema()
        await database.require_owners()
        await database.ensure_tokens_schema()
        await database.ensure_admin_schema()
        for uuid, name in ((ANA, "ana"), (RUI, "rui"), (EVA, "eva")):
            await UserRepository().create(uuid, name, name.title(), "hash")
        await TokenRepository().adjust(ANA, 10, "admin", "test")
        made["a"] = (await repo.create("a1111111-0000-0000-0000-000000000001", "Caso A",
                                       None, None, 7, ANA))["uuid"]
        made["b"] = (await repo.create("b1111111-0000-0000-0000-000000000001", "Caso B",
                                       None, None, 7, EVA))["uuid"]
        await repo.add_job(JOB, str(made["a"]), "escuta.wav", "hash1", None)
        await database.update_workflow_state(JOB, "completed", 100)
        yield
        await database.close_database()

    app = FastAPI(lifespan=lifespan)
    app.include_router(projects_api.router, prefix="/api/v1")
    app.include_router(notes_api.router, prefix="/api/v1")
    app.dependency_overrides[projects_api.get_settings] = lambda: settings
    app.dependency_overrides[projects_api.get_audio_service] = (
        lambda: AudioService(settings, JobRepository()))

    def as_user(uuid, name):
        sign_in(app, Principal(username=name, user_uuid=uuid))

    with TestClient(app, headers=REQUEST_HEADERS) as client:
        a, b = str(made["a"]), str(made["b"])

        # Rui cannot see Ana's project, nor its audio, until she shares it.
        as_user(RUI, "rui")
        assert client.get(f"/api/v1/projects/{a}").status_code == 404
        assert client.get(f"/api/v1/jobs/{JOB}/notes").status_code == 404
        assert client.get("/api/v1/projects").json()["projects"] == []

        as_user(ANA, "ana")
        assert client.put(f"/api/v1/projects/{a}/members",
                          json={"usernames": ["ninguem"]}).status_code == 422
        members = client.put(f"/api/v1/projects/{a}/members",
                             json={"usernames": [" RUI ", "rui", "ana"]})
        assert members.status_code == 200, members.text
        assert [m["username"] for m in members.json()] == ["rui"]  # not its owner
        assert client.get(f"/api/v1/projects/{a}").json()["can_manage"] is True

        as_user(RUI, "rui")
        shown = client.get(f"/api/v1/projects/{a}").json()
        assert shown["can_manage"] is False and shown["members"][0]["username"] == "rui"
        assert [p["name"] for p in client.get("/api/v1/projects").json()["projects"]] == [
            "Caso A"]
        assert client.get(f"/api/v1/jobs/{JOB}/notes").status_code == 200
        assert client.patch(f"/api/v1/projects/{a}", json={"name": "Caso A1"}).status_code == 200
        # Only its owner (or the administrator) deletes it or says who has access.
        assert client.delete(f"/api/v1/projects/{a}").status_code == 403
        assert client.put(f"/api/v1/projects/{a}/members",
                          json={"usernames": []}).status_code == 403
        # Nor may a user move audios.
        assert client.post(f"/api/v1/projects/{a}/audios/{JOB}/move",
                           json={"project_uuid": b}).status_code == 403

        # The administrator moves it to Eva's project: it is hers from then on.
        sign_in(app)
        assert client.post(f"/api/v1/projects/{a}/audios/{JOB}/move",
                           json={"project_uuid": "c1111111-0000-0000-0000-000000000001"}
                           ).status_code == 404
        moved = client.post(f"/api/v1/projects/{a}/audios/{JOB}/move", json={"project_uuid": b})
        assert moved.status_code == 204, moved.text
        assert client.get(f"/api/v1/projects/{a}").json()["audios"] == []
        assert [x["uuid"] for x in client.get(f"/api/v1/projects/{b}").json()["audios"]] == [JOB]

        as_user(ANA, "ana")
        assert client.get(f"/api/v1/jobs/{JOB}/notes").status_code == 404
        as_user(EVA, "eva")
        assert client.get(f"/api/v1/jobs/{JOB}/notes").status_code == 200
