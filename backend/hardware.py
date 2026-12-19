"""
Hardware profile resolution for MeetMemo.

Maps a named hardware profile (or ``auto`` with GPU-VRAM detection) to sensible
defaults for the ML pipeline: Whisper model size, compute precision, diarization
model, and device.

This module is intentionally free of heavy imports (``torch``) at load time so
the profile-selection logic can be unit-tested in isolation. VRAM/GPU detection
imports ``torch`` lazily inside the detection helpers.
"""
from __future__ import annotations

from dataclasses import dataclass

# Diarization model identifiers
PYANNOTE_3_1 = "pyannote/speaker-diarization-3.1"
PYANNOTE_COMMUNITY_1 = "pyannote/speaker-diarization-community-1"

# Offline translation (NLLB-200) models, by size: the larger ones translate
# markedly better but need more (V)RAM, and about 4 bytes per parameter of RAM
# once, while converting for CTranslate2.
NLLB_600M = "facebook/nllb-200-distilled-600M"
NLLB_1_3B = "facebook/nllb-200-distilled-1.3B"
NLLB_3_3B = "facebook/nllb-200-3.3B"

# Profiles a deployer can request. "auto" resolves from detected VRAM; "custom"
# applies no bundled defaults (every field falls back to explicit env / base).
VALID_PROFILES = ("auto", "cpu", "low", "balanced", "high", "ultra", "custom")


@dataclass(frozen=True)
class ProfileDefaults:
    """The pipeline settings a hardware profile implies."""

    whisper_model_name: str
    compute_type: str
    pyannote_model_name: str
    device: str
    nllb_model: str = NLLB_600M


# Profile -> pipeline defaults, tuned to fit within the VRAM budget noted while
# maximizing transcription accuracy over speed: the smaller Whisper models
# (base/small, and turbo's 4-layer decoder) are markedly less accurate and more
# hallucination-prone on non-English, narrowband phone audio. On CPU this makes
# large-v3 slow (roughly real time or slower); set WHISPER_MODEL_NAME=turbo to
# trade accuracy back for speed. "custom" is deliberately absent: it leaves
# every field to explicit env vars / base defaults.
PROFILES: dict[str, ProfileDefaults] = {
    "cpu": ProfileDefaults(
        whisper_model_name="large-v3",
        compute_type="int8",
        pyannote_model_name=PYANNOTE_3_1,
        device="cpu",
    ),
    "low": ProfileDefaults(  # ~4 GB VRAM
        whisper_model_name="turbo",
        compute_type="int8_float16",
        pyannote_model_name=PYANNOTE_3_1,
        device="cuda:0",
    ),
    "balanced": ProfileDefaults(  # ~8 GB VRAM
        whisper_model_name="large-v3",
        compute_type="float16",
        pyannote_model_name=PYANNOTE_3_1,
        device="cuda:0",
    ),
    "high": ProfileDefaults(  # 12 GB+ VRAM
        whisper_model_name="large-v3",
        compute_type="float16",
        pyannote_model_name=PYANNOTE_COMMUNITY_1,
        device="cuda:0",
        nllb_model=NLLB_1_3B,
    ),
    # 20 GB+ VRAM (e.g. RTX 3090/4090, RX 7900 XTX): room for every model at
    # once (large-v3, community-1, the European Portuguese Whisper and the
    # largest NLLB-200) without unloading one for another.
    "ultra": ProfileDefaults(
        whisper_model_name="large-v3",
        compute_type="float16",
        pyannote_model_name=PYANNOTE_COMMUNITY_1,
        device="cuda:0",
        nllb_model=NLLB_3_3B,
    ),
}

# Fields a profile manages. Used for precedence: an explicitly-set env var always
# wins over the profile's value for that field.
PROFILE_MANAGED_FIELDS = (
    "whisper_model_name",
    "compute_type",
    "pyannote_model_name",
    "device",
    "nllb_model",
)


def profile_for_vram(vram_gb: float | None) -> str:
    """
    Choose a concrete profile from available GPU VRAM.

    Args:
        vram_gb: Total VRAM of the selected GPU in GiB, or None when no CUDA GPU
            is available.

    Returns:
        One of ``"cpu"``, ``"low"``, ``"balanced"``, ``"high"``, ``"ultra"``.
    """
    if not vram_gb or vram_gb <= 0:
        return "cpu"
    # Thresholds match the documented per-profile targets (low ~4 GB, balanced
    # ~8 GB, high 12 GB+, ultra 20 GB+). The boundaries are deliberately conservative so `auto`
    # errs toward a profile that fits rather than one that risks OOM.
    if vram_gb < 8:
        return "low"
    if vram_gb < 12:
        return "balanced"
    if vram_gb < 20:
        return "high"
    return "ultra"


def resolve_profile(profile: str | None, vram_gb: float | None) -> str:
    """
    Resolve a requested profile name to a concrete one.

    ``"auto"`` (and any unrecognized value) is resolved from VRAM; every other
    valid value is returned normalized.

    Args:
        profile: Requested profile name (case-insensitive), or None.
        vram_gb: Detected VRAM in GiB, or None.

    Returns:
        A concrete profile name from :data:`VALID_PROFILES` (never ``"auto"``).
    """
    normalized = (profile or "auto").strip().lower()
    if normalized == "auto":
        return profile_for_vram(vram_gb)
    if normalized in PROFILES or normalized == "custom":
        return normalized
    # Unknown value: behave like auto rather than crashing.
    return profile_for_vram(vram_gb)


def detect_vram_gb() -> float | None:
    """
    Detect total VRAM (GiB) of the default CUDA device.

    ``torch`` is imported lazily so this module stays importable without it.

    Returns:
        Total VRAM in GiB, or None if CUDA is unavailable or detection fails.
    """
    try:
        import torch

        if not torch.cuda.is_available():
            return None
        props = torch.cuda.get_device_properties(0)
        return props.total_memory / (1024**3)
    except Exception:
        return None


def detect_gpu_name() -> str | None:
    """Return the default CUDA device name, or None if unavailable."""
    try:
        import torch

        if not torch.cuda.is_available():
            return None
        return torch.cuda.get_device_name(0)
    except Exception:
        return None


def gpu_backend() -> str | None:
    """Return ``"rocm"`` (AMD) or ``"cuda"`` (NVIDIA) for the GPU torch sees, or None."""
    try:
        import torch

        if not torch.cuda.is_available():
            return None
        # ROCm builds of torch expose AMD GPUs through the torch.cuda API.
        return "rocm" if getattr(torch.version, "hip", None) else "cuda"
    except Exception:
        return None
