"""
The transcript edit history against a real PostgreSQL database: each save
records who changed what and when (nothing for a save that changes nothing),
a speaker rename and a re-transcription are recorded too, the changes from
the original are listed, history rows cannot be altered, only the audio's
owner (or the administrator) sees them, and they go with the audio.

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


def seg(text, speaker="SPEAKER_00", start="0.00", end="1.00"):
    return {"speaker": speaker, "text": text, "start": start, "end": end}


def test_transcript_edit_history_against_real_postgres(monkeypatch, tmp_path):
    # pylint: disable=import-outside-toplevel,too-many-locals,too-many-statements
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    _reset_database()
    settings = _settings(tmp_path)
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)

    import asyncpg
    import database
    import dependencies
    from admin_auth import hash_password
    from repositories.admin_repository import AdminRepository
    from repositories.user_repository import UserRepository
    from services.job_files import summary_outdated
    from services.user_service import UserService

    routers = {name: _load(name) for name in ("auth", "transcripts", "speakers")}

    @asynccontextmanager
    async def lifespan(_app):
        await database.init_database()
        await database.ensure_projects_schema()
        await database.ensure_users_schema()
        await database.ensure_tokens_schema()
        await database.ensure_tokens_schema()  # idempotent on an existing schema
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

        job = str(uuid_lib.uuid4())
        run(database.add_job(job, "call.wav", 200, f"h-{job}", user_uuid=users["ana"]))
        original = [seg("bom dia"), seg("o meu nome é joao", start="1.00", end="2.00")]
        Path(settings.transcript_dir, f"{job}.json").write_text(json.dumps(original))
        base = f"/api/v1/jobs/{job}/transcripts"

        # --- While it is processed, a page left open cannot save over it -------------
        assert client.patch(base, headers=ana, json={"transcript": original}).status_code == 409
        assert client.patch(f"/api/v1/jobs/{job}/speakers", headers=ana,
                            json={"mapping": {"SPEAKER_00": "Ana"}}).status_code == 409
        assert not Path(settings.transcript_edited_dir, f"{job}.json").exists()
        run(database.update_workflow_state(job, "completed", 100))

        assert client.get(f"{base}/edits", headers=ana).json() == []
        assert client.get(f"{base}/changes", headers=ana).json() == {
            "change_count": 0, "changes": []}

        summary = Path(settings.summary_dir, f"{job}.txt")
        summary.write_text("Resumo revisto à mão.")
        assert not summary_outdated(settings, job)

        # --- An edit is recorded with who, when and both versions ------------------
        edited = [original[0], seg("o meu nome é João", start="1.00", end="2.00")]
        assert client.patch(base, headers=ana, json={"transcript": edited}).status_code == 200
        [entry] = client.get(f"{base}/edits", headers=ana).json()
        assert (entry["kind"], entry["edited_by"], entry["change_count"]) == ("edit", "ana", 1)
        assert entry["edited_at"]
        assert entry["changes"][0]["before"][0]["text"] == "o meu nome é joao"
        assert entry["changes"][0]["after"][0]["text"] == "o meu nome é João"

        # The summary stays, known to be older than the transcript.
        assert summary.read_text() == "Resumo revisto à mão."
        assert summary_outdated(settings, job)
        summary.write_text("Resumo novo.")

        # --- Saving the same text again records nothing ---------------------------
        same = [dict(s, reviewed=True) for s in edited]
        assert client.patch(base, headers=ana, json={"transcript": same}).status_code == 200
        assert len(client.get(f"{base}/edits", headers=ana).json()) == 1
        assert not summary_outdated(settings, job)  # lines marked as reviewed: same text

        # --- A speaker rename is recorded, or not made at all ------------------------
        class NoHistory:
            async def record(self, *_):
                raise RuntimeError("database gone")

        app.dependency_overrides[dependencies.get_transcript_edit_repository] = NoHistory
        assert client.patch(f"/api/v1/jobs/{job}/speakers", headers=ana,
                            json={"mapping": {"SPEAKER_00": "Ana"}}).status_code == 500
        del app.dependency_overrides[dependencies.get_transcript_edit_repository]
        saved_file = Path(settings.transcript_edited_dir, f"{job}.json")
        assert [s["speaker"] for s in json.loads(saved_file.read_text())] == ["SPEAKER_00"] * 2

        renamed = client.patch(f"/api/v1/jobs/{job}/speakers", headers=ana,
                               json={"mapping": {"SPEAKER_00": "Ana"}})
        assert renamed.status_code == 200, renamed.text
        latest = client.get(f"{base}/edits", headers=ana).json()
        assert [(e["kind"], e["change_count"]) for e in latest] == [("speakers", 2), ("edit", 1)]

        # --- The changes from the original, all at once ------------------------------
        from_original = client.get(f"{base}/changes", headers=ana).json()
        assert from_original["change_count"] == 2

        # --- A save made on an older version is refused, unless it changes nothing -----
        opened = client.get(base, headers=ana).json()
        now = json.loads(opened["full_transcript"])
        assert renamed.json()["version"] == opened["version"]
        assert summary_outdated(settings, job)
        mine, theirs = [dict(now[0], text="A"), now[1]], [now[0], dict(now[1], text="B")]
        saved = client.patch(base, headers=ana, json={
            "transcript": theirs, "base_version": opened["version"]})
        assert saved.status_code == 200
        stale = {"transcript": mine, "base_version": opened["version"]}
        assert client.patch(base, headers=ana, json=stale).status_code == 412
        assert json.loads(client.get(base, headers=ana).json()["full_transcript"]) == theirs
        again = client.patch(base, headers=ana, json={
            "transcript": theirs, "base_version": opened["version"]})
        assert again.status_code == 200 and again.json()["version"] == saved.json()["version"]
        back = client.patch(base, headers=ana, json={
            "transcript": now, "base_version": saved.json()["version"]})
        assert back.status_code == 200

        # --- A concluded transcription is not edited until the mark is undone --------
        from repositories.job_repository import JobRepository
        run(JobRepository().set_concluded(job, "ana"))
        assert client.patch(base, headers=ana, json={"transcript": now}).status_code == 409
        run(JobRepository().set_concluded(job, None))

        # --- Others see nothing; the administrator sees all --------------------------
        assert client.get(f"{base}/edits", headers=bruno).status_code == 404
        assert client.get(f"{base}/changes", headers=bruno).status_code == 404
        assert len(client.get(f"{base}/edits", headers=admin).json()) == 4

        # --- History rows cannot be altered --------------------------------------------
        async def tamper():
            async with database.get_db() as conn:
                await conn.execute("UPDATE transcript_edits SET edited_by = 'bruno'")

        with pytest.raises(asyncpg.RaiseError):
            run(tamper())

        # --- A re-transcription is recorded with the discarded transcript --------------
        from repositories.transcript_edit_repository import TranscriptEditRepository
        entry = run(TranscriptEditRepository().record(job, "retranscription", "ana",
                                                      edited, []))
        assert (entry["kind"], entry["change_count"]) == ("retranscription", 2)

        # --- Deleting the audio deletes its history ------------------------------------
        run(database.delete_job(job))

        async def remaining():
            async with database.get_db() as conn:
                return await conn.fetchval(
                    "SELECT COUNT(*) FROM transcript_edits WHERE job_uuid = $1", job)

        assert run(remaining()) == 0
