"""
How busy the machine is right now: processor, memory, graphics card and disk.

Read from the kernel (``/proc``, and ``/sys`` for AMD cards) or ``nvidia-smi``,
so it covers every program on the machine, the language model server included,
not only this one. Whatever cannot be read is None.
"""
import glob
import os
import shutil
import subprocess
import time
from typing import Optional

from hardware import gpu_backend

# Time between the two readings the processor's usage is measured over.
CPU_SAMPLE_SECONDS = 0.25


def _cpu_times(path: str = "/proc/stat") -> Optional[tuple[int, int]]:
    """The processor's (idle, total) time so far, or None if unreadable."""
    try:
        with open(path, encoding="utf-8") as f:
            # user nice system idle iowait irq softirq steal (guest time is in user already)
            times = [int(value) for value in f.readline().split()[1:9]]
        return times[3] + times[4], sum(times)
    except (OSError, ValueError, IndexError):
        return None


def cpu_percent(before: Optional[tuple[int, int]], after: Optional[tuple[int, int]]) -> Optional[int]:
    """Share of the time between two readings the processor was busy, 0-100."""
    if before is None or after is None or after[1] <= before[1]:
        return None
    busy = 1 - (after[0] - before[0]) / (after[1] - before[1])
    return round(100 * min(max(busy, 0), 1))


def memory_usage(path: str = "/proc/meminfo") -> Optional[dict]:
    """Bytes of memory in use (what programs could not get now) and in total."""
    try:
        with open(path, encoding="utf-8") as f:
            sizes = {name: int(rest.split()[0]) * 1024
                     for name, _, rest in (line.partition(":") for line in f)}
        return {"used": sizes["MemTotal"] - sizes["MemAvailable"], "total": sizes["MemTotal"]}
    except (OSError, ValueError, IndexError, KeyError):
        return None


def _read_int(path: str) -> Optional[int]:
    try:
        with open(path, encoding="utf-8") as f:
            return int(f.read())
    except (OSError, ValueError):
        return None


def amd_gpu_usage(root: str = "/sys/class/drm") -> Optional[dict]:
    """
    The AMD card's usage, from its driver.

    shortcut: the card with the most memory (not the one integrated in the
    processor) is taken as the one in use, match by PCI address if a machine
    has several to choose from.
    """
    cards = [
        (total, os.path.dirname(path))
        for path in glob.glob(f"{root}/card*/device/mem_info_vram_total")
        if (total := _read_int(path))
    ]
    if not cards:
        return None
    total, card = max(cards)
    return {
        "percent": _read_int(f"{card}/gpu_busy_percent"),
        "memory_used": _read_int(f"{card}/mem_info_vram_used"),
        "memory_total": total,
    }


def nvidia_gpu_usage() -> Optional[dict]:
    """The first NVIDIA card's usage, from nvidia-smi."""
    try:
        output = subprocess.run(
            ["nvidia-smi", "-i", "0", "--format=csv,noheader,nounits",
             "--query-gpu=utilization.gpu,memory.used,memory.total"],
            capture_output=True, text=True, timeout=5, check=True,
        ).stdout
        percent, used, total = (int(value) for value in output.split(","))
    except (OSError, ValueError, subprocess.SubprocessError):
        return None
    return {"percent": percent, "memory_used": used * 1024**2, "memory_total": total * 1024**2}


def machine_usage(data_dir: str) -> dict:
    """The machine's usage now, and the disk holding ``data_dir``. Blocks for a moment."""
    before = _cpu_times()
    time.sleep(CPU_SAMPLE_SECONDS)
    after = _cpu_times()
    backend = gpu_backend()
    try:
        disk = shutil.disk_usage(data_dir)
    except OSError:
        disk = None
    return {
        "cpu_percent": cpu_percent(before, after),
        "memory": memory_usage(),
        "gpu": {"rocm": amd_gpu_usage, "cuda": nvidia_gpu_usage}.get(backend, lambda: None)(),
        "disk": {"used": disk.total - disk.free, "total": disk.total} if disk else None,
    }
