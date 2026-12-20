"""Tests for the admin-tunable runtime settings model."""
import pytest
from pydantic import ValidationError
from runtime_settings import (
    PORTUGUESE_WHISPER_MODELS,
    RuntimeSettings,
    allowed_whisper_models,
    default_runtime_settings,
    diff_settings,
    merge_stored,
    resolve_language,
)
from utils.hallucination_filter import DEFAULT_HALLUCINATION_PHRASES


def _defaults() -> RuntimeSettings:
    return default_runtime_settings("large-v3", 12)


def test_defaults_come_from_the_environment_and_tuned_constants():
    s = _defaults()
    assert s.whisper_model_name == "large-v3"
    assert s.job_retention_hours == 12
    assert s.vad_onset == 0.35 and s.vad_offset == 0.20
    assert s.hallucination_phrases == list(DEFAULT_HALLUCINATION_PHRASES)
    assert s.default_language is None


def test_rejects_unknown_fields_and_out_of_range_values():
    with pytest.raises(ValidationError):
        RuntimeSettings(whisper_model_name="large-v3", surprise=True)
    with pytest.raises(ValidationError):
        RuntimeSettings(whisper_model_name="large-v3", beam_size=0)
    with pytest.raises(ValidationError):
        RuntimeSettings(whisper_model_name="large-v3", job_retention_hours=0)


def test_vad_offset_must_stay_below_onset():
    with pytest.raises(ValidationError, match="vad_offset"):
        RuntimeSettings(whisper_model_name="large-v3", vad_onset=0.3, vad_offset=0.3)


def test_default_language_must_be_a_whisper_code():
    assert RuntimeSettings(whisper_model_name="x", default_language="pt").default_language == "pt"
    assert RuntimeSettings(whisper_model_name="x", default_language="").default_language is None
    with pytest.raises(ValidationError):
        RuntimeSettings(whisper_model_name="x", default_language="pt-PT")


def test_phrases_are_trimmed_deduplicated_and_blank_ones_dropped():
    s = RuntimeSettings(
        whisper_model_name="x",
        hallucination_phrases=["  Obrigado   por assistir ", "obrigado por assistir", "", "Outra"],
    )
    assert s.hallucination_phrases == ["Obrigado por assistir", "Outra"]


def test_phrase_length_is_limited():
    with pytest.raises(ValidationError):
        RuntimeSettings(whisper_model_name="x", hallucination_phrases=["a" * 201])


def test_filter_rules_mirror_the_settings():
    rules = RuntimeSettings(
        whisper_model_name="x",
        low_confidence_avg_logprob=-0.5,
        hallucination_phrases=["Frase"],
    ).filter_rules()
    assert rules.avg_logprob == -0.5
    assert rules.phrases == ("Frase",)


def test_merge_overlays_saved_values_on_defaults():
    merged = merge_stored(_defaults(), {"beam_size": 3, "default_language": "pt"})
    assert merged.beam_size == 3
    assert merged.default_language == "pt"
    assert merged.whisper_model_name == "large-v3"


def test_merge_ignores_unknown_keys_and_falls_back_on_invalid_ones():
    merged = merge_stored(_defaults(), {"removed_option": 1, "beam_size": 99, "vad_filter": False})
    assert merged.beam_size == 5
    assert merged.vad_filter is False


def test_merge_with_nothing_saved_returns_defaults():
    assert merge_stored(_defaults(), None) == _defaults()


def test_diff_lists_only_changed_fields():
    old = _defaults()
    new = old.model_copy(update={"beam_size": 2, "audio_loudnorm": False})
    assert diff_settings(old, new) == [("beam_size", 5, 2), ("audio_loudnorm", True, False)]
    assert diff_settings(old, old) == []


def test_allowed_models_include_a_custom_env_model():
    assert "large-v3" in allowed_whisper_models("large-v3")
    assert allowed_whisper_models("/models/custom")[-1] == "/models/custom"
    assert "org/some-repo" not in allowed_whisper_models("large-v3")


def test_resolve_language():
    assert resolve_language("auto", "pt") is None
    assert resolve_language(None, "pt") == "pt"
    assert resolve_language("", None) is None
    assert resolve_language("en", "pt") == "en"
    with pytest.raises(ValueError):
        resolve_language("klingon", "pt")


