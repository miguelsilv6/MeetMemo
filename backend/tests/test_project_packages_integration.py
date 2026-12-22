"""
Exporting a project and importing it back, against a real PostgreSQL database:
everything in it survives under new UUIDs, and a package with any file changed,
missing or added is refused without keeping anything.

Skipped unless MEETMEMO_TEST_DATABASE_URL points at a disposable database, e.g.
    MEETMEMO_TEST_DATABASE_URL=postgresql://postgres@localhost:5432/meetmemo_test
The database is reset (all MeetMemo tables dropped) before the test runs.
"""
import hashlib
import json
import random
import uuid as uuid_lib
import wave
import zipfile
from contextlib import asynccontextmanager
from io import BytesIO
from pathlib import Path

import pytest

from tests.auth_helpers import REQUEST_HEADERS, sign_in
from tests.test_tokens_integration import TEST_DATABASE_URL, _load, _reset_database, _settings

pytestmark = pytest.mark.skipif(
    not TEST_DATABASE_URL, reason="MEETMEMO_TEST_DATABASE_URL not set"
)


def _repack(package, changes, fix_manifest=False, extra=None):
    """The package with the files in ``changes`` replaced (None: left out)."""
    with zipfile.ZipFile(BytesIO(package)) as source:
        files = {name: source.read(name) for name in source.namelist()}
    files.update(changes)
    files = {name: content for name, content in files.items() if content is not None}
    if fix_manifest:
        manifest = json.loads(files["manifest.json"])
        manifest["files"] = {name: hashlib.sha256(content).hexdigest()
                             for name, content in files.items() if name != "manifest.json"}
        files["manifest.json"] = json.dumps(manifest).encode()
    files.update(extra or {})
    output = BytesIO()
    with zipfile.ZipFile(output, "w") as target:
        for name, content in files.items():
            target.writestr(name, content)
    return output.getvalue()


