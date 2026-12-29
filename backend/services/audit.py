"""
Every change a signed-in user (or the administrator) makes through the API,
kept in the audit trail the administrator reads, under who made it.

The administrator's own panel records its changes in detail (see api/v1/admin.py),
so its requests are not recorded again here.
"""
import logging

from repositories.admin_repository import AdminRepository

logger = logging.getLogger(__name__)

_CHANGES = {"POST", "PUT", "PATCH", "DELETE"}
# Reads sent as POST, the browser's own error reports, and what is audited elsewhere.
_NOT_CHANGES = ("/api/v1/admin", "/api/v1/search", "/api/v1/client-errors",
                "/api/v1/auth/login", "/api/v1/auth/logout")
# The audit key of a request: "request:" + method + route, e.g. "request:PATCH /jobs/{uuid}".
PREFIX = "request:"


def audit_key(request) -> str | None:
    """The audit entry's key for this request, or None if it changes nothing to record."""
    path = request.url.path
    if request.method not in _CHANGES or path.startswith(_NOT_CHANGES):
        return None
    route = getattr(request.scope.get("route"), "path", None) or path
    return f"{PREFIX}{request.method} {route.removeprefix('/api/v1')}"


async def audit_request(request, status_code: int, repo: AdminRepository | None = None) -> None:
    """Record a change that went through (2xx) with who made it; never fails the request."""
    principal = getattr(request.state, "principal", None)
    key = audit_key(request)
    if principal is None or key is None or not 200 <= status_code < 300:
        return
    try:
        await (repo or AdminRepository()).record_audit(
            principal.username, key, None, {"path": request.url.path, "status": status_code},
        )
    except Exception:  # pylint: disable=broad-except
        logger.exception("Could not record %s by %s in the audit trail", key, principal.username)