def test_the_portuguese_whisper_model_is_off_by_default_and_only_an_allowed_one_can_be_chosen():
    assert _defaults().portuguese_whisper_model is None
    assert PORTUGUESE_WHISPER_MODELS == ("inesc-id/WhisperLv3-EP-X-CPP",)

    chosen = RuntimeSettings(whisper_model_name="large-v3",
                             portuguese_whisper_model=PORTUGUESE_WHISPER_MODELS[0])
    assert chosen.portuguese_whisper_model == PORTUGUESE_WHISPER_MODELS[0]
    # Blank means off; anything else would be fetched from Hugging Face as a repo id.
    blank = RuntimeSettings(whisper_model_name="large-v3", portuguese_whisper_model="")
    assert blank.portuguese_whisper_model is None
    with pytest.raises(ValidationError, match="Portuguese Whisper model"):
        RuntimeSettings(whisper_model_name="large-v3", portuguese_whisper_model="evil/repo")


def test_a_saved_portuguese_model_that_is_no_longer_allowed_falls_back_to_off():
    merged = merge_stored(_defaults(), {"portuguese_whisper_model": "removed/model", "beam_size": 3})

    assert merged.portuguese_whisper_model is None
    assert merged.beam_size == 3  # the rest of what was saved is kept


# --- LLM server ----------------------------------------------------------------


@pytest.mark.parametrize("typed, url", [
    ("192.168.1.20", "http://192.168.1.20:11434"),
    ("192.168.1.20:8080", "http://192.168.1.20:8080"),
    (" ollama.lan ", "http://ollama.lan:11434"),
    ("http://ollama.lan", "http://ollama.lan"),
    ("https://llm.example.org/base/", "https://llm.example.org/base"),
    ("http://10.0.0.5:11434/v1", "http://10.0.0.5:11434"),
    ("[fe80::1]:11434", "http://[fe80::1]:11434"),
    ("", None),
])
def test_llm_addresses_are_normalized(typed, url):
    from runtime_settings import normalize_llm_url
    assert normalize_llm_url(typed) == url


@pytest.mark.parametrize("typed", [
    "ftp://host", "http://user:pass@host", "host name", "http://host?x=1", "host:99999",
    "-bad-.lan", "http://",
])
def test_invalid_llm_addresses_are_refused(typed):
    from runtime_settings import normalize_llm_url
    with pytest.raises(ValueError):
        normalize_llm_url(typed)


def test_llm_connection_follows_the_mode_and_falls_back_to_the_env():
    from types import SimpleNamespace

    from runtime_settings import RuntimeSettings, default_runtime_settings
    env = SimpleNamespace(llm_local_url="http://host.docker.internal:11434", llm_api_url=None,
                          llm_model_name="qwen3:8b", llm_api_key="secret", llm_timeout=60.0)
    local = RuntimeSettings(whisper_model_name="turbo").llm_connection(env)
    assert (local.llm_api_url, local.llm_model_name, local.llm_api_key) == (
        "http://host.docker.internal:11434", "qwen3:8b", "secret")
    external = RuntimeSettings(whisper_model_name="turbo", llm_mode="external",
                               llm_external_url="10.0.0.5", llm_model_name="llama3.1:8b",
                               llm_timeout=0).llm_connection(env)
    assert (external.llm_api_url, external.llm_model_name, external.llm_timeout) == (
        "http://10.0.0.5:11434", "llama3.1:8b", 0)
    # The env API key never goes to an address typed in the panel...
    assert external.llm_api_key is None
    # ...only to the servers set in the environment.
    env.llm_api_url = "http://litellm:4000"
    same = RuntimeSettings(whisper_model_name="turbo", llm_mode="external",
                           llm_external_url="http://litellm:4000/v1/").llm_connection(env)
    assert same.llm_api_key == "secret"

    # An LLM_API_URL from before the panel makes that server the default; a bad one is ignored.
    old = default_runtime_settings("turbo", 12, env_llm_url="http://litellm:4000",
                                   env_llm_model="qwen")
    assert (old.llm_mode, old.llm_external_url, old.llm_model_name) == (
        "external", "http://litellm:4000", "qwen")
    assert default_runtime_settings("turbo", 12, env_llm_url="CHANGEME!").llm_mode == "local"
