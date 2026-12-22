"""One audio at a time on the GPU, in order of arrival, even after a failure."""
import asyncio
from types import SimpleNamespace

import pytest
from services import llm_tasks
from services.gpu_turn import gpu_turn, waiting_position


def test_audios_take_turns_in_order():
    order, running = [], 0

    async def job(name, fails=False):
        nonlocal running
        async with gpu_turn(name):
            running += 1
            assert running == 1
            order.append(name)
            await asyncio.sleep(0)
            running -= 1
            if fails:
                raise RuntimeError("out of memory")

    async def scenario():
        jobs = [asyncio.create_task(job(n, fails=n == "a")) for n in "abcd"]
        await asyncio.sleep(0)
        assert [waiting_position(n) for n in "abcd"] == [None, 1, 2, 3]
        jobs[1].cancel()  # one that gives up while waiting leaves the line
        await asyncio.gather(*jobs[2:])
        with pytest.raises(RuntimeError):
            await jobs[0]
        assert [waiting_position(n) for n in "abcd"] == [None] * 4

    asyncio.run(scenario())
    assert order == ["a", "c", "d"]


def test_a_local_llm_task_takes_turns_with_the_audios(monkeypatch):
    async def scenario(device="cuda:0", **changes):
        runtime = SimpleNamespace(
            **{"llm_mode": "local", "translation_engine": "llm", "llm_timeout": 60, **changes})

        class _Runtime:
            def __init__(self, _settings):
                pass

            async def get(self):
                return runtime

        monkeypatch.setattr(llm_tasks, "RuntimeSettingsService", _Runtime)
        claimed = []

        class _Tasks:
            async def claim_next(self):
                claimed.append(True)

        queue = llm_tasks.LlmTaskQueue(
            _Tasks(), None, turn=lambda: llm_tasks.llm_turn(SimpleNamespace(device=device)))
        async with gpu_turn("audio"):
            task = asyncio.create_task(queue.run_next())
            await asyncio.sleep(0.01)
            waited = not claimed  # not claimed either: it still shows as queued
        assert await task is False and claimed
        return waited

    async def every_case():
        assert await scenario() is True
        assert await scenario(llm_mode="external", translation_engine="nllb") is True
        # Made elsewhere, or on the processor: nothing to wait for.
        assert await scenario(llm_mode="external") is False
        assert await scenario(device="cpu") is False
        assert await scenario(llm_timeout=0) is False

    monkeypatch.setattr("services.gpu_turn._lock", asyncio.Lock())  # one per event loop
    asyncio.run(every_case())
