"""
Search router: a text in every transcript the caller may open.

The text goes in the request's body, never in the address: what an
investigator searches for must not end up in the servers' access logs.
"""
import asyncio
import json
import unicodedata
from pathlib import Path

from access import Principal, get_principal, require_request_header
from config import Settings, get_settings
from database import get_db
from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

router = APIRouter(dependencies=[Depends(require_request_header)])

MAX_AUDIOS = 50
MAX_LINES = 5


class SearchRequest(BaseModel):
    """The text to look for."""

    query: str = Field(min_length=2, max_length=200)


def fold(text: str) -> str:
    """The text without case, accents or repeated spaces ("João  Sá" and "joao sa" match)."""
    plain = "".join(
        c for c in unicodedata.normalize("NFD", text) if not unicodedata.combining(c)
    )
    return " ".join(plain.casefold().split())


def _segments(settings: Settings, job_uuid: str) -> list[dict]:
    """The transcript as it is now: the edited copy, if there is one."""
    for folder in (settings.transcript_edited_dir, settings.transcript_dir):
        try:
            segments = json.loads(Path(folder, f"{job_uuid}.json").read_text(encoding="utf-8"))
        except FileNotFoundError:
            continue
        except ValueError:
            return []
        return segments if isinstance(segments, list) else []
    return []


def search_transcripts(settings: Settings, jobs: list[dict], query: str) -> dict:
    """
    The audios whose name or transcript has the text, with their first lines
    that do. Blocking.

    shortcut: every transcript is read on each search, fine for thousands of
    calls; index the text in PostgreSQL if searches become slow.
    """
    needle = fold(query)
    results = []
    if needle:
        for job in jobs:
            job_uuid = str(job["uuid"])
            lines = [s for s in _segments(settings, job_uuid) if needle in fold(s.get("text") or "")]
            if not lines and needle not in fold(job["file_name"] or ""):
                continue
            if len(results) == MAX_AUDIOS:
                return {"results": results, "more": True}
            results.append({
                "uuid": job_uuid,
                "file_name": job["file_name"],
                "project_uuid": job["project_uuid"] and str(job["project_uuid"]),
                "project_name": job["project_name"],
                "line_count": len(lines),
                "lines": [
                    {"start": float(s.get("start") or 0), "speaker": s.get("speaker") or "",
                     "text": s["text"]}
                    for s in lines[:MAX_LINES]
                ],
            })
    return {"results": results, "more": False}


@router.post("/search")
async def search(
    body: SearchRequest,
    principal: Principal = Depends(get_principal),
    settings: Settings = Depends(get_settings),
) -> dict:
    """
    Search the caller's transcripts and those of the projects shared with them
    (everyone's for the administrator), newest first.
    """
    async with get_db() as conn:
        jobs = await conn.fetch(
            """SELECT j.uuid, j.file_name, j.project_uuid, p.name AS project_name
               FROM jobs j LEFT JOIN projects p ON p.uuid = j.project_uuid
               WHERE j.workflow_state = 'completed'
                 AND ($1::uuid IS NULL OR j.user_uuid = $1::uuid
                      OR j.project_uuid IN (SELECT project_uuid FROM project_members
                                            WHERE user_uuid = $1::uuid))
               ORDER BY j.created_at DESC""",
            None if principal.is_admin else principal.user_uuid,
        )
    return await asyncio.to_thread(search_transcripts, settings, jobs, body.query)
