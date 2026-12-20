"""
History of an audio's transcript changes (see migrations/026_transcript_edits.sql).
"""
import json
from typing import Optional

from database import get_db
from utils.transcript_diff import change_count, transcript_changes

_COLUMNS = "id, kind, edited_by, edited_at, change_count, changes"


class TranscriptEditRepository:
    """Data access for the transcript edit history (rows are only added)."""

    async def record(
        self, job_uuid: str, kind: str, edited_by: Optional[str],
        before: list[dict], after: list[dict],
    ) -> Optional[dict]:
        """
        Add what changed from ``before`` to ``after``; nothing for a save that
        changed nothing (an edit or rename), but always for a re-transcription.
        """
        changes = transcript_changes(before, after)
        if not changes and kind != "retranscription":
            return None
        async with get_db() as conn:
            row = await conn.fetchrow(
                f"""INSERT INTO transcript_edits
                        (job_uuid, kind, edited_by, change_count, changes)
                    VALUES ($1, $2, $3, $4, $5::jsonb) RETURNING {_COLUMNS}""",
                job_uuid, kind, edited_by, change_count(changes), json.dumps(changes),
            )
        return _entry(row)

    async def list(self, job_uuid: str) -> list[dict]:
        """The audio's transcript changes, newest first."""
        async with get_db() as conn:
            rows = await conn.fetch(
                f"""SELECT {_COLUMNS} FROM transcript_edits WHERE job_uuid = $1
                    ORDER BY id DESC""",
                job_uuid,
            )
        return [_entry(row) for row in rows]


def _entry(row) -> dict:
    entry = dict(row)
    if isinstance(entry["changes"], str):
        entry["changes"] = json.loads(entry["changes"])
    return entry
