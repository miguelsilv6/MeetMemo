"""Unit tests for the torch-free hardware profile logic."""
import hardware as h


def test_profile_for_vram_thresholds():
    assert h.profile_for_vram(None) == "cpu"
    assert h.profile_for_vram(0) == "cpu"
    assert h.profile_for_vram(4) == "low"
    assert h.profile_for_vram(6) == "low"
    assert h.profile_for_vram(7.9) == "low"
    assert h.profile_for_vram(8) == "balanced"
    assert h.profile_for_vram(11.9) == "balanced"
    assert h.profile_for_vram(12) == "high"
    assert h.profile_for_vram(19.9) == "high"
    assert h.profile_for_vram(20) == "ultra"
    assert h.profile_for_vram(24) == "ultra"


def test_resolve_profile_auto_uses_vram():
    assert h.resolve_profile("auto", None) == "cpu"
    assert h.resolve_profile("auto", 8) == "balanced"
    assert h.resolve_profile("auto", 16) == "high"
    assert h.resolve_profile("auto", 24) == "ultra"
    assert h.resolve_profile(None, 12) == "high"


def test_resolve_profile_explicit_wins_over_vram():
    assert h.resolve_profile("balanced", 24) == "balanced"
    assert h.resolve_profile("cpu", 24) == "cpu"
    assert h.resolve_profile("custom", 24) == "custom"


def test_resolve_profile_is_case_insensitive_and_robust():
    assert h.resolve_profile("HIGH", 4) == "high"
    assert h.resolve_profile("  low  ", None) == "low"
    # Unknown values fall back to VRAM-based selection rather than crashing.
    assert h.resolve_profile("nonsense", 8) == "balanced"


def test_profile_contents():
    assert h.PROFILES["high"].pyannote_model_name == h.PYANNOTE_COMMUNITY_1
    assert h.PROFILES["balanced"].pyannote_model_name == h.PYANNOTE_3_1
    assert h.PROFILES["cpu"].device == "cpu"
    assert h.PROFILES["low"].device == "cuda:0"
    assert set(h.PROFILE_MANAGED_FIELDS) == {
        "whisper_model_name",
        "compute_type",
        "pyannote_model_name",
        "device",
        "nllb_model",
    }
    # Larger NLLB-200 models only where the VRAM leaves room for them.
    assert h.PROFILES["balanced"].nllb_model == h.NLLB_600M
    assert h.PROFILES["high"].nllb_model == h.NLLB_1_3B
    assert h.PROFILES["ultra"].nllb_model == h.NLLB_3_3B
    assert h.PROFILES["ultra"].pyannote_model_name == h.PYANNOTE_COMMUNITY_1


def test_profiles_prioritize_accurate_whisper_models():
    # base/small are too inaccurate on non-English phone audio; every profile
    # that can hold large-v3 uses it, and the 4 GB profile gets turbo.
    assert h.PROFILES["cpu"].whisper_model_name == "large-v3"
    assert h.PROFILES["low"].whisper_model_name == "turbo"
    assert h.PROFILES["balanced"].whisper_model_name == "large-v3"
    assert h.PROFILES["high"].whisper_model_name == "large-v3"
    assert h.PROFILES["ultra"].whisper_model_name == "large-v3"


def test_detection_helpers_never_raise():
    # The helpers must never raise, regardless of environment. Their return
    # type must agree with CUDA availability: None when torch/CUDA is absent,
    # a positive VRAM figure and a device name when a CUDA GPU is present.
    try:
        import torch

        cuda_available = torch.cuda.is_available()
    except Exception:
        cuda_available = False

    vram = h.detect_vram_gb()
    name = h.detect_gpu_name()

    if cuda_available:
        assert isinstance(vram, float) and vram > 0
        assert isinstance(name, str) and name
    else:
        assert vram is None
        assert name is None
