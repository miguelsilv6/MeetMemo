"""
Project repository: projects, the audios (jobs) that belong to them, and the
queue of project audios waiting to be processed.
"""
import json
from datetime import datetime
from typing import Optional

import asyncpg
from database import charge_token, get_db, refund_queued

# Workflow states a queued audio can be picked up from, and the step each
# needs next. An audio moves through them until 'completed' or 'error'.
RESUMABLE_STATES = ("uploaded", "transcribed", "diarized")
# States a step leaves an audio in while running. Found at startup, they mean
# the server stopped mid-step, and the audio goes back to where it was.
INTERRUPTED_STATES = {"transcribing": "uploaded", "diarizing": "transcribed", "aligning": "diarized"}

_PROJECT_COLUMNS = ("uuid, name, reference, description, nai, operator, created_at, expires_at,"
                    " user_uuid")

# The lists of names and their phone numbers a project keeps, by kind (their column).
_NAMED_NUMBERS = {"targets": "targets", "contacts": "contacts"}

# detected_language / language_probability: what Whisper detected (None
# until the audio is transcribed).
_JOB_COLUMNS = """j.uuid, j.file_name, j.status_code, j.workflow_state, j.current_step_progress,
                  j.error_message, j.language, j.model_name, j.created_at, j.updated_at,
                  j.num_speakers, j.concluded_at, j.control_uuid,
                  j.transcription_data->>'language' AS detected_language,
                  (j.transcription_data->>'language_probability')::float
                      AS language_probability"""


