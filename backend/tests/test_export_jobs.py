"""An asynchronous export is created with its type and written in the background."""
import importlib.util
from datetime import timezone
from pathlib import Path
from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient
from services.export_service import ExportService

from tests.auth_helpers import REQUEST_HEADERS, sign_in

JOB = "1b4e28ba-2fa1-11d2-883f-0016d3cca427"


def test_an_export_job_is_created_and_written(tmp_path):
    spec = importlib.util.spec_from_file_location(
        "export_jobs_api_under_test",
        Path(__file__).resolve().parents[1] / "api" / "v1" / "export_jobs.py",
    )
    api = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(api)
    created, statuses = [], []
    (tmp_path / f"{JOB}.json").write_text(
        '[{"speaker": "SPEAKER_00", "text": "Bom dia", "start": "0.00", "end": "1.00"}]'
    )

    class NoCallRecords:
        async def get(self, _job_uuid):
            return None

    api.CallRecordRepository = NoCallRecords

    class Summaries:
        async def get_cached_summary(self, _job_uuid):
            return "# Resumo"

    class Jobs:
        async def get(self, uuid):
            return {"uuid": uuid, "file_name": "call.wav"} if uuid == JOB else None

    class Exports:
        async def create(self, export_uuid, job_uuid, export_type, status_code):
            created.append((job_uuid, export_type, status_code))

        async def update_status(self, _export_uuid, status_code):
            statuses.append(status_code)

        def __getattr__(self, name):  # progress, error and file path updates
            async def ignore(*_args, **_kwargs):
                return None
            return ignore

    app = FastAPI()
    app.include_router(api.router, prefix="/api/v1")
    app.dependency_overrides[api.get_job_repository] = Jobs
    app.dependency_overrides[api.get_export_repository] = Exports
    settings = SimpleNamespace(transcript_dir=str(tmp_path),
                               transcript_edited_dir=str(tmp_path / "edited"),
                               export_dir=str(tmp_path / "exports"), timezone=timezone.utc)
    app.dependency_overrides[api.get_export_service] = lambda: ExportService(settings, None)
    app.dependency_overrides[api.get_summary_service] = Summaries
    app.dependency_overrides[api.get_settings] = lambda: settings
    sign_in(app)
    client = TestClient(app, headers=REQUEST_HEADERS)

    response = client.post(f"/api/v1/jobs/{JOB}/export-jobs", json={"export_type": "markdown"})

    assert response.status_code == 202, response.text
    assert created == [(JOB, "markdown", 202)]
    assert statuses == [200]  # the background task ran and wrote the file
    (exported,) = (tmp_path / "exports").iterdir()
    assert "# Resumo" in exported.read_text()
