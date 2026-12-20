// Types for the admin panel API (mirrors backend runtime_settings.RuntimeSettings).

import type { TranslationEngine } from './api';

export type StereoMode = 'auto' | 'mix';

export type LlmMode = 'local' | 'external';

export interface RuntimeSettings {
  whisper_model_name: string;
  /** Used instead of the model above for audio in Portuguese; null: not used. */
  portuguese_whisper_model: string | null;
  diarization_model: string;
  beam_size: number;
  temperature_fallback: boolean;
  vad_filter: boolean;
  vad_onset: number;
  vad_offset: number;
  vad_min_silence_ms: number;
  vad_speech_pad_ms: number;
  hallucination_silence_threshold: number | null;
  low_confidence_avg_logprob: number;
  low_confidence_no_speech_prob: number;
  low_confidence_compression_ratio: number;
  hallucination_phrases: string[];
  audio_highpass: boolean;
  audio_loudnorm: boolean;
  /** Stereo calls with one speaker per channel: per channel ("auto") or mixed ("mix"). */
  stereo_mode: StereoMode;
  default_language: string | null;
  language_detection_windows: number;
  translation_engine: TranslationEngine;
  job_retention_hours: number;
  project_retention_days: number;
  max_upload_mb: number;
  default_daily_tokens: number;
  /** The LLM server: Ollama on this machine, or a server at another address. */
  llm_mode: LlmMode;
  /** The other server's address (normalised by the backend); null with the local one. */
  llm_external_url: string | null;
  /** The model summaries and translations use; null: the environment's LLM_MODEL_NAME. */
  llm_model_name: string | null;
  /** Seconds per LLM request; 0 = no limit. */
  llm_timeout: number;
  llm_summary_system_prompt: string;
  llm_summary_request: string;
  llm_language_rule: string;
  llm_language_reminder: string;
  llm_translation_instructions: string;
}

/** Prompt parts the backend depends on; shown read-only. */
export interface FixedPrompts {
  translation_output_contract: string;
  qwen3_no_think: string;
}

export interface RestartOnlyConfig {
  hardware_profile: string;
  device: string;
  compute_type: string;
}

export interface AdminSettingsResponse {
  settings: RuntimeSettings;
  defaults: RuntimeSettings;
  allowed_models: string[];
  allowed_diarization_models: string[];
  allowed_portuguese_whisper_models: string[];
  languages: string[];
  restart_only: RestartOnlyConfig;
  fixed_prompts: FixedPrompts;
  /** Where the "local Ollama" choice connects to (set in the environment). */
  llm_local_url: string;
}

export interface SaveSettingsResponse {
  settings: RuntimeSettings;
  changed: string[];
}

export interface AuditEntry {
  id: number;
  changed_at: string;
  actor: string;
  setting_key: string;
  old_value: unknown;
  new_value: unknown;
}

/** A user account as the admin panel lists it. */
export interface AdminUser {
  uuid: string;
  username: string;
  display_name: string;
  is_active: boolean;
  must_change_password: boolean;
  created_at: string;
  last_login_at: string | null;
  project_count: number;
  audio_count: number;
  token_balance: number;
  /** Never charged for transcriptions (balance and quota then unused). */
  unlimited_tokens: boolean;
  /** The account's own daily quota, or null to follow the panel's default. */
  daily_token_quota: number | null;
  /** The daily quota in force (own or default) and how much of it today took. */
  daily_quota: number;
  daily_used: number;
}

/** An account's tokens as the admin API returns them. */
export interface UserTokenState {
  token_balance: number;
  unlimited_tokens: boolean;
  daily_quota: number;
  daily_used: number;
}

/** One movement in a user's token ledger. */
export interface TokenTransaction {
  id: number;
  created_at: string;
  delta: number;
  balance_after: number;
  reason: 'grant' | 'revoke' | 'charge' | 'refund';
  job_uuid: string | null;
  /** The audio's name, while it still exists. */
  file_name: string | null;
  actor: string | null;
  note: string | null;
  /** Where the token came from or went back to: today's quota or the extra balance. */
  pool: 'daily' | 'balance';
  /** For daily movements, the day whose quota they belong to (YYYY-MM-DD). */
  quota_day: string | null;
}

