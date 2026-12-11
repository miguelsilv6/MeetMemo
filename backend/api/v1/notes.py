"""
Notes router: the user's own notes ("Observações") on an audio.

Only the audio's owner (or the administrator) reaches these routes, through
the same path guard as the audio's other routes.
"""
import logging

from access import authorize_path, require_request_header
from database import get_db
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

logger = logging.getLogger(__name__)

router = APIRouter(dependencies=[Depends(require_request_header), Depends(authorize_path)])

MAX_NOTES = 20_000


class NotesRequest(BaseModel):
    """The audio's notes, replacing the ones it had."""

    notes: str = Field(max_length=MAX_NOTES)


@router.get("/jobs/{uuid}/notes")
async def get_notes(uuid: str) -> dict:
    """The audio's notes ('' when it has none)."""
    async with get_db() as conn:
        notes = await conn.fetchval("SELECT notes FROM jobs WHERE uuid = $1", uuid)
    if notes is None:
        raise HTTPException(status_code=404, detail="Job not found")
    return {"notes": notes}


@router.put("/jobs/{uuid}/notes")
async def put_notes(uuid: str, body: NotesRequest) -> dict:
    """Save the audio's notes."""
    async with get_db() as conn:
        notes = await conn.fetchval(
            "UPDATE jobs SET notes = $2 WHERE uuid = $1 RETURNING notes", uuid, body.notes
        )
    if notes is None:
        raise HTTPException(status_code=404, detail="Job not found")
    logger.info("Notes of job %s saved (%d characters)", uuid, len(notes))
    return {"notes": notes}
