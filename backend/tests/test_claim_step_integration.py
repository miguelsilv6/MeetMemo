"""
A processing step starts only once, and only from the state it follows,
against a real PostgreSQL database: a repeated or early request must not
start it (each start runs the model again on the shared workers).

Skipped unless MEETMEMO_TEST_DATABASE_URL points at a disposable database (the
database is reset first; see test_tokens_integration).
"""
import asyncio

import pytest

from tests.test_tokens_integration import TEST_DATABASE_URL, _reset_database

pytestmark = pytest.mark.skipif(
    not TEST_DATABASE_URL, reason="MEETMEMO_TEST_DATABASE_URL not set"
)

JOB = "33333333-3333-3333-3333-333333333333"


def test_a_step_is_claimed_once_and_only_when_due(monkeypatch):
    # pylint: disable=import-outside-toplevel
    _reset_database()
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)
    import database

    async def scenario():
        await database.init_database()
        try:
            await database.ensure_projects_schema()
            await database.ensure_users_schema()
            await database.ensure_tokens_schema("UTC")
            await database.add_job(JOB, "call.wav", 202)

            # Alignment is not due before diarization; transcription is.
            assert await database.claim_step(JOB, "diarized", "aligning") is False
            # Requests at once: exactly one starts the step; later ones never do.
            results = await asyncio.gather(
                *(database.claim_step(JOB, "uploaded", "transcribing") for _ in range(5))
            )
            assert sorted(results) == [False] * 4 + [True]
            assert await database.claim_step(JOB, "uploaded", "transcribing") is False
            assert (await database.get_job(JOB))["workflow_state"] == "transcribing"
        finally:
            await database.close_database()

    asyncio.run(scenario())
