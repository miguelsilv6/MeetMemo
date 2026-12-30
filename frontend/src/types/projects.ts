// Types for projects (mirrors backend api/v1/projects.py).

export interface Project {
  uuid: string;
  name: string;
  /** The NUIPC. */
  reference: string | null;
  description: string | null;
  /** For the Word export, with the NUIPC (`reference`). */
  nai?: string | null;
  operator?: string | null;
  created_at: string;
  /** Fixed at creation; the project and all its files are deleted then. */
  expires_at: string;
}

export interface ProjectSummary extends Project {
  /** Username of the owner (only in the administrator's view). */
  owner?: string | null;
  audio_count: number;
  completed_count: number;
  /** Audios whose transcription was marked as concluded. */
  concluded_count?: number;
  error_count: number;
}

export interface ProjectListResponse {
  projects: ProjectSummary[];
  /** Retention applied to projects created now, in days. */
  retention_days: number;
}

export type ProjectAudioStatus = 'queued' | 'processing' | 'completed' | 'error';

export interface ProjectAudio {
  uuid: string;
  file_name: string;
  status: ProjectAudioStatus;
  workflow_state: string;
  /** Progress through transcription, diarization and alignment (0-100). */
  progress: number;
  /** 1 for the audio processed next; null unless queued. */
  queue_position: number | null;
  /** Queued or processing: seconds until it is processed, and when (null: no estimate yet). */
  eta_seconds?: number | null;
  eta_at?: string | null;
  error_message: string | null;
  /** The language asked for at upload (null: detect it). */
  language: string | null;
  /** What Whisper detected, once transcribed. */
  detected_language?: string | null;
  /** Confidence of that detection (0-1); null when the language was chosen. */
  language_probability?: number | null;
  /** When the audio was imported into the project. */
  created_at: string;
  /** When its transcription was marked as concluded (null: not concluded). */
  concluded_at?: string | null;
  /** The project control (sub-group) it is in; null: none. */
  control_uuid?: string | null;
  /** Whether it has an AI summary. */
  has_summary?: boolean;
  /** From its call record (TranslatedPRI.xml): who called whom, when; null without one. */
  call?: {
    caller: string | null;
    callee: string | null;
    start: string | null;
    duration_seconds: number | null;
    target_product_number?: string | null;
    target?: string | null;
    /** The inquiry's name for the call's target, if any. */
    target_name?: string | null;
    /** The inquiry's names for "De" and "Para" (a contact, else a target), if any. */
    caller_name?: string | null;
    callee_name?: string | null;
  } | null;
}

/** A control: a sub-group of a project's audios. */
export interface ProjectControl {
  uuid: string;
  name: string;
  created_at: string;
}

/** A target of the inquiry: a name and the target numbers that are its. */
export interface ProjectTarget {
  name: string;
  numbers: string[];
}

export interface ProjectDetail extends Project {
  audios: ProjectAudio[];
  controls?: ProjectControl[];
  targets?: ProjectTarget[];
  /** Who is behind the calls' "De" and "Para" numbers. */
  contacts?: ProjectTarget[];
  /** The users its owner gave access to it. */
  members?: { uuid: string; username: string }[];
  /** Its owner or the administrator: may delete it and say who else has access. */
  can_manage?: boolean;
}

/** The AI summaries of a project's transcribed audios. */
export interface ProjectSummariesState {
  total: number;
  summarized: number;
  /** Queued or being made. */
  pending: number;
  failed: number;
}

/** A project just imported from a package. */
/** An imported project, or transcription (which has no audio_count). */
export interface ImportedProject {
  uuid: string;
  name: string;
  audio_count?: number;
  /** Of the whole package, to compare with the one in the exported file's name. */
  sha256: string;
}

export interface ProjectDetails {
  name: string;
  reference: string | null;
  description: string | null;
  nai?: string | null;
  operator?: string | null;
  /** Only for users with unlimited tokens. */
  never_expires?: boolean;
}

export type UploadResultStatus = 'queued' | 'duplicate' | 'no_tokens' | 'rejected';

export interface UploadResult {
  file_name: string;
  status: UploadResultStatus;
  uuid?: string;
  /** Existing file name for a duplicate; the reason for a rejection. */
  detail?: string;
}
