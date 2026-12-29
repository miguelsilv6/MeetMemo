"""Every change made through the API is kept in the audit trail, under who made it."""
import services.audit as audit
from access import Principal, get_principal
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from tests.auth_helpers import sign_in


class _Repo:
    def __init__(self):
        self.entries = []

    async def record_audit(self, actor, key, old, new):
        self.entries.append((actor, key, old, new))


def _client(monkeypatch):
    repo = _Repo()
    monkeypatch.setattr(audit, "AdminRepository", lambda: repo)
    app = FastAPI()

    @app.middleware("http")
    async def audit_changes(request, call_next):
        response = await call_next(request)
        await audit.audit_request(request, response.status_code)
        return response

    @app.patch("/api/v1/jobs/{uuid}")
    async def rename(uuid: str, _p=Depends(get_principal)):
        return {"uuid": uuid}

    @app.post("/api/v1/search")
    async def search(_p=Depends(get_principal)):
        return {}

    @app.get("/api/v1/jobs/{uuid}")
    async def read(uuid: str, _p=Depends(get_principal)):
        return {}

    @app.delete("/api/v1/jobs/{uuid}")
    async def refused(uuid: str, _p=Depends(get_principal)):
        from fastapi import HTTPException  # pylint: disable=import-outside-toplevel
        raise HTTPException(status_code=409)

    sign_in(app, Principal(username="ana", user_uuid="u1"))
    return TestClient(app), repo


def test_changes_are_recorded_under_who_made_them(monkeypatch):
    client, repo = _client(monkeypatch)
    assert client.patch("/api/v1/jobs/j1").status_code == 200
    assert repo.entries == [("ana", "request:PATCH /jobs/{uuid}", None,
                             {"path": "/api/v1/jobs/j1", "status": 200})]


def test_reads_refusals_and_searches_are_not_recorded(monkeypatch):
    client, repo = _client(monkeypatch)
    client.get("/api/v1/jobs/j1")
    client.post("/api/v1/search")
    assert client.delete("/api/v1/jobs/j1").status_code == 409
    assert repo.entries == []