def test_project_packages_against_real_postgres(monkeypatch, tmp_path):
    # pylint: disable=import-outside-toplevel,too-many-locals,too-many-statements
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    _reset_database()
    settings = _settings(tmp_path)
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)

    import database
    from access import Principal
    from repositories.call_record_repository import CallRecordRepository
    from repositories.cue_point_repository import CuePointRepository
    from repositories.project_repository import ProjectRepository
    from repositories.transcript_edit_repository import TranscriptEditRepository
    from repositories.user_repository import UserRepository

    api = _load("project_packages")

    @asynccontextmanager
    async def lifespan(_app):
        await database.init_database()
        for name in ("projects", "users", "admin", "tokens", "llm_tasks", "cue_points"):
            await getattr(database, f"ensure_{name}_schema")()
        yield
        await database.close_database()

    app = FastAPI(lifespan=lifespan)
    app.include_router(api.router, prefix="/api/v1")
    app.dependency_overrides[api.get_settings] = lambda: settings

    with TestClient(app, headers=REQUEST_HEADERS) as client:

        def run(coro):
            async def call():
                return await coro

            return client.portal.call(call)

        def sql(query, *args):
            async def call():
                async with database.get_db() as conn:
                    return [tuple(row) for row in await conn.fetch(query, *args)]

            return client.portal.call(call)

        def stored():
            """Everything there is: rows by table and files on disk."""
            return (
                [sql(f"SELECT COUNT(*) FROM {t}") for t in
                 ("projects", "project_controls", "jobs", "cue_points", "call_records",
                  "transcript_edits")],
                sorted(p for p in tmp_path.rglob("*") if p.is_file()),
            )

        users = [str(uuid_lib.uuid4()) for _ in range(2)]
        for uuid, name in zip(users, ("ana", "bruno")):
            run(UserRepository().create(uuid, name, name, "hash"))
            run(UserRepository().set_unlimited_tokens(uuid, True))
        ana = Principal(username="ana", user_uuid=users[0])
        bruno = Principal(username="bruno", user_uuid=users[1])
        sign_in(app, ana)

        # --- A project with everything a project can have ------------------------
        repo = ProjectRepository()
        pid, control, done, failed = (str(uuid_lib.uuid4()) for _ in range(4))
        run(repo.create(pid, "Caso 1/26 ção", "NUIPC 1", "Descrição", 7, users[0]))
        targets = [{"name": "Rui", "numbers": ["912345678"]}]
        run(repo.set_named_numbers(pid, "targets", targets))
        run(repo.add_control(control, pid, "Alvo A"))
        first = str(uuid_lib.uuid4())
        run(repo.add_control(first, pid, "Alvo B"))
        assert run(repo.order_controls(pid, [uuid_lib.UUID(u) for u in (first, control)]))
        run(repo.add_job(done, pid, "chamada.wav", "a" * 64, "pt", 2, control))
        run(repo.add_job(failed, pid, "falhou.wav", "b" * 64, None))
        for uuid in (done, failed):
            with wave.open(str(Path(settings.upload_dir, f"{uuid}.wav")), "wb") as wav:
                wav.setparams((1, 2, 8000, 0, "NONE", ""))
                wav.writeframes(random.Random(uuid).randbytes(16000 * 100))

        assert client.get(f"/api/v1/projects/{pid}/export").status_code == 409  # still queued
        sql("""UPDATE jobs SET workflow_state = 'completed', status_code = 200, notes = 'nota',
                   current_step_progress = 100, concluded_at = NOW(), concluded_by = 'ana',
                   transcription_data = '{"language": "pt", "language_probability": 0.9871}'
               WHERE uuid = $1""", done)
        sql("UPDATE jobs SET workflow_state = 'error', error_message = 'x' WHERE uuid = $1", failed)

        before = [{"speaker": "SPEAKER_00", "start": "0.00", "end": "1.50", "text": "olá"}]
        after = [{**before[0], "text": "olá, João"}]
        texts = {
            (settings.transcript_dir, ".json"): json.dumps(before),
            (settings.transcript_edited_dir, ".json"): json.dumps(after, indent=4),
            (settings.summary_dir, ".txt"): "Resumo: ção",
            (settings.translation_dir, ".pt-PT.nllb.json"): json.dumps(after),
        }
        for (folder, suffix), text in texts.items():
            Path(folder, done + suffix).write_text(text, encoding="utf-8")
        Path(settings.translation_dir, f"{done}.pt-PT.partial.json").write_text("{}")
        run(CuePointRepository().create(done, 0.123, "aqui", "ana"))
        run(TranscriptEditRepository().record(done, "edit", "ana", before, after))
        xml = b"<Produto>\xe7</Produto>"
        run(CallRecordRepository().save(
            done, "TranslatedPRI.xml", xml, hashlib.sha256(xml).hexdigest(), {"summary": {}}, "ana"))

        # --- Export ----------------------------------------------------------------
        sign_in(app, bruno)
        assert client.get(f"/api/v1/projects/{pid}/export").status_code == 404
        sign_in(app, ana)
        response = client.get(f"/api/v1/projects/{pid}/export")
        assert response.status_code == 200, response.text
        package = response.content
        digest = hashlib.sha256(package).hexdigest()
        assert response.headers["content-disposition"].endswith(f"_{digest}.zip")
        assert int(response.headers["content-length"]) == len(package)

        def send(content):
            return client.post("/api/v1/projects/import", files={"file": ("p.zip", content)})

        # --- Import, by another user -------------------------------------------------
        sign_in(app, Principal(username="admin", is_admin=True))
        assert send(package).status_code == 403
        sign_in(app, bruno)
        response = send(package)
        assert response.status_code == 201, response.text
        imported = response.json()
        assert imported == {"uuid": imported["uuid"], "name": "Caso 1/26 ção",
                            "audio_count": 2, "sha256": digest}
        new = imported["uuid"]
        assert new != pid

        def rows(project):
            """The project's content, without what an import gives anew."""
            return [
                sql("SELECT name, reference, description, created_at, targets, contacts"
                    " FROM projects WHERE uuid = $1", project),
                sql("SELECT name, created_at, position FROM project_controls"
                    " WHERE project_uuid = $1 ORDER BY position",
                    project),
                sql("""SELECT j.file_name, j.file_hash, j.workflow_state, j.error_message,
                              j.transcription_data, j.language, j.num_speakers, j.notes,
                              j.concluded_at, j.concluded_by, j.created_at, c.name
                       FROM jobs j LEFT JOIN project_controls c ON c.uuid = j.control_uuid
                       WHERE j.project_uuid = $1 ORDER BY j.file_name""", project),
                *(sql(f"""SELECT {columns} FROM {table} t JOIN jobs j ON j.uuid = t.job_uuid
                          WHERE j.project_uuid = $1""", project)
                  for table, columns in (
                      ("cue_points", "position_seconds, note, created_by, t.created_at"),
                      ("transcript_edits", "kind, edited_by, edited_at, change_count, changes"),
                      ("call_records", "source_name, content, sha256, data, imported_by,"
                                       " imported_at, history"))),
            ]

        assert rows(new) == rows(pid)
        assert all(rows(new))
        jobs = {name: str(uuid) for name, uuid in
                sql("SELECT file_name, uuid FROM jobs WHERE project_uuid = $1", new)}
        assert not {done, failed} & set(jobs.values())
        assert {row[0] for row in sql(
            "SELECT user_uuid::text FROM jobs WHERE project_uuid = $1", new)} == {users[1]}
        for (folder, suffix), text in texts.items():
            copy = Path(folder, jobs["chamada.wav"] + suffix)
            assert copy.read_text(encoding="utf-8") == text
        for old, copy in ((done, jobs["chamada.wav"]), (failed, jobs["falhou.wav"])):
            assert (Path(settings.upload_dir, f"{copy}.wav").read_bytes()
                    == Path(settings.upload_dir, f"{old}.wav").read_bytes())
        assert not list(Path(settings.translation_dir).glob(f"{jobs['chamada.wav']}*partial*"))
        assert sql("SELECT audio_seconds FROM jobs WHERE project_uuid = $1", new) == [(100.0,)] * 2

        # --- Damaged or changed packages: refused, and nothing is kept -----------------
        there = stored()
        audio, job = "audios/0001/audio.wav", "audios/0002/job.json"
        with zipfile.ZipFile(BytesIO(package)) as archive:
            data = json.loads(archive.read(job))
            completed = json.loads(archive.read("audios/0001/job.json"))
            project = json.loads(archive.read("project.json"))
            wav = archive.read(audio)
        flipped = bytearray(package)
        flipped[len(package) // 4] ^= 1  # inside the first audio

        def with_job(**values):
            return {job: json.dumps({**data, "job": {**data["job"], **values}}).encode()}

        def with_completed(**values):
            return {"audios/0001/job.json": json.dumps(
                {**completed, "job": {**completed["job"], **values}}).encode()}

        for bad, reason in (
            (_repack(package, {audio: wav[:-1] + b"!"}), f"{audio} does not match its SHA-256"),
            (_repack(package, {audio: None}), "not those of its manifest"),
            (_repack(package, {}, extra={"other.txt": b"x"}), "not those of its manifest"),
            (_repack(package, {"manifest.json": None}), "no manifest"),
            (_repack(package, {audio: None}, fix_manifest=True), "damaged"),
            (bytes(flipped), "damaged"),
            (package[:-100], "damaged"),
            (b"not a zip", "damaged"),
            # A matching manifest, but values the application could not handle.
            (_repack(package, with_job(num_speakers=99), True), "damaged"),
            (_repack(package, with_job(created_at="0044-03-15 BC"), True), "damaged"),
            (_repack(package, {"audios/0001/transcript.json": b'[{"start": "x"}]'}, True),
             "not valid"),
            (_repack(package, {"audios/0001/transcript.json": None}, True),
             "audios/0001/transcript.json is missing"),
            *((_repack(package, with_completed(**values), True), "damaged") for values in (
                {"transcription_data": {"language_probability": "x"}},
                {"transcription_data": {"language_probability": True}},
                {"transcription_data": {"language_detection": {"channels": ["x"]}}},
                {"transcription_data": [1]},
                {"diarization_data": "x"},
            )),
            (_repack(package, {"audios/0001/call_record.xml": b"<other/>"}, True),
             "does not match its SHA-256"),
            (_repack(package, {"project.json": json.dumps(
                {**project, "project": {**project["project"], "targets": 1}}).encode()}, True),
             "damaged"),
            (_repack(package, {"audios/0001/translations/..x.json": b"[]"}, True),
             "not a translation"),
        ):
            response = send(bad)
            assert response.status_code == 422, (reason, response.text)
            assert reason in response.json()["detail"], (reason, response.text)
            assert stored() == there, reason

        # An audio said to be waiting never gets into the queue without a token.
        response = send(_repack(package, with_job(
            workflow_state="uploaded", audio_seconds="NaN",
            transcription_data={"language_probability": "x"}), True))
        assert response.status_code == 201, response.text
        assert run(repo.next_queued_job()) is None

        # --- A project with a file missing is not exported as if it were whole ----------
        sign_in(app, ana)
        transcript = Path(settings.transcript_dir, f"{done}.json")
        transcript.unlink()
        response = client.get(f"/api/v1/projects/{pid}/export")
        assert response.status_code == 409
        assert "transcript of chamada.wav is missing" in response.json()["detail"]
        transcript.write_text(json.dumps(before), encoding="utf-8")
        assert client.get(f"/api/v1/projects/{pid}/export").status_code == 200
        Path(settings.upload_dir, f"{done}.wav").unlink()
        response = client.get(f"/api/v1/projects/{pid}/export")
        assert response.status_code == 409
        assert "chamada.wav is missing" in response.json()["detail"]