/** What one account owns, for the administrator to open. */
export interface UserContent {
  projects: {
    uuid: string;
    name: string;
    reference: string | null;
    created_at: string;
    expires_at: string;
    audio_count: number;
  }[];
  audios: {
    uuid: string;
    file_name: string;
    workflow_state: string;
    created_at: string;
    /** When it is deleted (its own date, or the panel's retention after upload). */
    expires_at: string;
  }[];
}

/** A model on the LLM server (Ollama reports sizes; other servers just names). */
export interface LlmModel {
  name: string;
  size: number | null;
  parameter_size?: string | null;
  quantization?: string | null;
  /** Behind LiteLLM: the model and server the name is sent to ("ollama_chat/qwen2.5:14b @ http://..."). */
  routes_to?: string | null;
}

/** A model Ollama holds in memory right now. */
export interface LlmLoadedModel {
  name: string;
  size: number | null;
  size_vram: number | null;
  expires_at: string | null;
}

/** The LLM server's state, as GET /admin/llm-status reports it. */
export interface LlmStatus {
  url: string;
  configured_model: string;
  reachable: boolean;
  /** "ollama", "litellm" (a gateway), "openai" (another OpenAI-compatible server), or null. */
  server: 'ollama' | 'litellm' | 'openai' | null;
  version: string | null;
  latency_ms: number | null;
  model_available: boolean | null;
  /** Null when the server cannot tell (not Ollama). */
  model_loaded: boolean | null;
  available_models: LlmModel[];
  loaded_models: LlmLoadedModel[] | null;
  /** What went wrong, in English (for logs); the panel shows error_code translated. */
  error: string | null;
  error_code: 'timeout' | 'unreachable' | 'http' | 'other' | null;
  /** The HTTP status when error_code is "http". */
  error_status: number | null;
}

/** The transcription settings a stored audio ran with (a subset of RuntimeSettings). */
export type ProcessingSettings = Partial<
  Pick<
    RuntimeSettings,
    | 'portuguese_whisper_model'
    | 'beam_size'
    | 'temperature_fallback'
    | 'vad_filter'
    | 'vad_onset'
    | 'vad_offset'
    | 'vad_min_silence_ms'
    | 'vad_speech_pad_ms'
    | 'hallucination_silence_threshold'
    | 'low_confidence_avg_logprob'
    | 'low_confidence_no_speech_prob'
    | 'low_confidence_compression_ratio'
    | 'audio_highpass'
    | 'audio_loudnorm'
    | 'stereo_mode'
    | 'default_language'
    | 'language_detection_windows'
  >
> & { hallucination_phrases_count?: number };

/** How an audio was processed (administrator): what its steps stored. */
export interface JobProcessingInfo {
  file_name: string;
  duration_seconds: number | null;
  whisper_model: string | null;
  /** Every Whisper model that transcribed it (a call split by channel may use two). */
  whisper_models: string[];
  /** The general model that detected the language, when the Portuguese one transcribed. */
  detection_model: string | null;
  language: { code: string; probability: number | null; forced: boolean } | null;
  /** "split" (one speaker per channel) or "mono"; null before transcription. */
  channel_mode: string | null;
  /** Speakers given at upload, if any. */
  num_speakers: number | null;
  diarization_model: string | null;
  /** One speaker per channel: no diarization model took part. */
  diarization_by_channels: boolean;
  /** Null for an audio processed before the settings were kept with it. */
  settings: ProcessingSettings | null;
}

/** The Word template of the transcript export (null: the built-in layout). */
export interface DocxTemplateStatus {
  file_name: string;
  size: number;
  sha256: string;
  updated_by: string | null;
  updated_at: string;
}

export interface DocxTemplateResponse {
  template: DocxTemplateStatus | null;
  /** Marker names, as typed in Word between {{ and }}. */
  markers: string[];
}

/** An error of the server's log, or one a browser reported. */
export interface ErrorLogEntry {
  id: number;
  logged_at: string;
  source: 'server' | 'browser';
  logger: string | null;
  message: string;
  details: string | null;
  username: string | null;
  url: string | null;
}
