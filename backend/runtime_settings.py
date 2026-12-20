"""
Runtime-tunable transcription settings, editable from the admin panel.

Defaults come from the environment/hardware profile (``config.Settings``) and
the code's own tuned constants; values saved from the panel override them and
take effect for new jobs without a restart. Settings that need a restart
(device, compute precision, diarization model) and secrets (the LLM API key)
deliberately stay in the environment only.
"""
import ipaddress
import logging
import re
from dataclasses import dataclass
from typing import Any, Literal, Optional
from urllib.parse import urlsplit, urlunsplit

from llm_prompts import (
    DEFAULT_SUMMARY_REQUEST,
    DEFAULT_SUMMARY_SYSTEM_PROMPT,
    DEFAULT_TRANSLATION_INSTRUCTIONS,
    EUROPEAN_PORTUGUESE_REMINDER,
    EUROPEAN_PORTUGUESE_RULE,
    LlmPrompts,
)
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    ValidationError,
    ValidationInfo,
    field_validator,
    model_validator,
)
from utils.hallucination_filter import DEFAULT_HALLUCINATION_PHRASES, FilterRules

logger = logging.getLogger(__name__)

# Whisper model names the panel may select. An allowlist matters: faster-whisper
# treats any other string as a Hugging Face repo id or local path to load.
WHISPER_MODELS = ("tiny", "base", "small", "medium", "large-v2", "large-v3", "turbo")

# Whisper models fine-tuned for one language, which the panel may select to be
# used instead of the general model when the audio is in that language (the
# same allowlist reason: faster-whisper loads any other string as a repo id).
# European Portuguese: capitalised, punctuated, post-Acordo output (INESC-ID).
PORTUGUESE_WHISPER_MODELS = ("inesc-id/WhisperLv3-EP-X-CPP",)

# NVIDIA's Nemotron 3 Diarization: not a pyannote pipeline, it runs through
# Transformers (see services/nemotron_diarizer.py). Up to 8 speakers.
NEMOTRON_DIARIZATION = "nvidia/Nemotron-3-Diarization"

# Diarization models the panel may select (the same allowlist reason: any
# other string would be fetched from Hugging Face as a repo id). The pyannote
# ones are gated: their conditions must be accepted with the HF_TOKEN account.
DIARIZATION_MODELS = (
    "pyannote/speaker-diarization-3.1",
    "pyannote/speaker-diarization-community-1",
    NEMOTRON_DIARIZATION,
)

# Language codes accepted by faster-whisper 1.1.0 (faster_whisper.tokenizer).
WHISPER_LANGUAGE_CODES = frozenset({
    "af", "am", "ar", "as", "az", "ba", "be", "bg", "bn", "bo", "br", "bs", "ca", "cs",
    "cy", "da", "de", "el", "en", "es", "et", "eu", "fa", "fi", "fo", "fr", "gl", "gu",
    "ha", "haw", "he", "hi", "hr", "ht", "hu", "hy", "id", "is", "it", "ja", "jw", "ka",
    "kk", "km", "kn", "ko", "la", "lb", "ln", "lo", "lt", "lv", "mg", "mi", "mk", "ml",
    "mn", "mr", "ms", "mt", "my", "ne", "nl", "nn", "no", "oc", "pa", "pl", "ps", "pt",
    "ro", "ru", "sa", "sd", "si", "sk", "sl", "sn", "so", "sq", "sr", "su", "sv", "sw",
    "ta", "te", "tg", "th", "tk", "tl", "tr", "tt", "uk", "ur", "uz", "vi", "yi", "yo",
    "yue", "zh",
})

MAX_PHRASES = 200
MAX_PHRASE_LENGTH = 200

# Editable LLM prompts and their length limits. A blank prompt means "use the
# default"; saved prompts equal to the default are not stored, so unedited
# prompts follow improvements to the defaults.
PROMPT_MAX_LENGTHS = {
    "llm_summary_system_prompt": 8000,
    "llm_summary_request": 4000,
    "llm_language_rule": 4000,
    "llm_language_reminder": 1000,
    "llm_translation_instructions": 4000,
}
PROMPT_FIELDS = tuple(PROMPT_MAX_LENGTHS)

