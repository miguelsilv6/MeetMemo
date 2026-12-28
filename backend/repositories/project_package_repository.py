"""
A project's rows as they go into, and come out of, an export package.

Only the columns listed here travel. The owner, the UUIDs and the expiry are
never taken from a package: whoever imports it sets them.
"""
import json
from typing import Optional

from database import get_db

_COLUMNS = {
    "projects": "name, reference, description, nai, operator, created_at, targets, contacts",
    "project_controls": "name, created_at, position",
    "jobs": """file_name, original_file_name, file_hash, workflow_state, status_code,
               current_step_progress, processing_stage, error_message, transcription_data,
               diarization_data, model_name, language, num_speakers, audio_seconds, notes,
               concluded_at, concluded_by, created_at""",
    "cue_points": "position_seconds, note, created_by, created_at, updated_at",
    "transcript_edits": "kind, edited_by, edited_at, change_count, changes",
    "call_records": "source_name, sha256, data, imported_by, imported_at, history",
}
# What only the importer sets, never read from a package.
_IMPORT_COLUMNS = {
    "projects": "uuid, user_uuid, expires_at",
    "project_controls": "uuid, project_uuid",
    "jobs": "uuid, user_uuid, project_uuid, control_uuid, expires_at",
    "cue_points": "job_uuid",
    "transcript_edits": "job_uuid",
    "call_records": "job_uuid, content",
}


class ProjectPackageRepository:
    """Reads and writes whole projects for services/project_package.py."""

    async def _rows(self, table: str, where: str, order: str, value: str) -> list[dict]:
        async with get_db() as conn:
            rows = await conn.fetch(
                f"""SELECT to_jsonb(t) FROM
                        (SELECT {_COLUMNS[table]} FROM {table} WHERE {where} = $1
                         ORDER BY {order}) t""",
                value,
            )
        return [json.loads(row[0]) for row in rows]

    async def project(self, project_uuid: str) -> Optional[dict]:
        """The project's details, or None."""
        rows = await self._rows("projects", "uuid", "uuid", project_uuid)
        return rows[0] if rows else None

    async def controls(self, project_uuid: str) -> list[dict]:
        """The project's controls, in the order the project shows them."""
        return await self._rows(
            "project_controls", "project_uuid", "position NULLS LAST, created_at, uuid",
            project_uuid,
        )

    async def job(self, job_uuid: str) -> Optional[dict]:
        """An audio's row and those that hang from it, or None if it was deleted."""
        rows = await self._rows("jobs", "uuid", "uuid", job_uuid)
        if not rows:
            return None
        call_record = await self._rows("call_records", "job_uuid", "job_uuid", job_uuid)
        async with get_db() as conn:
            control = await conn.fetchval(
                """SELECT c.name FROM jobs j JOIN project_controls c ON c.uuid = j.control_uuid
                   WHERE j.uuid = $1""",
                job_uuid,
            )
        return {
            "job": rows[0],
            "control": control,
            "cue_points": await self._rows("cue_points", "job_uuid", "id", job_uuid),
            "transcript_edits": await self._rows("transcript_edits", "job_uuid", "id", job_uuid),
            "call_record": call_record[0] if call_record else None,
        }

    async def insert(self, conn, table: str, row: dict) -> None:
        """
        Add a package's row, inside the caller's transaction. It is read back,
        so a value the application could not read later (a date before year 1)
        fails here.
        """
        columns = f"{_COLUMNS[table]}, {_IMPORT_COLUMNS[table]}"
        await conn.fetchrow(
            f"""INSERT INTO {table} ({columns})
                SELECT {columns} FROM jsonb_populate_record(NULL::{table}, $1::jsonb)
                RETURNING {_COLUMNS[table]}""",
            json.dumps(row),
        )