class ProjectRepository:
    """Data access for projects and their audios."""

    # ------------------------------------------------------------------
    # Projects
    # ------------------------------------------------------------------

    async def create(  # pylint: disable=too-many-arguments,too-many-positional-arguments
        self,
        uuid: str,
        name: str,
        reference: Optional[str],
        description: Optional[str],
        retention_days: int,
        user_uuid: str,
        expires_at: Optional[datetime] = None,
        nai: Optional[str] = None,
        operator: Optional[str] = None,
    ) -> dict:
        """Create a project that expires `retention_days` from now, or at `expires_at`."""
        async with get_db() as conn:
            row = await conn.fetchrow(
                f"""INSERT INTO projects (uuid, name, reference, description, expires_at,
                                          user_uuid, nai, operator)
                    VALUES ($1, $2, $3, $4,
                            COALESCE($7::timestamptz, NOW() + INTERVAL '1 day' * $5), $6, $8, $9)
                    RETURNING {_PROJECT_COLUMNS}""",
                uuid, name, reference, description, retention_days, user_uuid, expires_at,
                nai, operator,
            )
        return dict(row)

    async def list_active(self, user_uuid: Optional[str] = None) -> list[dict]:
        """
        Unexpired projects, newest first, with a count of their audios by state:
        one user's, or everyone's for None.
        """
        async with get_db() as conn:
            rows = await conn.fetch(
                """SELECT p.uuid, p.name, p.reference, p.description, p.nai, p.operator,
                          p.created_at, p.expires_at,
                          p.user_uuid, u.username AS owner,
                          COUNT(j.uuid) AS audio_count,
                          COUNT(j.uuid) FILTER (WHERE j.workflow_state = 'completed')
                              AS completed_count,
                          COUNT(j.uuid) FILTER (WHERE j.workflow_state = 'error')
                              AS error_count,
                          COUNT(j.uuid) FILTER (WHERE j.concluded_at IS NOT NULL)
                              AS concluded_count
                   FROM projects p
                   LEFT JOIN jobs j ON j.project_uuid = p.uuid
                   LEFT JOIN users u ON u.uuid = p.user_uuid
                   WHERE p.expires_at > NOW()
                     AND ($1::uuid IS NULL OR p.user_uuid = $1::uuid
                          OR p.uuid IN (SELECT project_uuid FROM project_members
                                        WHERE user_uuid = $1::uuid))
                   GROUP BY p.uuid, u.username
                   ORDER BY p.created_at DESC""",
                user_uuid,
            )
        return [dict(row) for row in rows]

    async def get(self, uuid: str) -> Optional[dict]:
        """One project, or None once it has expired (its deletion may be pending)."""
        async with get_db() as conn:
            row = await conn.fetchrow(
                f"""SELECT {_PROJECT_COLUMNS}
                    FROM projects WHERE uuid = $1 AND expires_at > NOW()""",
                uuid,
            )
        return dict(row) if row else None

    async def update(  # pylint: disable=too-many-arguments,too-many-positional-arguments
        self, uuid: str, name: str, reference: Optional[str], description: Optional[str],
        nai: Optional[str] = None, operator: Optional[str] = None,
    ) -> Optional[dict]:
        """Change a project's details (not its expiry date: see set_expiry)."""
        async with get_db() as conn:
            row = await conn.fetchrow(
                f"""UPDATE projects SET name = $2, reference = $3, description = $4,
                                        nai = $5, operator = $6
                    WHERE uuid = $1 AND expires_at > NOW()
                    RETURNING {_PROJECT_COLUMNS}""",
                uuid, name, reference, description, nai, operator,
            )
        return dict(row) if row else None

    async def named_numbers(self, uuid: str, kind: str) -> list[dict]:
        """
        The project's targets or contacts (``kind``): [{"name", "numbers"}],
        [] without any (or without the project).
        """
        column = _NAMED_NUMBERS[kind]
        async with get_db() as conn:
            value = await conn.fetchval(f"SELECT {column} FROM projects WHERE uuid = $1", uuid)
        return (json.loads(value) if isinstance(value, str) else value) or []

    async def set_named_numbers(self, uuid: str, kind: str, entries: list[dict]) -> bool:
        """Replace the targets or contacts of an unexpired project; False if there is none."""
        column = _NAMED_NUMBERS[kind]
        async with get_db() as conn:
            done = await conn.execute(
                f"UPDATE projects SET {column} = $2::jsonb WHERE uuid = $1 AND expires_at > NOW()",
                uuid, json.dumps(entries),
            )
        return done != "UPDATE 0"

    async def members(self, uuid: str) -> list[dict]:
        """The users given access to the project: [{"uuid", "username"}], by name."""
        async with get_db() as conn:
            rows = await conn.fetch(
                """SELECT u.uuid, u.username FROM project_members m
                   JOIN users u ON u.uuid = m.user_uuid
                   WHERE m.project_uuid = $1 ORDER BY LOWER(u.username)""",
                uuid,
            )
        return [{"uuid": str(row["uuid"]), "username": row["username"]} for row in rows]

    async def is_member(self, uuid: str, user_uuid: str) -> bool:
        """Whether the user was given access to the project."""
        async with get_db() as conn:
            return bool(await conn.fetchval(
                "SELECT 1 FROM project_members WHERE project_uuid = $1 AND user_uuid = $2",
                uuid, user_uuid,
            ))

    async def set_members(self, uuid: str, user_uuids: list[str]) -> None:
        """Give exactly these users access to the project."""
        async with get_db() as conn:
            async with conn.transaction():
                await conn.execute("DELETE FROM project_members WHERE project_uuid = $1", uuid)
                await conn.executemany(
                    "INSERT INTO project_members (project_uuid, user_uuid) VALUES ($1, $2)",
                    [(uuid, user_uuid) for user_uuid in user_uuids],
                )

    async def move_audio(self, job_uuid: str, source: str, target: str) -> bool:
        """
        Move a finished audio to another unexpired project, out of its control;
        it then belongs to that project's owner. False if it is not in ``source``.
        """
        async with get_db() as conn:
            done = await conn.execute(
                """UPDATE jobs SET project_uuid = p.uuid, user_uuid = p.user_uuid,
                                   control_uuid = NULL, updated_at = NOW()
                   FROM projects p
                   WHERE jobs.uuid = $1 AND jobs.project_uuid = $2
                     AND p.uuid = $3 AND p.expires_at > NOW()""",
                job_uuid, source, target,
            )
        return done != "UPDATE 0"

    async def set_expiry(self, uuid: str, expires_at: datetime) -> Optional[dict]:
        """Give an unexpired project a new expiry date (extended, or set never to expire)."""
        async with get_db() as conn:
            row = await conn.fetchrow(
                f"""UPDATE projects SET expires_at = $2
                    WHERE uuid = $1 AND expires_at > NOW()
                    RETURNING {_PROJECT_COLUMNS}""",
                uuid, expires_at,
            )
        return dict(row) if row else None

    async def files(self, uuid: str) -> list[dict]:
        """Each audio of the project with its file name."""
        async with get_db() as conn:
            rows = await conn.fetch(
                """SELECT uuid, file_name FROM jobs WHERE project_uuid = $1""",
                uuid,
            )
        return [dict(row) for row in rows]

    async def delete(self, uuid: str) -> bool:
        """
        Delete the project and, by cascade, its audios' rows. Audios still
        waiting in the queue get their tokens back.
        """
        async with get_db() as conn:
            async with conn.transaction():
                await refund_queued(conn, "project_uuid = $1", uuid)
                result = await conn.execute("DELETE FROM projects WHERE uuid = $1", uuid)
        return result.endswith(" 1")

    async def expired(self, now: Optional[datetime] = None) -> list[str]:
        """UUIDs of the projects past their expiry date."""
        async with get_db() as conn:
            rows = await conn.fetch(
                "SELECT uuid FROM projects WHERE expires_at <= COALESCE($1, NOW())", now
            )
        return [str(row["uuid"]) for row in rows]

    # ------------------------------------------------------------------
    # Audios
    # ------------------------------------------------------------------

    async def jobs(self, uuid: str) -> list[dict]:
        """The project's audios in upload order."""
        async with get_db() as conn:
            rows = await conn.fetch(
                f"""SELECT {_JOB_COLUMNS}
                    FROM jobs j
                    WHERE j.project_uuid = $1
                    ORDER BY j.created_at, j.uuid""",
                uuid,
            )
        return [dict(row) for row in rows]

    async def add_job(
        self,
        uuid: str,
        project_uuid: str,
        file_name: str,
        file_hash: str,
        language: Optional[str],
        num_speakers: Optional[int] = None,
        control_uuid: Optional[str] = None,
    ) -> None:
        """
        Add an uploaded audio to the project (and its owner), paid with one of
        the owner's tokens; it waits in the queue.

        Raises:
            InsufficientTokensError: If the owner has no token left.
        """
        async with get_db() as conn:
            async with conn.transaction():
                owner = await conn.fetchval(
                    "SELECT user_uuid FROM projects WHERE uuid = $1", project_uuid
                )
                await charge_token(conn, owner, uuid)
                await conn.execute(
                    """INSERT INTO jobs (uuid, file_name, status_code, file_hash, workflow_state,
                                         language, project_uuid, user_uuid, num_speakers,
                                         control_uuid)
                       VALUES ($1, $2, 202, $3, 'uploaded', $4, $5, $6, $7, $8)""",
                    uuid, file_name, file_hash, language, project_uuid, owner, num_speakers,
                    control_uuid,
                )

    # ------------------------------------------------------------------
    # Controls
    # ------------------------------------------------------------------

    async def controls(self, project_uuid) -> list[dict]:
        """The project's controls, as the user ordered them, then in creation order."""
        async with get_db() as conn:
            rows = await conn.fetch(
                """SELECT uuid, name, created_at FROM project_controls
                   WHERE project_uuid = $1
                   ORDER BY position NULLS LAST, created_at, uuid""",
                project_uuid,
            )
        return [{**dict(row), "uuid": str(row["uuid"])} for row in rows]

    async def control_exists(self, project_uuid, control_uuid) -> bool:
        """Whether the control belongs to the project."""
        async with get_db() as conn:
            return bool(await conn.fetchval(
                "SELECT 1 FROM project_controls WHERE project_uuid = $1 AND uuid = $2",
                project_uuid, control_uuid,
            ))

    async def add_control(self, uuid, project_uuid, name: str) -> Optional[dict]:
        """Create a control; None if the project already has one with that name."""
        try:
            async with get_db() as conn:
                row = await conn.fetchrow(
                    """INSERT INTO project_controls (uuid, project_uuid, name)
                       VALUES ($1, $2, $3) RETURNING uuid, name, created_at""",
                    uuid, project_uuid, name,
                )
        except asyncpg.UniqueViolationError:
            return None
        return {**dict(row), "uuid": str(row["uuid"])}

    async def rename_control(self, project_uuid, control_uuid, name: str) -> Optional[dict]:
        """
        Rename a control. Returns it, None if it is not the project's.

        Raises:
            asyncpg.UniqueViolationError: If another control has that name.
        """
        async with get_db() as conn:
            row = await conn.fetchrow(
                """UPDATE project_controls SET name = $3
                   WHERE project_uuid = $1 AND uuid = $2
                   RETURNING uuid, name, created_at""",
                project_uuid, control_uuid, name,
            )
        return {**dict(row), "uuid": str(row["uuid"])} if row else None

    async def order_controls(self, project_uuid, control_uuids: list) -> bool:
        """Put the project's controls in this order; False unless they are exactly its controls."""
        async with get_db() as conn:
            async with conn.transaction():
                rows = await conn.fetch(
                    "SELECT uuid FROM project_controls WHERE project_uuid = $1 FOR UPDATE",
                    project_uuid,
                )
                if sorted(row["uuid"] for row in rows) != sorted(control_uuids):
                    return False
                await conn.execute(
                    """UPDATE project_controls c SET position = o.place
                       FROM unnest($1::uuid[]) WITH ORDINALITY AS o(uuid, place)
                       WHERE c.uuid = o.uuid""",
                    control_uuids,
                )
        return True

    async def delete_control(self, project_uuid, control_uuid) -> bool:
        """Delete a control; its audios stay in the project, without a control."""
        async with get_db() as conn:
            result = await conn.execute(
                "DELETE FROM project_controls WHERE project_uuid = $1 AND uuid = $2",
                project_uuid, control_uuid,
            )
        return result.endswith(" 1")

    async def set_job_control(self, project_uuid, job_uuid, control_uuid) -> bool:
        """Move an audio of the project to a control (None: to none)."""
        async with get_db() as conn:
            result = await conn.execute(
                "UPDATE jobs SET control_uuid = $3 WHERE project_uuid = $1 AND uuid = $2",
                project_uuid, job_uuid, control_uuid,
            )
        return result.endswith(" 1")

    async def delete_job(self, project_uuid: str, job_uuid: str) -> bool:
        """
        Delete one audio's row; if it was still waiting in the queue, its
        token comes back.
        """
        async with get_db() as conn:
            async with conn.transaction():
                await refund_queued(
                    conn, "project_uuid = $1 AND uuid = $2", project_uuid, job_uuid
                )
                result = await conn.execute(
                    "DELETE FROM jobs WHERE project_uuid = $1 AND uuid = $2",
                    project_uuid, job_uuid,
                )
        return result.endswith(" 1")

    async def job_exists(self, job_uuid: str) -> bool:
        """Whether the audio's row still exists."""
        async with get_db() as conn:
            return bool(await conn.fetchval("SELECT 1 FROM jobs WHERE uuid = $1", job_uuid))

    async def find_job_by_hash(self, project_uuid: str, file_hash: str) -> Optional[dict]:
        """The project's audio with this content hash, if already uploaded."""
        async with get_db() as conn:
            row = await conn.fetchrow(
                f"""SELECT {_JOB_COLUMNS}
                    FROM jobs j
                    WHERE j.project_uuid = $1 AND j.file_hash = $2
                    LIMIT 1""",
                project_uuid, file_hash,
            )
        return dict(row) if row else None

    async def get_job(self, project_uuid: str, job_uuid: str) -> Optional[dict]:
        """One audio of the project, or None."""
        async with get_db() as conn:
            row = await conn.fetchrow(
                f"""SELECT {_JOB_COLUMNS}
                    FROM jobs j
                    WHERE j.project_uuid = $1 AND j.uuid = $2""",
                project_uuid, job_uuid,
            )
        return dict(row) if row else None

    # ------------------------------------------------------------------
    # Queue
    # ------------------------------------------------------------------

    async def next_queued_job(self) -> Optional[dict]:
        """
        The audio to process next: the oldest one with a step still to run,
        across all projects that have not expired.
        """
        async with get_db() as conn:
            row = await conn.fetchrow(
                f"""SELECT {_JOB_COLUMNS}, j.project_uuid
                    FROM jobs j
                    JOIN projects p ON p.uuid = j.project_uuid
                    WHERE j.workflow_state = ANY($1::text[])
                      AND p.expires_at > NOW()
                    ORDER BY j.created_at, j.uuid
                    LIMIT 1""",
                list(RESUMABLE_STATES),
            )
        return dict(row) if row else None

    async def requeue_interrupted(self) -> int:
        """
        Put audios left mid-step by a restart back before that step: the queue
        resumes a project's, and opening a single one again resumes it.
        """
        async with get_db() as conn:
            result = await conn.execute(
                """UPDATE jobs SET workflow_state = CASE workflow_state
                        WHEN 'transcribing' THEN 'uploaded'
                        WHEN 'diarizing' THEN 'transcribed'
                        WHEN 'aligning' THEN 'diarized'
                    END,
                    current_step_progress = 0
                   WHERE workflow_state = ANY($1::text[])""",
                list(INTERRUPTED_STATES),
            )
        return int(result.split()[-1])

    async def mark_error(self, job_uuid: str, message: str) -> None:
        """
        Fail an audio whose processing stopped with an error the steps did not
        record themselves (before a step started, or mid-step): otherwise it
        would stay queued or "processing" forever, with its token spent.
        """
        async with get_db() as conn:
            await conn.execute(
                """UPDATE jobs SET workflow_state = 'error', status_code = 500,
                                  error_message = $2
                   WHERE uuid = $1 AND workflow_state = ANY($3::text[])""",
                job_uuid, message, [*RESUMABLE_STATES, *INTERRUPTED_STATES],
            )

    async def retry_job(self, project_uuid: str, job_uuid: str) -> bool:
        """
        Queue a failed audio again from the start, paid with a new token (its
        first one came back when it failed).

        Raises:
            InsufficientTokensError: If the owner has no token left.
        """
        async with get_db() as conn:
            async with conn.transaction():
                owner = await conn.fetchval(
                    """UPDATE jobs SET workflow_state = 'uploaded', status_code = 202,
                                      current_step_progress = 0, error_message = NULL,
                                      token_refundable = TRUE
                       WHERE project_uuid = $1 AND uuid = $2 AND workflow_state = 'error'
                       RETURNING user_uuid""",
                    project_uuid, job_uuid,
                )
                if owner is None:
                    return False
                await charge_token(conn, owner, job_uuid)
        return True

    async def estimate_rows(self, uuids: list[str]) -> dict[str, dict]:
        """What estimating each of these audios needs (services/eta.py), by UUID."""
        if not uuids:
            return {}
        async with get_db() as conn:
            rows = await conn.fetch(
                """SELECT uuid, workflow_state, current_step_progress, audio_seconds,
                          step_started_at, step_model, model_name, language,
                          transcription_data->>'channel_mode' AS channel_mode
                   FROM jobs WHERE uuid = ANY($1::uuid[])""",
                uuids,
            )
        return {str(row["uuid"]): dict(row) for row in rows}

    async def queue_order(self) -> list[str]:
        """UUIDs of the audios waiting in the queue, the next to run first."""
        async with get_db() as conn:
            rows = await conn.fetch(
                """SELECT j.uuid
                   FROM jobs j JOIN projects p ON p.uuid = j.project_uuid
                   WHERE j.workflow_state = ANY($1::text[]) AND p.expires_at > NOW()
                   ORDER BY j.created_at, j.uuid""",
                list(RESUMABLE_STATES),
            )
        return [str(row["uuid"]) for row in rows]

    async def active_jobs(self) -> list[dict]:
        """
        Everyone's audios being processed, and the project ones waiting in the
        queue, oldest first. (A single audio not being processed waits for its
        page, not for the server.)
        """
        async with get_db() as conn:
            rows = await conn.fetch(
                f"""SELECT {_JOB_COLUMNS}, j.project_uuid, j.user_uuid
                    FROM jobs j LEFT JOIN projects p ON p.uuid = j.project_uuid
                    WHERE j.workflow_state = ANY($1::text[])
                       OR (j.workflow_state = ANY($2::text[]) AND p.expires_at > NOW())
                    ORDER BY j.created_at, j.uuid""",
                list(INTERRUPTED_STATES), list(RESUMABLE_STATES),
            )
        return [dict(row) for row in rows]