# Largest upload the panel may allow, in MB. nginx rejects bodies above 500 MB
# (client_max_body_size), and an upload is held in memory while it is checked.
MAX_UPLOAD_MB_LIMIT = 500

# Most tokens a daily quota can give (the same bound as one admin grant).
MAX_DAILY_TOKENS = 10000

# Ollama's port, assumed when an address is typed without one (e.g. "192.168.1.20").
OLLAMA_DEFAULT_PORT = 11434
MAX_LLM_TIMEOUT_SECONDS = 3600
_HOSTNAME = re.compile(r"^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?"
                       r"(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$")


def normalize_llm_url(value: Optional[str]) -> Optional[str]:
    """
    The LLM server's base URL from what was typed: an IP or host name, with or
    without a port and scheme ("192.168.1.20" -> "http://192.168.1.20:11434").

    Raises:
        ValueError: If it is not an http(s) address of a host, or carries
            credentials, a query or a fragment.
    """
    if value is None or not value.strip():
        return None
    value = value.strip()
    typed_scheme = "://" in value
    parts = urlsplit(value if typed_scheme else f"http://{value}")
    if parts.scheme not in ("http", "https"):
        raise ValueError("the address must start with http:// or https://")
    if parts.username or parts.password or parts.query or parts.fragment:
        raise ValueError("the address must not have credentials, a query or a fragment")
    host = parts.hostname or ""
    try:
        port = parts.port
    except ValueError as e:
        raise ValueError("invalid port") from e
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        ip = None
        if not _HOSTNAME.match(host):
            raise ValueError("invalid IP address or host name") from None
    if port is None and not typed_scheme:
        port = OLLAMA_DEFAULT_PORT
    netloc = f"[{host}]" if ip is not None and ip.version == 6 else host
    if port is not None:
        netloc = f"{netloc}:{port}"
    # The API paths (/v1/..., /api/...) are added by the code.
    path = re.sub(r"/v1/?$", "", parts.path.rstrip("/"))
    return urlunsplit((parts.scheme, netloc, path, "", ""))


@dataclass(frozen=True)
class LlmConnection:
    """Where summaries and translations are sent (named like the env settings)."""

    llm_api_url: str
    llm_model_name: str
    llm_api_key: Optional[str]
    llm_timeout: float

MIB = 1024 * 1024


