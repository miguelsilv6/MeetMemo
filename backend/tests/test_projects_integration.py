"""
End-to-end projects test against a real PostgreSQL database: the API, the
server-side queue, per-project duplicates, complete deletion and expiry.

Skipped unless MEETMEMO_TEST_DATABASE_URL points at a disposable database, e.g.
    MEETMEMO_TEST_DATABASE_URL=postgresql://postgres@localhost:5432/meetmemo_test
The database is reset (all MeetMemo tables dropped) before the test runs.
"""
import asyncio
import importlib.util
import os
import time
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pytest

TEST_DATABASE_URL = os.getenv("MEETMEMO_TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(
    not TEST_DATABASE_URL, reason="MEETMEMO_TEST_DATABASE_URL not set"
)

MIGRATIONS = Path(__file__).resolve().parents[1] / "migrations"


def _reset_database():
    import asyncpg  # pylint: disable=import-outside-toplevel

    async def reset():
        conn = await asyncpg.connect(TEST_DATABASE_URL)
        try:
            await conn.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public;")
            # An installation from before projects existed.
            for name in ("001_init_schema.sql", "002_add_language_model_fields.sql",
                         "003_admin_panel.sql"):
                await conn.execute((MIGRATIONS / name).read_text(encoding="utf-8"))
        finally:
            await conn.close()

    asyncio.run(reset())


def _settings(tmp_path):
    dirs = {}
    for name in ("upload", "transcript", "summary", "translation", "export"):
        dirs[f"{name}_dir"] = str(tmp_path / name)
        os.makedirs(dirs[f"{name}_dir"])
    dirs["transcript_edited_dir"] = str(tmp_path / "transcript" / "edited")
    os.makedirs(dirs["transcript_edited_dir"])
    return SimpleNamespace(
        **dirs,
        max_file_size=10 * 1024 * 1024,
        whisper_model_name="large-v3",
        job_retention_hours=12,
    )


def _touch(path):
    Path(path).write_text("x", encoding="utf-8")
    return str(path)


