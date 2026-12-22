"""The machine's usage as the kernel and nvidia-smi report it."""
import subprocess
from types import SimpleNamespace

from utils import machine_usage as usage


def test_cpu_percent_between_two_readings():
    assert usage.cpu_percent((100, 200), (150, 300)) == 50
    assert usage.cpu_percent((100, 200), (100, 200)) is None  # no time passed
    assert usage.cpu_percent(None, (1, 2)) is None


def test_memory_in_use_excludes_what_is_available(tmp_path):
    meminfo = tmp_path / "meminfo"
    meminfo.write_text("MemTotal: 1000 kB\nMemFree: 100 kB\nMemAvailable: 400 kB\n")
    assert usage.memory_usage(str(meminfo)) == {"used": 600 * 1024, "total": 1000 * 1024}
    assert usage.memory_usage(str(tmp_path / "missing")) is None


def test_amd_card_is_the_dedicated_one(tmp_path):
    for card, total, used, busy in (("card0", 536870912, 1, 3), ("card1", 25753026560, 9, 98)):
        device = tmp_path / card / "device"
        device.mkdir(parents=True)
        (device / "mem_info_vram_total").write_text(f"{total}\n")
        (device / "mem_info_vram_used").write_text(f"{used}\n")
        (device / "gpu_busy_percent").write_text(f"{busy}\n")
    assert usage.amd_gpu_usage(str(tmp_path)) == {
        "percent": 98, "memory_used": 9, "memory_total": 25753026560}
    (tmp_path / "card1" / "device" / "gpu_busy_percent").unlink()
    assert usage.amd_gpu_usage(str(tmp_path))["percent"] is None
    assert usage.amd_gpu_usage(str(tmp_path / "none")) is None


def test_nvidia_card(monkeypatch):
    monkeypatch.setattr(subprocess, "run", lambda *a, **k: SimpleNamespace(stdout="42, 100, 200\n"))
    assert usage.nvidia_gpu_usage() == {
        "percent": 42, "memory_used": 100 * 1024**2, "memory_total": 200 * 1024**2}

    def missing(*_args, **_kwargs):
        raise FileNotFoundError("nvidia-smi")
    monkeypatch.setattr(subprocess, "run", missing)
    assert usage.nvidia_gpu_usage() is None
