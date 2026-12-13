"""
The Word template against a real PostgreSQL database: kept byte for byte,
replaced, and removed (back to the built-in layout).

Skipped unless MEETMEMO_TEST_DATABASE_URL points at a disposable database (the
database is reset first; see test_tokens_integration).
"""
import asyncio

import pytest

from tests.test_tokens_integration import TEST_DATABASE_URL, _reset_database

pytestmark = pytest.mark.skipif(
    not TEST_DATABASE_URL, reason="MEETMEMO_TEST_DATABASE_URL not set"
)


def test_the_template_is_kept_replaced_and_removed(monkeypatch):
    # pylint: disable=import-outside-toplevel
    _reset_database()
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)
    import database
    from repositories.docx_template_repository import DocxTemplateRepository

    async def scenario():
        await database.init_database()
        await database.ensure_projects_schema()
        await database.ensure_users_schema()
        await database.ensure_tokens_schema("UTC")  # creates docx_template at startup
        repo = DocxTemplateRepository()
        try:
            assert await repo.status() is None and await repo.content() is None
            await repo.save("a.docx", b"PK\x00first", "sha-a", "admin")
            status = await repo.save("b.docx", b"PK\x00second", "sha-b", "ana")
            assert (status["file_name"], status["size"], status["updated_by"]) == ("b.docx", 9, "ana")
            assert await repo.content() == b"PK\x00second"
            assert await repo.delete() is True and await repo.delete() is False
            assert await repo.status() is None
        finally:
            await database.close_database()

    asyncio.run(scenario())