def test_projects_against_real_postgres(monkeypatch, tmp_path):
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
    from services.cleanup_service import CleanupService
    from services.project_queue import ProjectQueue
    from services.project_service import ProjectService

    from tests.auth_helpers import REQUEST_HEADERS, sign_in

    spec = importlib.util.spec_from_file_location(
        "projects_api_integration",
        Path(__file__).resolve().parents[1] / "api" / "v1" / "projects.py",
    )
    projects_api = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(projects_api)

    settings = _settings(tmp_path)

    class Pipeline:
        """Stands in for the ML steps: writes the transcript and completes."""

        def __init__(self):
            self.fail = set()

        async def run_remaining(self, job):
            if job["file_name"] in self.fail:
                raise ValueError("Unsupported model: evil")
            _touch(os.path.join(settings.transcript_dir, f"{job['uuid']}.json"))
            await database.update_workflow_state(str(job["uuid"]), "completed", 100)

    pipeline = Pipeline()
    repo = ProjectRepository()
    queue = ProjectQueue(repo, ProjectService(settings, repo, pipeline=pipeline).process)

    owner = {}

    @asynccontextmanager
    async def lifespan(_app):
        await database.init_database()
        await database.ensure_projects_schema()
        await database.ensure_projects_schema()  # idempotent on an existing schema
        await database.ensure_users_schema()
        await database.require_owners()
        await database.ensure_tokens_schema()
        await database.ensure_admin_schema()
        user = await UserRepository().create(
            "11111111-aaaa-bbbb-cccc-111111111111", "ana", "Ana", "hash"
        )
        owner["uuid"] = str(user["uuid"])
        await TokenRepository().adjust(owner["uuid"], 100, "admin", "test")
        yield
        await database.close_database()

    app = FastAPI(lifespan=lifespan)
    app.include_router(projects_api.router, prefix="/api/v1")
    app.state.project_queue = queue
    app.dependency_overrides[projects_api.get_settings] = lambda: settings
    app.dependency_overrides[projects_api.get_audio_service] = (
        lambda: AudioService(settings, JobRepository())
    )

    with TestClient(app, headers=REQUEST_HEADERS) as client:
        sign_in(app, Principal(username="ana", user_uuid=owner["uuid"]))

        def run(coro):
            """Run a coroutine on the app's event loop, where the pool lives."""

            async def call():
                return await coro

            return client.portal.call(call)

        # --- Create --------------------------------------------------------------
        body = client.post(
            "/api/v1/projects",
            json={"name": "  Caso 12  ", "reference": "NUIPC 1/26", "description": ""},
        )
        assert body.status_code == 201, body.text
        project = body.json()
        pid = project["uuid"]
        assert (project["name"], project["reference"], project["description"]) == (
            "Caso 12", "NUIPC 1/26", None
        )
        expires = datetime.fromisoformat(project["expires_at"])
        expected = datetime.now(timezone.utc) + timedelta(days=7)
        assert abs((expires - expected).total_seconds()) < 60
        assert client.post("/api/v1/projects", json={"name": "  "}).status_code == 422

        # A project that never expires: only for users with unlimited tokens.
        forever = {"name": "Caso sem prazo", "never_expires": True}
        assert client.post("/api/v1/projects", json=forever).status_code == 403
        run(UserRepository().set_unlimited_tokens(owner["uuid"], True))
        kept = client.post("/api/v1/projects", json=forever)
        assert kept.status_code == 201, kept.text
        assert datetime.fromisoformat(kept.json()["expires_at"]).year == 9999
        far = datetime(2100, 1, 1, tzinfo=timezone.utc)
        assert kept.json()["uuid"] not in run(repo.expired(far))
        # An existing project is made to expire again, and to never expire.
        toggle = f"/api/v1/projects/{kept.json()['uuid']}/never-expires"
        off = client.put(toggle, json={"never_expires": False})
        assert off.status_code == 200, off.text
        expected = datetime.now(timezone.utc) + timedelta(days=7)
        assert abs((datetime.fromisoformat(off.json()["expires_at"]) - expected).total_seconds()) < 60
        on = client.put(toggle, json={"never_expires": True}).json()
        assert datetime.fromisoformat(on["expires_at"]).year == 9999
        run(UserRepository().set_unlimited_tokens(owner["uuid"], False))
        assert client.put(toggle, json={"never_expires": True}).status_code == 403
        assert client.delete(f"/api/v1/projects/{kept.json()['uuid']}").status_code == 204

        listing = client.get("/api/v1/projects").json()
        assert listing["retention_days"] == 7
        assert [p["uuid"] for p in listing["projects"]] == [pid]

        # --- Upload several audios -------------------------------------------------
        files = [
            ("files", ("chamada 1.wav", b"RIFF-one", "audio/wav")),
            ("files", ("chamada 2.wav", b"RIFF-two", "audio/wav")),
            ("files", ("chamada 1 copia.wav", b"RIFF-one", "audio/wav")),
            ("files", ("notas.txt", b"text", "text/plain")),
        ]
        response = client.post(
            f"/api/v1/projects/{pid}/audios", files=files,
            data={"language": "pt", "num_speakers": "2"},
        )
        assert response.status_code == 200, response.text
        results = response.json()["results"]
        assert [r["status"] for r in results] == ["queued", "queued", "duplicate", "rejected"]
        first, second = results[0]["uuid"], results[1]["uuid"]
        assert results[2]["uuid"] == first
        assert client.post(
            f"/api/v1/projects/{pid}/audios", files=files[:1], data={"language": "zz"}
        ).status_code == 400
        assert client.post(  # 2 to 6 speakers
            f"/api/v1/projects/{pid}/audios", files=files[:1], data={"num_speakers": "7"}
        ).status_code == 422

        detail = client.get(f"/api/v1/projects/{pid}").json()
        assert [(a["status"], a["queue_position"], a["language"]) for a in detail["audios"]] == [
            ("queued", 1, "pt"), ("queued", 2, "pt")
        ]

        # Project audios stay out of the single-audio history and duplicates.
        assert run(database.get_all_jobs()) == []
        assert run(database.get_jobs_count()) == 0
        job = run(database.get_job(first))
        assert str(job["project_uuid"]) == pid
        assert run(database.get_job_by_hash(job["file_hash"], owner["uuid"])) is None
        assert str(job["user_uuid"]) == owner["uuid"]
        assert job["num_speakers"] == 2  # given at upload, for diarization

        # --- The queue processes them in order -------------------------------------
        pipeline.fail.add(run(database.get_job(second))["file_name"])
        assert run(queue.run_next()) is True
        assert run(queue.run_next()) is True
        assert run(queue.run_next()) is False
        detail = client.get(f"/api/v1/projects/{pid}").json()
        assert [a["status"] for a in detail["audios"]] == ["completed", "error"]
        assert detail["audios"][1]["error_message"] == "Unsupported model: evil"
        # What Whisper detected, once transcribed; nothing before.
        assert (detail["audios"][0]["detected_language"],
                detail["audios"][0]["language_probability"]) == (None, None)
        run(database.save_transcription_data(
            first, {"language": "en", "language_probability": 0.42, "segments": [],
                    "language_detection": {"forced": True}}))
        assert run(database.get_transcription_language(first)) == {
            "language": "en", "language_probability": 0.42,
            "language_detection": {"forced": True}}
        assert run(database.get_transcription_language(second)) == {
            "language": None, "language_probability": None, "language_detection": None}
        audio = client.get(f"/api/v1/projects/{pid}").json()["audios"][0]
        assert (audio["detected_language"], audio["language_probability"]) == ("en", 0.42)
        assert audio["created_at"]

        # A failed audio can be queued again; a completed one cannot.
        assert client.post(f"/api/v1/projects/{pid}/audios/{second}/retry").status_code == 204
        assert client.post(f"/api/v1/projects/{pid}/audios/{first}/retry").status_code == 409
        pipeline.fail.clear()
        assert run(queue.run_next()) is True

        listing = client.get("/api/v1/projects").json()["projects"][0]
        assert (listing["audio_count"], listing["completed_count"], listing["error_count"]) == (
            2, 2, 0
        )
        # Concluded only when its transcription is marked so (the green check needs all).
        assert listing["concluded_count"] == 0
        run(JobRepository().set_concluded(first, "ana"))
        listing = client.get("/api/v1/projects").json()["projects"][0]
        assert listing["concluded_count"] == 1

        # --- A restart mid-step resumes before that step ---------------------------
        run(database.update_workflow_state(second, "diarizing", 40))
        assert run(repo.requeue_interrupted()) == 1
        assert run(database.get_job(second))["workflow_state"] == "transcribed"
        run(database.update_workflow_state(second, "completed", 100))

        # A single audio is put back too; one that failed can be uploaded again.
        single = str(uuid4())
        run(database.add_job(single, "s.wav", 200, "h-single", user_uuid=owner["uuid"]))
        run(database.update_workflow_state(single, "transcribing", 40))
        assert run(repo.requeue_interrupted()) == 1
        assert run(database.get_job(single))["workflow_state"] == "uploaded"
        assert run(database.get_job_by_hash("h-single", owner["uuid"]))
        run(database.update_workflow_state(single, "error", 0))
        assert run(database.get_job_by_hash("h-single", owner["uuid"])) is None
        run(database.delete_job(single))

        # --- Controls sort the audios into sub-groups -------------------------------
        assert client.get(f"/api/v1/projects/{pid}").json()["controls"] == []
        made = client.post(f"/api/v1/projects/{pid}/controls", json={"name": " Alvo A "})
        assert made.status_code == 201, made.text
        control = made.json()["uuid"]
        assert made.json()["name"] == "Alvo A"
        assert client.post(
            f"/api/v1/projects/{pid}/controls", json={"name": "Alvo A"}
        ).status_code == 409
        other = client.post(f"/api/v1/projects/{pid}/controls", json={"name": "Alvo B"}).json()
        assert client.patch(
            f"/api/v1/projects/{pid}/controls/{other['uuid']}", json={"name": "Alvo A"}
        ).status_code == 409
        renamed = client.patch(
            f"/api/v1/projects/{pid}/controls/{other['uuid']}", json={"name": "Alvo C"}
        )
        assert renamed.json()["name"] == "Alvo C"
        moved = client.put(
            f"/api/v1/projects/{pid}/audios/{first}/control", json={"control_uuid": control}
        )
        assert moved.status_code == 204, moved.text
        detail = client.get(f"/api/v1/projects/{pid}").json()
        assert [c["name"] for c in detail["controls"]] == ["Alvo A", "Alvo C"]
        assert [a["control_uuid"] for a in detail["audios"]] == [control, None]
        # Moved by the user; one created afterwards comes last.
        order = f"/api/v1/projects/{pid}/controls/order"
        for wrong in ([control], [control, control], [control, str(uuid4())]):
            assert client.put(order, json={"control_uuids": wrong}).status_code == 409
        moved = [other["uuid"], control]
        assert client.put(order, json={"control_uuids": moved}).status_code == 204
        last = client.post(f"/api/v1/projects/{pid}/controls", json={"name": "Alvo 0"}).json()
        detail = client.get(f"/api/v1/projects/{pid}").json()
        assert [c["uuid"] for c in detail["controls"]] == [*moved, last["uuid"]]
        assert client.delete(
            f"/api/v1/projects/{pid}/controls/{last['uuid']}").status_code == 204
        # A control of another project, or none that exists, is refused.
        stranger = "99999999-9999-9999-9999-999999999999"
        assert client.put(
            f"/api/v1/projects/{pid}/audios/{second}/control", json={"control_uuid": stranger}
        ).status_code == 404
        assert client.post(
            f"/api/v1/projects/{pid}/audios", files=files[1:2],
            data={"control_uuid": stranger},
        ).status_code == 404
        # Uploading into a control (the file is a duplicate, so nothing is queued).
        assert client.post(
            f"/api/v1/projects/{pid}/audios", files=files[1:2], data={"control_uuid": control},
        ).json()["results"][0]["status"] == "duplicate"
        # Deleting a control keeps its audios, without a control.
        assert client.delete(f"/api/v1/projects/{pid}/controls/{control}").status_code == 204
        assert client.delete(f"/api/v1/projects/{pid}/controls/{control}").status_code == 404
        detail = client.get(f"/api/v1/projects/{pid}").json()
        assert [a["control_uuid"] for a in detail["audios"]] == [None, None]
        assert [c["name"] for c in detail["controls"]] == ["Alvo C"]

        # --- Deleting one audio removes all its files ------------------------------
        base = first
        leftovers = [
            os.path.join(settings.upload_dir, f"{first}.wav"),
            os.path.join(settings.transcript_dir, f"{base}.json"),
            _touch(os.path.join(settings.transcript_edited_dir, f"{base}.json")),
            _touch(os.path.join(settings.summary_dir, f"{first}.txt")),
            _touch(os.path.join(settings.translation_dir, f"{base}.pt-PT.json")),
        ]
        assert all(os.path.exists(p) for p in leftovers)
        # The list tells which audios have an AI summary.
        assert [(a["uuid"], a["has_summary"]) for a in
                client.get(f"/api/v1/projects/{pid}").json()["audios"]] == [
            (first, True), (second, False)
        ]
        assert client.delete(f"/api/v1/projects/{pid}/audios/{first}").status_code == 204
        assert not any(os.path.exists(p) for p in leftovers)
        assert client.delete(f"/api/v1/projects/{pid}/audios/{first}").status_code == 404

        # --- Editing details never changes the expiry ------------------------------
        edited = client.patch(f"/api/v1/projects/{pid}", json={"name": "Caso 12-A"}).json()
        assert edited["name"] == "Caso 12-A" and edited["expires_at"] == project["expires_at"]
        edited = client.patch(f"/api/v1/projects/{pid}", json={
            "name": "Caso 12-A", "nai": " NAI 7 "}).json()
        assert edited["nai"] == "NAI 7"
        listed = client.get("/api/v1/projects").json()
        assert any(p["uuid"] == pid and p["nai"] == "NAI 7" for p in listed["projects"])

        # --- Expiry: hidden at once, then deleted in full ---------------------------
        second_audio = os.path.join(settings.upload_dir, f"{second}.wav")
        assert os.path.exists(second_audio)

        async def expire():
            async with database.get_db() as conn:
                await conn.execute(
                    "UPDATE projects SET expires_at = NOW() - INTERVAL '1 second'"
                )

        run(expire())
        assert client.get(f"/api/v1/projects/{pid}").status_code == 404
        assert client.get("/api/v1/projects").json()["projects"] == []
        assert run(repo.next_queued_job()) is None
        assert run(ProjectService(settings, repo).delete_expired()) == 1
        assert not os.path.exists(second_audio)
        assert run(database.get_job(second)) is None

        # --- Global retention ignores projects ----------------------------------
        other = client.post("/api/v1/projects", json={"name": "Caso 13"}).json()["uuid"]
        client.post(f"/api/v1/projects/{other}/audios",
                    files=[("files", ("x.wav", b"RIFF-x", "audio/wav"))])
        run(database.add_job("22222222-2222-2222-2222-222222222222", "solo.wav", 200, "h",
                             user_uuid=owner["uuid"]))

        async def age_everything():
            async with database.get_db() as conn:
                await conn.execute("UPDATE jobs SET created_at = NOW() - INTERVAL '2 days'")

        run(age_everything())
        old = run(database.cleanup_old_jobs(12))
        assert [str(j["uuid"]) for j in old] == ["22222222-2222-2222-2222-222222222222"]
        assert len(client.get(f"/api/v1/projects/{other}").json()["audios"]) == 1

        # --- Deleting a project ----------------------------------------------------
        assert client.delete(f"/api/v1/projects/{other}").status_code == 204
        assert client.delete(f"/api/v1/projects/{other}").status_code == 404
        assert client.get("/api/v1/projects/not-a-uuid").status_code == 404
        assert os.listdir(settings.upload_dir) == []

        # --- Files a deleted audio still has are removed by the next cleanup -------
        def left_behind():
            return _touch(os.path.join(settings.transcript_dir, f"{second}.json"))

        cleanup = CleanupService(settings, JobRepository())
        late = left_behind()  # e.g. written by a step that was still running
        run(cleanup._remove_leftovers())
        assert not os.path.exists(late)
        # Still watched for a day, then forgotten once nothing is left.
        assert second in {str(j["uuid"]) for j in run(database.deleted_jobs())}

        async def age_deletions():
            async with database.get_db() as conn:
                await conn.execute(
                    "UPDATE deleted_jobs SET deleted_at = NOW() - INTERVAL '2 days'")

        run(age_deletions())
        late = left_behind()
        unknown = _touch(os.path.join(settings.transcript_dir, "unknown.json"))
        run(cleanup._remove_leftovers())
        assert not os.path.exists(late)
        assert run(database.deleted_jobs()) == []
        assert os.path.exists(unknown)  # only what is known to be deleted goes

        # --- Uploads that never became an audio are removed after a day ------------
        def upload(name, hours):
            path = _touch(os.path.join(settings.upload_dir, name))
            os.utime(path, (time.time() - hours * 3600,) * 2)
            return path

        lost, kept = str(uuid4()), str(uuid4())
        orphan = upload(f"{lost}.mp3", 25)
        # With no audio at all the database may still have to be restored.
        assert run(database.job_file_names()) == []
        run(cleanup._remove_orphans())
        assert os.path.exists(orphan)
        run(database.add_job(kept, "single.wav", 202, "h-kept", user_uuid=owner["uuid"]))
        stay = [upload(f"{kept}.wav", 25), upload("old name.wav", 25),
                upload(f"{uuid4()}.mp3", 1)]
        run(cleanup._remove_orphans())
        assert not os.path.exists(orphan)
        assert all(map(os.path.exists, stay))

        # --- An audio outside any project is in the same queue, ahead of them ------
        batch = client.post("/api/v1/projects", json={"name": "Lote"}).json()["uuid"]
        in_batch = str(uuid4())
        run(database.add_job(in_batch, "b.wav", 202, "h-batch", user_uuid=owner["uuid"]))

        async def into_batch():
            async with database.get_db() as conn:
                await conn.execute(
                    """UPDATE jobs SET project_uuid = $1, created_at = NOW() - INTERVAL '1 hour'
                       WHERE uuid = $2""", batch, in_batch)

        run(into_batch())
        assert run(repo.queue_order()) == [kept, in_batch]
        assert [str(j["uuid"]) for j in run(repo.active_jobs())] == [kept, in_batch]
        assert str(run(repo.next_queued_job())["uuid"]) == kept
