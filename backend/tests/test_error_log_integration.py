"""
The error log against a real PostgreSQL database: the server's ERROR logs and
the errors a signed-in user's browser reports are kept, only the
administrator reads or empties them, and a browser cannot flood it.

Skipped unless MEETMEMO_TEST_DATABASE_URL points at a disposable database (the
database is reset first; see test_tokens_integration).
"""
import logging
from contextlib import asynccontextmanager

import pytest

from tests.test_tokens_integration import (
    ADMIN_HEADERS,
    ADMIN_PASSWORD,
    HEADERS,
    PASSWORD,
    TEST_DATABASE_URL,
    _load,
    _reset_database,
    _settings,
)

pytestmark = pytest.mark.skipif(
    not TEST_DATABASE_URL, reason="MEETMEMO_TEST_DATABASE_URL not set"
)


def test_error_log_against_real_postgres(monkeypatch, tmp_path):
    # pylint: disable=import-outside-toplevel,too-many-locals
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    _reset_database()
    settings = _settings(tmp_path)
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)

    import database
    from admin_auth import hash_password
    from repositories.admin_repository import AdminRepository
    from repositories.user_repository import UserRepository
    from services import error_log
    from services.user_service import UserService

    routers = {name: _load(name) for name in ("auth", "admin", "errors")}
    handlers = []

    @asynccontextmanager
    async def lifespan(_app):
        await database.init_database()
        await database.ensure_projects_schema()
        await database.ensure_users_schema()
        await database.ensure_tokens_schema("UTC")
        await database.ensure_admin_schema()
        await AdminRepository().create_credentials_if_missing(
            "admin", hash_password(ADMIN_PASSWORD)
        )
        handlers.append(error_log.install_error_log_handler())
        yield
        logging.getLogger().removeHandler(handlers[0])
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

        def sign_in(path, username, password, headers=HEADERS):
            response = client.post(path, headers=headers,
                                   json={"username": username, "password": password})
            assert response.status_code == 200, response.text
            cookies = dict(response.cookies.items())
            client.cookies.clear()
            return {"Cookie": "; ".join(f"{k}={v}" for k, v in cookies.items()), **headers}

        created = run(UserService(settings).create("ana", "Ana", PASSWORD))
        run(UserRepository().set_password(str(created["uuid"]), hash_password(PASSWORD),
                                          must_change=False))
        ana = sign_in("/api/v1/auth/login", "ana", PASSWORD)
        admin = sign_in("/api/v1/admin/login", "admin", ADMIN_PASSWORD, ADMIN_HEADERS)

        # --- A server error is kept, with its traceback --------------------------------
        async def fail():
            try:
                raise ValueError("the model ran out of memory")
            except ValueError:
                logging.getLogger("services.transcription").exception("Transcription failed")
            await asyncio_sleep_until(lambda: bool(handlers[0].tasks) is False)

        run(fail())
        # --- And what a browser reports ------------------------------------------------
        assert client.post("/api/v1/client-errors", headers=ana, json={
            "message": "TypeError: x is undefined", "details": "at CellMap.tsx:40",
            "url": "https://meetmemo/#/projects/1"}).status_code == 204
        assert client.post("/api/v1/client-errors", json={"message": "x"},
                           headers=HEADERS).status_code == 401

        # --- Only the administrator reads them, newest first ---------------------------
        assert client.get("/api/v1/admin/errors", headers=ana).status_code == 401
        browser, server = client.get("/api/v1/admin/errors", headers=admin).json()[:2]
        assert (browser["source"], browser["username"], browser["message"]) == (
            "browser", "ana", "TypeError: x is undefined")
        assert browser["url"] == "https://meetmemo/#/projects/1"
        assert (server["source"], server["logger"], server["message"]) == (
            "server", "services.transcription", "Transcription failed")
        assert "the model ran out of memory" in server["details"]

        # --- A browser cannot flood it ---------------------------------------------------
        statuses = [client.post("/api/v1/client-errors", headers=ana,
                                json={"message": f"e{i}"}).status_code for i in range(25)]
        assert statuses.count(429) > 0

        # --- The administrator empties it -----------------------------------------------
        assert client.delete("/api/v1/admin/errors", headers=ana).status_code == 403
        assert client.delete("/api/v1/admin/errors", headers=admin).json()["deleted"] > 2
        assert client.get("/api/v1/admin/errors", headers=admin).json() == []


async def asyncio_sleep_until(done, tries=50):
    """Let the log's save tasks run."""
    import asyncio  # pylint: disable=import-outside-toplevel

    for _ in range(tries):
        await asyncio.sleep(0.02)
        if done():
            return
