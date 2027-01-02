"""
A project's summaries against a real PostgreSQL database: one request queues
those missing, their progress is followed, and the Word document has each
call's data and summary, in the calls' order, without any transcript.

Skipped unless MEETMEMO_TEST_DATABASE_URL points at a disposable database, e.g.
    MEETMEMO_TEST_DATABASE_URL=postgresql://postgres@localhost:5432/meetmemo_test
The database is reset (all MeetMemo tables dropped) before the test runs.
"""
import json
import uuid as uuid_lib
from contextlib import asynccontextmanager
from datetime import timezone
from io import BytesIO
from pathlib import Path

import pytest

from tests.auth_helpers import REQUEST_HEADERS, sign_in
from tests.test_llm_tasks_integration import _FakeLlm
from tests.test_tokens_integration import TEST_DATABASE_URL, _load, _reset_database, _settings

pytestmark = pytest.mark.skipif(
    not TEST_DATABASE_URL, reason="MEETMEMO_TEST_DATABASE_URL not set"
)

LONG = "o carro azul segue amanhã de manhã para Lisboa com duas pessoas"


def test_project_summaries_against_real_postgres(monkeypatch, tmp_path):
    # pylint: disable=import-outside-toplevel,too-many-locals,too-many-statements
    from docx import Document
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    _reset_database()
    settings = _settings(tmp_path)
    settings.summary_path = Path(settings.summary_dir)
    settings.llm_api_url = "http://fake-llm"
    settings.llm_model_name = "fake-model"
    settings.llm_timeout = 60.0
    settings.llm_api_key = None
    settings.timezone = timezone.utc
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)

    import database
    from access import Principal
    from repositories.call_record_repository import CallRecordRepository
    from repositories.job_repository import JobRepository
    from repositories.llm_task_repository import LlmTaskRepository
    from repositories.project_repository import ProjectRepository
    from repositories.user_repository import UserRepository
    from services.job_files import SUMMARY_OUTDATED_NOTE, mark_summary_outdated
    from services.llm_tasks import LlmTaskQueue, LlmTaskRunner
    from services.summary_service import SummaryService

    api = _load("project_summaries")
    llm = _FakeLlm()
    summary_service = SummaryService(llm, settings)

    @asynccontextmanager
    async def lifespan(_app):
        await database.init_database()
        for name in ("projects", "users", "tokens", "llm_tasks"):
            await getattr(database, f"ensure_{name}_schema")()
        yield
        await database.close_database()

    app = FastAPI(lifespan=lifespan)
    app.include_router(api.router, prefix="/api/v1")
    app.dependency_overrides[api.get_settings] = lambda: settings
    app.dependency_overrides[api.get_summary_service] = lambda: summary_service

    with TestClient(app, headers=REQUEST_HEADERS) as client:

        def run(coro):
            async def call():
                return await coro

            return client.portal.call(call)

        users = [str(uuid_lib.uuid4()) for _ in range(2)]
        for uuid, name in zip(users, ("ana", "bruno")):
            run(UserRepository().create(uuid, name, name, "hash"))
        repo = ProjectRepository()
        pid = str(uuid_lib.uuid4())
        run(repo.create(pid, "Caso 1", None, None, 7, users[0]))
        run(repo.set_named_numbers(pid, "contacts", [{"name": "Rui", "numbers": ["912345678"]}]))
        base = f"/api/v1/projects/{pid}/summaries"

        def add(name, text, call=None, state="completed"):
            uuid = str(uuid_lib.uuid4())
            run(database.add_job(uuid, name, 200, uuid, user_uuid=users[0]))
            run(database.update_workflow_state(uuid, state, 100))

            async def into_project():
                async with database.get_db() as conn:
                    await conn.execute(
                        "UPDATE jobs SET project_uuid = $2 WHERE uuid = $1", uuid, pid)

            run(into_project())
            Path(settings.transcript_dir, f"{uuid}.json").write_text(json.dumps(
                [{"speaker": "SPEAKER_00", "start": 0, "end": 1, "text": text}]), encoding="utf-8")
            if call:
                run(CallRecordRepository().save(
                    uuid, "TranslatedPRI.xml", b"x", "h", {"summary": call}, "ana"))
            return uuid

        add("nodata.wav", LONG)
        # In December, before November of the text order: sorted as dates.
        add("late.wav", LONG, {"target_product_number": "20", "caller": "351912345678",
                               "callee": "210000000", "start": "01-12-2026 09:00:00"})
        add("early.wav", "sim está bem", {"target_product_number": "10", "caller": "210000000",
                                          "callee": "912345678", "start": "17-11-2026 20:31:50"})
        add("waiting.wav", LONG, state="uploaded")

        # Only the owner reaches it.
        sign_in(app, Principal(username="bruno", user_uuid=users[1]))
        assert [client.get(base).status_code, client.post(base).status_code,
                client.get(f"{base}/docx").status_code] == [404, 404, 404]
        sign_in(app, Principal(username="ana", user_uuid=users[0]))

        def counts():
            return tuple(client.get(base).json()[key]
                         for key in ("total", "summarized", "pending", "failed"))

        assert counts() == (3, 0, 0, 0)
        assert client.post(base).json() == {"queued": 3}
        client.post(base)  # asked twice: still one task each
        assert counts() == (3, 0, 3, 0)

        tasks = LlmTaskRepository()
        queue = LlmTaskQueue(
            tasks, LlmTaskRunner(settings, tasks, JobRepository(), summary_service).run)
        llm.fail_with = ValueError("down")
        assert run(queue.run_next())  # nodata.wav, the first uploaded
        llm.fail_with = None
        assert counts() == (3, 0, 2, 1)
        while run(queue.run_next()):
            pass
        assert counts() == (3, 2, 0, 1)
        assert client.post(base).json() == {"queued": 1}  # only the one that failed

        mark_summary_outdated(settings, next(
            path.stem for path in settings.summary_path.iterdir()
            if "vinte linhas" in path.read_text(encoding="utf-8")))
        response = client.get(f"{base}/docx")
        assert response.status_code == 200, response.text
        assert "Caso%201_Resumos.docx" in response.headers["content-disposition"]
        document = Document(BytesIO(response.content))
        text = "\n".join(p.text for p in document.paragraphs)
        assert [p.text for p in document.paragraphs if p.style.name == "Heading 2"] == [
            "Produto n.º 10", "Produto n.º 20", "nodata.wav", "waiting.wav"]
        assert "De: 912345678 (Rui)\nPara: 210000000\nData e hora: 01-12-2026 09:00:00" in text
        assert "A chamada tratou de vinte linhas." in text
        # Only the one whose transcript was changed afterwards says so.
        assert text.count(SUMMARY_OUTDATED_NOTE) == 1
        assert text.count("Sem resumo disponível.") == 2
        # Not even the very short recording's, which its own summary quotes.
        assert "demasiado curta" in text
        assert "sim está bem" not in text and LONG not in text