class RuntimeSettings(BaseModel):
    """Every option the admin panel can change, with its allowed range."""

    model_config = ConfigDict(extra="forbid")

    # Model and decoding
    whisper_model_name: str = Field(min_length=1, max_length=200)
    # Used instead of the model above for audio in Portuguese (detected, or
    # given); None: the model above transcribes every language.
    portuguese_whisper_model: Optional[str] = Field(default=None, max_length=200)
    # Speaker diarization (pyannote) pipeline; loaded on the next audio.
    diarization_model: str = Field(default=DIARIZATION_MODELS[0], min_length=1, max_length=200)
    beam_size: int = Field(default=5, ge=1, le=10)
    temperature_fallback: bool = True

    # Anti-hallucination
    vad_filter: bool = True
    vad_onset: float = Field(default=0.35, ge=0.05, le=0.95)
    vad_offset: float = Field(default=0.20, ge=0.01, le=0.95)
    vad_min_silence_ms: int = Field(default=1000, ge=100, le=10000)
    vad_speech_pad_ms: int = Field(default=400, ge=0, le=2000)
    hallucination_silence_threshold: Optional[float] = Field(default=2.0, ge=0.5, le=30.0)
    low_confidence_avg_logprob: float = Field(default=-1.0, ge=-5.0, le=0.0)
    low_confidence_no_speech_prob: float = Field(default=0.6, ge=0.0, le=1.0)
    low_confidence_compression_ratio: float = Field(default=2.4, ge=1.0, le=10.0)
    hallucination_phrases: list[str] = Field(
        default_factory=lambda: list(DEFAULT_HALLUCINATION_PHRASES)
    )

    # Audio preprocessing
    audio_highpass: bool = True
    audio_loudnorm: bool = True
    # Stereo recordings with one speaker per channel: transcribe each channel
    # on its own ("auto") or mix them into mono first ("mix", as before).
    stereo_mode: Literal["auto", "mix"] = "auto"

    # Language and retention
    default_language: Optional[str] = None
    # Windows of 30 s of speech, spread over the recording, the language is
    # detected from (faster-whisper alone looks at the first one only).
    language_detection_windows: int = Field(default=4, ge=1, le=8)
    job_retention_hours: int = Field(default=12, ge=1, le=8760)
    # Applied when a project is created; its expiry date never changes after.
    project_retention_days: int = Field(default=7, ge=1, le=365)

    # Uploads (single audios, recordings and project audios)
    max_upload_mb: int = Field(default=100, ge=1, le=MAX_UPLOAD_MB_LIMIT)

    # Translation engine: the language model (European Portuguese, needs the
    # LLM server) or NLLB-200 (offline; generic Portuguese; non-commercial).
    translation_engine: Literal["llm", "nllb"] = "llm"

    # Tokens: each day's quota for users without their own (0 = no daily quota).
    default_daily_tokens: int = Field(default=0, ge=0, le=MAX_DAILY_TOKENS)

    # LLM server for summaries and translations: Ollama on this machine
    # (LLM_LOCAL_URL) or a server at another address; the model is picked from
    # those it has. None: the environment's LLM_MODEL_NAME.
    llm_mode: Literal["local", "external"] = "local"
    llm_external_url: Optional[str] = Field(default=None, max_length=500)
    llm_model_name: Optional[str] = Field(default=None, max_length=200)
    # Seconds per LLM request; 0 = no limit.
    llm_timeout: float = Field(default=60.0, ge=0, le=MAX_LLM_TIMEOUT_SECONDS)

    # LLM prompts (summaries and translations)
    llm_summary_system_prompt: str = Field(
        default=DEFAULT_SUMMARY_SYSTEM_PROMPT,
        max_length=PROMPT_MAX_LENGTHS["llm_summary_system_prompt"],
    )
    llm_summary_request: str = Field(
        default=DEFAULT_SUMMARY_REQUEST, max_length=PROMPT_MAX_LENGTHS["llm_summary_request"]
    )
    llm_language_rule: str = Field(
        default=EUROPEAN_PORTUGUESE_RULE, max_length=PROMPT_MAX_LENGTHS["llm_language_rule"]
    )
    llm_language_reminder: str = Field(
        default=EUROPEAN_PORTUGUESE_REMINDER,
        max_length=PROMPT_MAX_LENGTHS["llm_language_reminder"],
    )
    llm_translation_instructions: str = Field(
        default=DEFAULT_TRANSLATION_INSTRUCTIONS,
        max_length=PROMPT_MAX_LENGTHS["llm_translation_instructions"],
    )

    @field_validator(*PROMPT_FIELDS, mode="before")
    @classmethod
    def _clean_prompt(cls, prompt: Optional[str], info: ValidationInfo) -> str:
        if prompt is None:
            prompt = ""
        if not isinstance(prompt, str):
            raise ValueError("prompt must be text")
        prompt = prompt.replace("\r\n", "\n").replace("\r", "\n").strip()
        return prompt or cls.model_fields[info.field_name].default

    @field_validator("hallucination_phrases")
    @classmethod
    def _clean_phrases(cls, phrases: list[str]) -> list[str]:
        cleaned: list[str] = []
        seen: set[str] = set()
        for phrase in phrases:
            phrase = " ".join(phrase.split())
            if not phrase:
                continue
            if len(phrase) > MAX_PHRASE_LENGTH:
                raise ValueError(f"phrases must be at most {MAX_PHRASE_LENGTH} characters")
            if phrase.lower() not in seen:
                seen.add(phrase.lower())
                cleaned.append(phrase)
        if len(cleaned) > MAX_PHRASES:
            raise ValueError(f"at most {MAX_PHRASES} phrases are allowed")
        return cleaned

    @field_validator("llm_external_url", mode="before")
    @classmethod
    def _check_llm_url(cls, url: Optional[str]) -> Optional[str]:
        if url is not None and not isinstance(url, str):
            raise ValueError("the address must be text")
        return normalize_llm_url(url)

    @field_validator("llm_model_name", mode="before")
    @classmethod
    def _check_llm_model(cls, model: Optional[str]) -> Optional[str]:
        if model is None:
            return None
        if not isinstance(model, str):
            raise ValueError("the model must be text")
        model = model.strip()
        if any(ch.isspace() or ord(ch) < 32 for ch in model):
            raise ValueError("the model name must not contain spaces")
        return model or None

    @field_validator("default_language")
    @classmethod
    def _check_language(cls, language: Optional[str]) -> Optional[str]:
        if language in (None, ""):
            return None
        if language not in WHISPER_LANGUAGE_CODES:
            raise ValueError("unsupported language code")
        return language

    @field_validator("portuguese_whisper_model")
    @classmethod
    def _check_portuguese_model(cls, model: Optional[str]) -> Optional[str]:
        if model in (None, ""):
            return None
        if model not in PORTUGUESE_WHISPER_MODELS:
            raise ValueError("unsupported Portuguese Whisper model")
        return model

    @model_validator(mode="after")
    def _check_vad_hysteresis(self) -> "RuntimeSettings":
        if self.vad_offset >= self.vad_onset:
            raise ValueError("vad_offset must be lower than vad_onset")
        return self

    @model_validator(mode="after")
    def _check_llm_server(self) -> "RuntimeSettings":
        if self.llm_mode == "external" and not self.llm_external_url:
            raise ValueError("llm_external_url is required for an external LLM server")
        return self

    def llm_connection(self, settings: Any) -> LlmConnection:
        """The LLM server and model these settings choose (the API key stays in the env)."""
        url = (
            self.llm_external_url
            if self.llm_mode == "external"
            else getattr(settings, "llm_local_url", None) or getattr(settings, "llm_api_url", "")
        )
        key = getattr(settings, "llm_api_key", None)
        # The key is for the servers set in the environment, never for another
        # address typed in the panel (it would be handed to that host).
        key_urls = set()
        for env_url in (getattr(settings, "llm_api_url", None), getattr(settings, "llm_local_url", None)):
            try:
                key_urls.add(normalize_llm_url(env_url))
            except ValueError:
                pass
        return LlmConnection(
            llm_api_url=url or "",
            llm_model_name=self.llm_model_name or getattr(settings, "llm_model_name", None) or "",
            llm_api_key=key if key and url and normalize_llm_url(url) in key_urls - {None} else None,
            llm_timeout=self.llm_timeout,
        )

    def filter_rules(self) -> FilterRules:
        """The hallucination-filter rules these settings describe."""
        return FilterRules(
            avg_logprob=self.low_confidence_avg_logprob,
            no_speech_prob=self.low_confidence_no_speech_prob,
            compression_ratio=self.low_confidence_compression_ratio,
            phrases=tuple(self.hallucination_phrases),
        )

    def llm_prompts(self) -> LlmPrompts:
        """The LLM prompts these settings describe."""
        return LlmPrompts(
            summary_system_prompt=self.llm_summary_system_prompt,
            summary_request=self.llm_summary_request,
            language_rule=self.llm_language_rule,
            language_reminder=self.llm_language_reminder,
            translation_instructions=self.llm_translation_instructions,
        )


