"""
The TAC database the administrator downloaded (see migrations/016_tac_database.sql).
"""
from typing import Optional

from database import get_db

_STATUS = "entries, sha256, source_url, updated_by, updated_at"


class TacRepository:
    """Data access for the downloaded TAC database (one at most)."""

    async def status(self) -> Optional[dict]:
        """When, by whom and from where it was downloaded, without its content; None if never."""
        async with get_db() as conn:
            row = await conn.fetchrow(f"SELECT {_STATUS} FROM tac_database WHERE id = 1")
        return {"source": "osmocom", **dict(row)} if row else None

    async def content(self) -> Optional[str]:
        """The downloaded database (trimmed CSV), or None if never downloaded."""
        async with get_db() as conn:
            return await conn.fetchval("SELECT content FROM tac_database WHERE id = 1")

    async def save(  # pylint: disable=too-many-arguments,too-many-positional-arguments
        self, content: str, entries: int, sha256: str, source_url: str, updated_by: str
    ) -> dict:
        """Keep a new download, replacing the one before."""
        async with get_db() as conn:
            row = await conn.fetchrow(
                f"""INSERT INTO tac_database (id, content, entries, sha256, source_url, updated_by)
                    VALUES (1, $1, $2, $3, $4, $5)
                    ON CONFLICT (id) DO UPDATE SET content = $1, entries = $2, sha256 = $3,
                        source_url = $4, updated_by = $5, updated_at = NOW()
                    RETURNING {_STATUS}""",
                content, entries, sha256, source_url, updated_by,
            )
        return {"source": "osmocom", **dict(row)}
