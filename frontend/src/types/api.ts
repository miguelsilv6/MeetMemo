// Shared API and domain types for MeetMemo frontend

/** A single diarized + transcribed segment of a meeting. */
export interface TranscriptSegment {
  speaker: string;
  start: number;
  end: number;
  text: string;
  /** Set by the backend when the speech model's own quality signals mark this line as doubtful. */
  low_confidence?: boolean;
  /** Each word with its timing and the speech model's confidence (absent once edited). */
  words?: TranscriptWord[];
  /** Checked against the audio by a reviewer (edited, or marked as reviewed): no longer flagged for review. */
  reviewed?: boolean;
  /** The speaker and times it was transcribed with, kept once it is moved to other times. */
  original?: { speaker: string; start: number; end: number };
  /** Lines merged into this one (dropped onto it), with the speaker, times and text they had. */
  merged?: MergedLine[];
}

/** A line merged into another: who said it, when the audio has it, and what it said. */
export interface MergedLine {
  speaker: string;
  start: number;
  end: number;
  text: string;
}

/** An instant of an audio a reviewer marked to come back to, with an optional note. */
export interface CuePoint {
  id: number;
  position_seconds: number;
  note: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** One word of a segment, as the speech model heard it. */
export interface TranscriptWord {
  start: number;
  end: number;
  /** The word with its leading space, as it joins into the segment's text. */
  word: string;
  /** The model's confidence in the word, from 0 to 1. */
  probability: number;
}

/**
 * Transcript payload as held in application state.
 *
 * The normalized shape is `{ segments }`, but the raw backend response for a
 * job's transcript may instead expose `full_transcript` as a JSON string, so
 * both fields are optional.
 */
export interface Transcript {
  segments?: TranscriptSegment[];
  full_transcript?: string;
  /** Identifies this content; sent back when saving (see api.updateTranscript). */
  version?: string;
  /** ISO 639-1 code of the language detected by Whisper (e.g. `en`, `pt`), if known. */
  language?: string;
  /** Confidence in the detected language, from 0 to 1; null when it was given, not detected. */
  language_probability?: number | null;
  /** How the language was found (backend utils/language_detection.py). */
  language_detection?: LanguageDetection | null;
}

/** Why the detected language deserves a second look. */
export type LanguageDetectionFlag = 'mixed_languages' | 'uncertain' | 'possibly_unsupported';

/** The language found over windows of speech spread across the recording. */
export interface LanguageDetection {
  /** True when the language was given (by the user or the admin default), not detected. */
  forced?: boolean;
  language?: string;
  probability?: number;
  /** The most likely languages, best first: [code, probability]. */
  candidates?: [string, number][];
  windows?: { start: number; end: number; language: string; probability: number }[];
  /** Share of the speech whose window agrees with the chosen language. */
  agreement?: number;
  flags?: LanguageDetectionFlag[];
  /** A stereo call transcribed channel by channel: each channel's language. */
  channels?: ChannelLanguage[];
}

/** The language of one channel (one speaker) of a call transcribed per channel. */
export interface ChannelLanguage {
  /** 0 = left, 1 = right. */
  channel: number;
  /** The speaker label it was transcribed with (e.g. `SPEAKER_00`). */
  speaker: string;
  /** The speaker's name once renamed (shown instead of the label). */
  display_name?: string;
  language: string;
  probability: number | null;
  flags: LanguageDetectionFlag[];
  forced: boolean;
  speech_seconds: number;
}

/** Mapping of speaker label (e.g. `SPEAKER_00`) to a display name. */
export type SpeakerMapping = Record<string, string>;

/** AI-generated meeting summary. */
/**
 * A summary or translation being produced in the background (the page polls
 * it). Mirrors backend models.LlmTaskInfo.
 */
export interface LlmTask {
  id: number;
  kind: 'summary' | 'translation';
  status: 'queued' | 'running' | 'done' | 'error';
  progress_done: number;
  progress_total: number;
  /** How many tasks run before this one (queued tasks only). */
  queue_position: number | null;
  /** On failure: timeout, unavailable, unusable, transcript_missing, ... */
  error_code: string | null;
  error: string | null;
  /** While queued or running: seconds left and when it should be done (null: no estimate yet). */
  eta_seconds?: number | null;
  eta_at?: string | null;
}

export interface Summary {
  summary?: string | null;
  key_points?: string[];
  action_items?: string[];
  /** "cached" when `summary` is here, else the task's state (or "none"). */
  status?: string;
  /** The transcript was changed after this summary was made. */
  outdated?: boolean;
  /** The transcription is marked as concluded: its summary cannot be changed. */
  concluded?: boolean;
  /** The summary task under way, or the latest one's failure. */
  task?: LlmTask | null;
}

/** Response returned by the transcript translation endpoints. */
/** Translation engines the admin panel can select. */
export type TranslationEngine = 'llm' | 'nllb';

export interface TranslateResponse {
  /** "original"/"cached" with the segments, else the task's state (or "none"). */
  status?: string;
  target_language?: string;
  /** The engine that translated (or is translating): the language model or NLLB-200. */
  engine?: TranslationEngine;
  /** Translated segments for the requested range, starting at `start`. */
  segments?: TranscriptSegment[];
  start?: number;
  /** Number of segments in the whole transcript. */
  total?: number;
  task?: LlmTask | null;
}

/** A single min/max peak pair, normalized to [-1, 1]. */
export interface WaveformPeak {
  min: number;
  max: number;
}

export interface WaveformResponse {
  /** Downmixed (mono) envelope. */
  peaks: WaveformPeak[];
  /** Number of channels in the recording. */
  channels?: number;
  /** One envelope per channel (left first), when requested with splitChannels. */
  channel_peaks?: WaveformPeak[][];
}

/** Response returned when uploading audio / creating a job. */
export interface UploadResponse {
  uuid: string;
  status_code?: number | string;
  transcript?: Transcript;
}

/** A single job as summarized in the recent-jobs list (client-side shape). */
export interface RecentJob {
  uuid: string;
  filename?: string;
  /** Username of the owner (only in the administrator's view). */
  owner?: string | null;
  status_code?: number | string;
  created_at?: string;
  has_summary?: boolean;
  /** What Whisper detected, once transcribed. */
  detected_language?: string | null;
  /** Confidence of that detection (0-1); null when the language was chosen. */
  language_probability?: number | null;
}

/** A job entry as returned by the backend `/jobs` listing. */
export interface JobsResponseEntry {
  file_name?: string;
  owner?: string | null;
  status_code?: number | string;
  created_at?: string;
  has_summary?: boolean;
  detected_language?: string | null;
  language_probability?: number | null;
}

export interface JobsResponse {
  jobs?: Record<string, JobsResponseEntry>;
}

/** Job status / workflow polling response. */
export interface JobStatus {
  file_name?: string;
  workflow_state?: string;
  current_step_progress?: number;
  status_code?: number | string;
  error_message?: string;
  /** When an audio outside a project is deleted (null in a project: it lives as long as the project). */
  expires_at?: string | null;
  /** While processed: seconds left and when it should be done (null: no estimate yet). */
  eta_seconds?: number | null;
  eta_at?: string | null;
  /** Its place among the audios waiting for the GPU (null: not waiting). */
  waiting_position?: number | null;
  /** When and by whom the transcription was marked as concluded (null: not concluded). */
  concluded_at?: string | null;
  concluded_by?: string | null;
}

/** The currently selected file — either a real `File` or a lightweight stub. */
export type SelectedFile = File | { name: string } | null;

/** The current workflow step shown in the UI. */
export type WorkflowStep = 'upload' | 'processing' | 'transcript' | 'summary';

/** A task the server is doing or has waiting. */
export interface ActivityTask {
  kind: 'transcription' | 'summary' | 'translation';
  status: 'running' | 'queued';
  /** The transcription's step under way. */
  step: string | null;
  progress: number | null;
  /** Its place among those waiting (1: next). */
  position: number | null;
  job_uuid: string;
  project_uuid: string | null;
  file_name: string;
  eta_seconds: number | null;
  eta_at: string | null;
}

/** What the server is doing now; a reading it could not take is null (sizes in bytes). */
export interface Activity {
  tasks: ActivityTask[];
  /** How many more tasks belong to other users. */
  others: number;
  /** Null for anyone but the administrator. */
  machine: {
    cpu_percent: number | null;
    memory: { used: number; total: number } | null;
    gpu: { percent: number | null; memory_used: number | null; memory_total: number } | null;
    disk: { used: number; total: number } | null;
  } | null;
}

/** Detected hardware + resolved ML configuration from the backend /system endpoint. */
export interface SystemInfo {
  hardware_profile_requested: string;
  resolved_profile: string;
  gpu_name: string | null;
  vram_gb: number | null;
  device: string;
  whisper_model_name: string;
  compute_type: string;
  pyannote_model_name: string;
  warnings: string[];
}

/** Non-sensitive settings from the admin panel that the upload screens use. */
export interface PublicConfig {
  default_language: string | null;
  /** Largest file accepted per upload, in MB. */
  max_upload_mb: number;
}

/** Error thrown by the API layer, augmented with response metadata. */
export interface ApiError extends Error {
  status?: number;
  category?: string;
  responseData?: unknown;
}

/** The main fields of an audio's call record (TranslatedPRI.xml). */
export interface CallRecordSummary {
  product_id: string | null;
  target_product_number: string | null;
  product_type: string | null;
  product_subtype: string | null;
  protocol: string | null;
  /** As written in the file ("17-11-2026 20:31:50"): it gives no time zone. */
  start: string | null;
  end: string | null;
  duration_seconds: number | null;
  answered_at: string | null;
  direction: string | null;
  caller: string | null;
  /** The caller's IMEI, check digit worked out ("De (IMEI)"); added when the record is read. */
  caller_imei?: string | null;
  /** The caller's handset ("Brand Model") from its IMEI's TAC, when the database knows it. */
  caller_device?: string | null;
  callee: string | null;
  callee_imei?: string | null;
  callee_device?: string | null;
  recorded: string | null;
  end_reason: string | null;
  case: string | null;
  subcase: string | null;
  target: string | null;
  /** The inquiry's name for the target (set in the inquiry's targets), if any. */
  target_name?: string | null;
  /** The inquiry's names for "De" and "Para" (a contact, else a target), if any. */
  caller_name?: string | null;
  callee_name?: string | null;
  interception_id: string | null;
  interception_criterion: string | null;
  guid: string | null;
}

/** A child element of the record (participant, cell, event, file...). */
export interface CallRecordElement {
  tag: string;
  attributes: Record<string, string>;
}

/** A call record replaced by another. */
export interface CallRecordHistoryEntry {
  source_name: string;
  sha256: string;
  imported_by: string | null;
  imported_at: string;
  replaced_by: string | null;
  replaced_at: string;
}

/** A handset of a call record: an IMEI, checked and looked up by its TAC. */
export interface CallRecordDevice {
  imei: string;
  kind: 'imei' | 'imei_no_check_digit' | 'imeisv';
  tac: string;
  serial: string;
  /** The first 14 digits and the check digit worked out from them (Luhn). */
  full_imei: string;
  check_digit: string;
  /** The 15th digit as the file gives it (null for 14 digits or an IMEISV). */
  given_check_digit: string | null;
  /** Whether the file's 15th digit is the worked-out one; null when it has none. */
  check_digit_valid: boolean | null;
  software_version: string | null;
  brand: string | null;
  model: string | null;
  other_names: string | null;
  /** Where the brand and model come from (an online lookup); null when unknown. */
  source?: 'imeicheck.com' | null;
}

/** An audio's call record: the TranslatedPRI.xml imported with it. */
export interface CallRecord {
  source_name: string;
  sha256: string;
  imported_by: string | null;
  imported_at: string;
  history: CallRecordHistoryEntry[];
  /** Whether the record's GUID names the audio; null when it has none. */
  guid_matches_audio: boolean | null;
  /** The handsets its IMEIs name (looked up offline by TAC). */
  devices?: CallRecordDevice[];
  data: {
    attributes: Record<string, string>;
    elements: CallRecordElement[];
    summary: CallRecordSummary;
  };
}

/** A transcript line as the edit history keeps it (its position in that version). */
export interface TranscriptChangeLine {
  index: number;
  speaker: string | null;
  text: string | null;
  start: string | number | null;
  end: string | number | null;
}

/** One change between two versions of a transcript. */
export interface TranscriptChange {
  op: 'replace' | 'insert' | 'delete';
  before: TranscriptChangeLine[];
  after: TranscriptChangeLine[];
}

/** One recorded save (or discarded transcript) in an audio's edit history. */
export interface TranscriptEdit {
  id: number;
  kind: 'edit' | 'speakers' | 'retranscription';
  edited_by: string | null;
  edited_at: string;
  change_count: number;
  changes: TranscriptChange[];
}

/** How the transcript now differs from the one transcribed. */
export interface TranscriptChanges {
  change_count: number;
  changes: TranscriptChange[];
}

/** An audio whose name or transcript has the text searched for. */
export interface SearchResult {
  uuid: string;
  file_name: string;
  project_uuid: string | null;
  project_name: string | null;
  /** How many lines have it; `lines` are the first ones. */
  line_count: number;
  lines: { start: number; speaker: string; text: string }[];
}

export interface SearchResponse {
  results: SearchResult[];
  /** There are more audios than those listed. */
  more: boolean;
}