AUTO_DETECT = "auto"


def resolve_language(requested: Optional[str], default_language: Optional[str]) -> Optional[str]:
    """
    The language to transcribe in, or None to auto-detect.

    ``"auto"`` is an explicit request to auto-detect; only a missing value falls
    back to the admin-configured default language.

    Raises:
        ValueError: If the requested language is not supported by Whisper.
    """
    if requested == AUTO_DETECT:
        return None
    if not requested:
        return default_language
    if requested not in WHISPER_LANGUAGE_CODES:
        raise ValueError(f"Unsupported language: {requested}")
    return requested


def allowed_whisper_models(env_model_name: str) -> list[str]:
    """Selectable models: the built-in allowlist plus whatever the env configures."""
    models = list(WHISPER_MODELS)
    if env_model_name and env_model_name not in models:
        models.append(env_model_name)
    return models


def allowed_diarization_models(env_model_name: Optional[str]) -> list[str]:
    """Selectable diarization pipelines: the allowlist plus whatever the env configures."""
    models = list(DIARIZATION_MODELS)
    if env_model_name and env_model_name not in models:
        models.append(env_model_name)
    return models


def default_runtime_settings(
    env_model_name: str,
    env_retention_hours: int,
    env_max_file_size: int = 100 * MIB,
    env_diarization_model: Optional[str] = None,
    env_llm_url: Optional[str] = None,
    env_llm_model: Optional[str] = None,
    env_llm_timeout: float = 60.0,
) -> RuntimeSettings:
    """Defaults before anything is saved from the panel.

    An LLM_API_URL set in the environment (from before the panel managed it)
    makes the external server the default; an invalid one is ignored.
    """
    try:
        external = normalize_llm_url(env_llm_url)
    except ValueError:
        logger.error("Ignoring invalid LLM_API_URL %r", env_llm_url)
        external = None
    return RuntimeSettings(
        whisper_model_name=env_model_name,
        diarization_model=env_diarization_model or DIARIZATION_MODELS[0],
        job_retention_hours=env_retention_hours,
        max_upload_mb=min(MAX_UPLOAD_MB_LIMIT, max(1, env_max_file_size // MIB)),
        llm_mode="external" if external else "local",
        llm_external_url=external,
        llm_model_name=env_llm_model or None,
        llm_timeout=min(MAX_LLM_TIMEOUT_SECONDS, max(0.0, env_llm_timeout)),
    )


def merge_stored(defaults: RuntimeSettings, stored: Optional[dict[str, Any]]) -> RuntimeSettings:
    """
    Overlay saved values on the defaults, tolerating stale or invalid data.

    Unknown keys (from an older or newer version) are ignored, and any field
    that no longer validates falls back to its default instead of breaking
    every transcription.
    """
    if not stored:
        return defaults
    known = {k: v for k, v in stored.items() if k in RuntimeSettings.model_fields}
    candidate = {**defaults.model_dump(), **known}
    try:
        return RuntimeSettings(**candidate)
    except ValidationError as e:
        bad_fields = {err["loc"][0] for err in e.errors() if err.get("loc")}
        logger.error("Ignoring invalid saved runtime settings %s: %s", sorted(bad_fields), e)
        for field in bad_fields:
            candidate[field] = getattr(defaults, field, None)
        try:
            return RuntimeSettings(**candidate)
        except ValidationError:
            logger.error("Saved runtime settings unusable; using defaults")
            return defaults


def storable_settings(settings: RuntimeSettings, defaults: RuntimeSettings) -> dict[str, Any]:
    """
    The values to save: everything except prompts left at their default.

    Leaving unedited prompts out means an improved default in a later version
    reaches them, instead of an old copy of the default staying frozen.
    """
    values = settings.model_dump()
    return {
        field: value
        for field, value in values.items()
        if not (field in PROMPT_FIELDS and value == getattr(defaults, field))
    }


def diff_settings(old: RuntimeSettings, new: RuntimeSettings) -> list[tuple[str, Any, Any]]:
    """(field, old value, new value) for every field that changed."""
    old_values = old.model_dump()
    new_values = new.model_dump()
    return [
        (field, old_values[field], new_values[field])
        for field in RuntimeSettings.model_fields
        if old_values[field] != new_values[field]
    ]
