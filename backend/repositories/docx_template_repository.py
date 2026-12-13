"""
The Word template of the transcript export (see migrations/020_docx_template.sql).
"""
from typing import Optional

from database import get_db

_STATUS = "file_name, size, sha256, updated_by, updated_at"


class DocxTemplateRepository:
    """Data access for the imported Word template (one at most)."""

    async def status(self) -> Optional[dict]:
        """Its name, size, hash and who imported it when, without its content; None if none."""
        async with get_db() as conn:
            row = await conn.fetchrow(f"SELECT {_STATUS} FROM docx_template WHERE id = 1")
        return dict(row) if row else None

    async def content(self) -> Optional[bytes]:
        """The template's file, or None if none was imported."""
        async with get_db() as conn:
            return await conn.fetchval("SELECT content FROM docx_template WHERE id = 1")

    async def save(self, file_name: str, content: bytes, sha256: str, updated_by: str) -> dict:
        """Keep a new template, replacing the one before."""
        async with get_db() as conn:
            row = await conn.fetchrow(
                f"""INSERT INTO docx_template (id, file_name, content, size, sha256, updated_by)
                    VALUES (1, $1, $2, $3, $4, $5)
                    ON CONFLICT (id) DO UPDATE SET file_name = $1, content = $2, size = $3,
                        sha256 = $4, updated_by = $5, updated_at = NOW()
                    RETURNING {_STATUS}""",
                file_name, content, len(content), sha256, updated_by,
            )
        return dict(row)

    async def delete(self) -> bool:
        """Go back to the built-in layout; False if there was no template."""
        async with get_db() as conn:
            return await conn.execute("DELETE FROM docx_template WHERE id = 1") == "DELETE 1"
