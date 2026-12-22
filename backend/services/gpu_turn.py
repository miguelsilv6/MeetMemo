"""
Turns on the GPU: one audio is transcribed or diarized at a time, whoever
sent it (the project queue, or the page of a single audio), in the order they
arrived. Two at once can run out of video memory and fail both. Summaries and
translations made on this machine take turns with them (see llm_tasks.llm_turn).
"""
import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

_lock = asyncio.Lock()
_waiting: list[str] = []


@asynccontextmanager
async def gpu_turn(job_uuid: str) -> AsyncIterator[None]:
    """Wait for this audio's turn, and hold it meanwhile."""
    _waiting.append(job_uuid)
    try:
        await _lock.acquire()
    finally:
        _waiting.remove(job_uuid)
    try:
        yield
    finally:
        _lock.release()


def waiting_position(job_uuid: str) -> int | None:
    """The audio's place among those waiting (1: next), or None if it is not waiting."""
    return _waiting.index(job_uuid) + 1 if _lock.locked() and job_uuid in _waiting else None
