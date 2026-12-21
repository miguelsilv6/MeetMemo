"""
Search against a real PostgreSQL database: each user finds a text in their own
transcripts only (as edited), the administrator in everyone's, whatever the
case and accents; the audio's name counts too.

Skipped unless MEETMEMO_TEST_DATABASE_URL points at a disposable database (the
database is reset first; see test_tokens_integration).
"""
import json
import uuid as uuid_lib
from contextlib import asynccontextmanager
from pathlib import Path

import pytest

from tests.test_tokens_integration import (
    ADMIN_PASSWORD,
    HEADERS,
    TEST_DATABASE_URL,
    _load,
    _reset_database,
    _settings,
)

pytestmark = pytest.mark.skipif(
    not TEST_DATABASE_URL, reason="MEETMEMO_TEST_DATABASE_URL not set"
)


def test_search_against_real_postgres(monkeypatch, tmp_path):
    # pylint: disable=import-outside-toplevel,too-many-locals,too-many-statements
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    _reset_database()
    settings = _settings(tmp_path)
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)

    import database
    from admin_auth import hash_password
    from repositories.admin_repository import AdminRepository
    from repositories.user_repository import UserRepository
    from services.user_service import UserService

    routers = {name: _load(name) for name in ("auth", "search")}

    @asynccontextmanager
    async def lifespan(_app):
        await database.init_database()
        await database.ensure_projects_schema()
        await database.ensure_users_schema()
        await database.ensure_tokens_schema()
        await database.ensure_cue_points_schema()
        await database.require_owners()
        await database.ensure_admin_schema()
        await AdminRepository().create_credentials_if_missing(
            "admin", hash_password(ADMIN_PASSWORD)
        )
        yield
        await database.close_database()

    app = FastAPI(lifespan=lifespan)
    for module in routers.values():
        app.include_router(module.router, prefix="/api/v1")
        if hasattr(module, "get_settings"):
            app.dependency_overrides[module.get_settings] = lambda: settings

    with TestClient(app) as client:

        def run(coro):
            async def call():
                return await coro

            return client.portal.call(call)

        def login(username, password):
            response = client.post("/api/v1/auth/login", headers=HEADERS,
                                   json={"username": username, "password": password})
            assert response.status_code == 200, response.text
            cookies = dict(response.cookies.items())
            client.cookies.clear()
            return {"Cookie": "; ".join(f"{k}={v}" for k, v in cookies.items()), **HEADERS}

        users = {}
        for name in ("ana", "bruno"):
            created = run(UserService(settings).create(name, name.title(), f"{name} password 1"))
            run(UserRepository().set_password(
                str(created["uuid"]), hash_password(f"{name} password 1"), must_change=False))
            users[name] = str(created["uuid"])
        ana = login("ana", "ana password 1")
        bruno = login("bruno", "bruno password 1")
        admin = login("admin", ADMIN_PASSWORD)

        def new_job(owner, file_name, text, edited=None):
            job_uuid = str(uuid_lib.uuid4())
            run(database.add_job(job_uuid, file_name, 200, f"h-{job_uuid}",
                                 user_uuid=users[owner]))
            run(database.update_workflow_state(job_uuid, "completed", 100))
            for folder, line in ((settings.transcript_dir, text),
                                 (settings.transcript_edited_dir, edited)):
                if line:
                    Path(folder).mkdir(parents=True, exist_ok=True)
                    Path(folder, f"{job_uuid}.json").write_text(json.dumps(
                        [{"start": "1.50", "end": "3.00", "speaker": "Ana", "text": line}]
                    ), encoding="utf-8")
            return job_uuid

        def found(session, query):
            response = client.post("/api/v1/search", headers=session, json={"query": query})
            assert response.status_code == 200, response.text
            return {r["uuid"]: r for r in response.json()["results"]}

        first = new_job("ana", "a.wav", "Fala com o João amanhã")
        fixed = new_job("ana", "b.wav", "Fala com o Joel", edited="Fala com o JOÃO")
        other = new_job("bruno", "c.wav", "O João não vem")

        assert found(ana, "joao").keys() == {first, fixed}
        assert found(ana, "joao")[first]["lines"] == [
            {"start": 1.5, "speaker": "Ana", "text": "Fala com o João amanhã"}
        ]
        assert found(ana, "Joel") == {}  # corrected by hand
        assert found(bruno, "joão").keys() == {other}
        assert found(admin, "joão").keys() == {first, fixed, other}
        by_name = found(bruno, "C.WAV")
        assert by_name[other]["line_count"] == 0
        assert found(ana, "   ") == {}
        assert client.post("/api/v1/search", headers=HEADERS,
                           json={"query": "joao"}).status_code == 401
