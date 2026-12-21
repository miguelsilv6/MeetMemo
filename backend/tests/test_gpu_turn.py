"""One audio at a time on the GPU, in order of arrival, even after a failure."""
import asyncio

import pytest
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
