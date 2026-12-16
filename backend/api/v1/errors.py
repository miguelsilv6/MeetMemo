"""
Errors the browser reports (a page that crashed), kept in the error log the
administrator reads in the admin panel.
"""
from typing import Optional

from access import Principal, get_session_principal, require_request_header
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from services.error_log import MAX_DETAILS, MAX_MESSAGE, browser_may_report, save_error

router = APIRouter(dependencies=[Depends(require_request_header)])


class ClientErrorRequest(BaseModel):
    """What the browser knows of an error."""

    message: str = Field(min_length=1, max_length=MAX_MESSAGE)
    details: Optional[str] = Field(default=None, max_length=MAX_DETAILS)
    url: Optional[str] = Field(default=None, max_length=500)


@router.post("/client-errors", status_code=204)
async def report_client_error(
    body: ClientErrorRequest,
    principal: Principal = Depends(get_session_principal),
) -> None:
    """Keep an error a signed-in user's browser met (a few a minute at most)."""
    if not browser_may_report(principal.username):
        raise HTTPException(status_code=429, detail="Too many error reports")
    await save_error("browser", body.message, body.details, None, principal.username, body.url)
