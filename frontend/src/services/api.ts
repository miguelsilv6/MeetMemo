// API Service for MeetMemo Backend Communication

import i18n from '../i18n';
import type { JobProcessingInfo } from '../types/admin';
import {
  generateMarkdownFilename,
  generateTranscriptMarkdownFilename,
  generateTranscriptDocxFilename,
} from '../utils/fileNaming';
import type {
  Activity,
  ApiError,
  CallRecord,
  CuePoint,
  JobStatus,
  PublicConfig,
  JobsResponse,
  SpeakerMapping,
  Summary,
  SystemInfo,
  Transcript,
  TranscriptChanges,
  TranscriptEdit,
  TranscriptSegment,
  TranslateResponse,
  UploadResponse,
  WaveformResponse,
  SearchResponse,
} from '../types/api';

export const API_BASE_URL = '/api/v1';

/** Sent with every request: state-changing ones are refused without it (anti-CSRF). */
export const REQUEST_HEADER = { 'X-MeetMemo-Request': '1' };

/** Dispatched on window when the session has ended (any 401 from the API). */
export const UNAUTHORIZED_EVENT = 'meetmemo:unauthorized';

interface ErrorCategory {
  type: string;
  message: string;
  userMessage: string;
}

/**
 * Enhanced error logging for API calls
 * Logs detailed error information to help with debugging
 */
function logApiError(
  method: string,
  endpoint: string,
  error: ApiError,
  responseData: unknown = null
): void {
  const errorDetails = {
    timestamp: new Date().toISOString(),
    method,
    endpoint,
    error: error.message,
    stack: error.stack,
    responseData,
  };

  console.error('API Error Details:', errorDetails);

  // In production, you could send this to an error tracking service
  // Example: sendToErrorTrackingService(errorDetails);
}

/**
 * Categorize errors for better user messaging
 */
function categorizeError(response: Response | null, error: Error): ErrorCategory {
  if (!response) {
    return {
      type: 'NETWORK_ERROR',
      message: 'Network error - please check your connection',
      userMessage: i18n.t('errors.network'),
    };
  }

  const status = response.status;

  if (status === 402) {
    return {
      type: 'NO_TOKENS',
      message: 'No tokens left',
      userMessage: i18n.t('errors.noTokens'),
    };
  } else if (status === 404) {
    return {
      type: 'NOT_FOUND',
      message: 'Resource not found',
      userMessage: i18n.t('errors.notFound'),
    };
  } else if (status === 401 || status === 403) {
    return {
      type: 'AUTHENTICATION_ERROR',
      message: 'Authentication failed',
      userMessage: i18n.t('errors.unauthorized'),
    };
  } else if (status >= 400 && status < 500) {
    return {
      type: 'CLIENT_ERROR',
      message: `Client error: ${status}`,
      userMessage: i18n.t('errors.client'),
    };
  } else if (status >= 500) {
    return {
      type: 'SERVER_ERROR',
      message: `Server error: ${status}`,
      userMessage: i18n.t('errors.server'),
    };
  }

  return {
    type: 'UNKNOWN_ERROR',
    message: error.message || 'An unknown error occurred',
    userMessage: i18n.t('errors.unknown'),
  };
}

// Helper function for API calls (shared with the projects client)
export async function apiCall<T = unknown>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const url = `${API_BASE_URL}${endpoint}`;
  const method = options.method || 'GET';
  let response: Response;

  try {
    console.log(`API Request: ${method} ${endpoint}`);

    response = await fetch(url, {
      ...options,
      credentials: 'same-origin',
      headers: {
        ...REQUEST_HEADER,
        ...options.headers,
      },
    });

    if (response.status === 401) {
      window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    }

    if (!response.ok) {
      // Try to get error details from response body
      let errorData: { detail?: string } | null;
      try {
        errorData = await response.json();
      } catch {
        errorData = null;
      }

      const errorCategory = categorizeError(response, new Error());
      // No tokens: always the translated explanation, not the server's English.
      const error: ApiError = new Error(
        response.status === 402
          ? errorCategory.userMessage
          : errorData?.detail || errorCategory.userMessage
      );
      error.status = response.status;
      error.category = errorCategory.type;
      error.responseData = errorData;

      logApiError(method, endpoint, error, errorData);
      throw error;
    }

    if (response.status === 204) {
      console.log(`API Response: ${method} ${endpoint} - Success (no content)`);
      return undefined as T;
    }
    const data = (await response.json()) as T;
    console.log(`API Response: ${method} ${endpoint} - Success`);
    return data;
  } catch (err) {
    const error = err as ApiError;
    // If error wasn't thrown by our code above, it's a network error
    if (!error.category) {
      const errorCategory = categorizeError(null, error);
      error.category = errorCategory.type;
      error.message = errorCategory.userMessage;
      logApiError(method, endpoint, error);
    }
    throw error;
  }
}

// Upload audio file
/** The audio's call record (TranslatedPRI.xml), or null when it has none. */
export async function getCallRecord(uuid: string): Promise<CallRecord | null> {
  try {
    return await apiCall<CallRecord>(`/jobs/${uuid}/call-record`);
  } catch (err) {
    if ((err as ApiError).status === 404) return null;
    throw err;
  }
}

/** Import the audio's TranslatedPRI.xml (replacing the one it had). */
export async function uploadCallRecord(uuid: string, file: File): Promise<CallRecord> {
  const formData = new FormData();
  formData.append('file', file);
  return await apiCall<CallRecord>(`/jobs/${uuid}/call-record`, { method: 'PUT', body: formData });
}

/** Where the call record's file can be downloaded, exactly as it was imported. */
export function callRecordFileUrl(uuid: string): string {
  return `${API_BASE_URL}/jobs/${uuid}/call-record/file`;
}

export async function uploadAudio(
  file: File,
  model: string | null = null,
  language: string | null = null,
  numSpeakers: number | null = null
): Promise<UploadResponse> {
  const formData = new FormData();
  formData.append('file', file);
  if (model) {
    formData.append('model', model);
  }
  if (language) {
    formData.append('language', language);
  }
  if (numSpeakers) {
    formData.append('num_speakers', String(numSpeakers));
  }

  // Reuse the shared apiCall for error categorization + logging. The browser
  // sets the multipart Content-Type (with boundary) automatically for FormData.
  return await apiCall<UploadResponse>('/jobs', {
    method: 'POST',
    body: formData,
  });
}

// Get all jobs
export async function getJobs(): Promise<JobsResponse> {
  return await apiCall<JobsResponse>('/jobs?limit=1000');
}

// Get job status by UUID
export async function getJobStatus(uuid: string): Promise<JobStatus> {
  return await apiCall<JobStatus>(`/jobs/${uuid}`);
}

// Get transcript
export async function getTranscript(uuid: string): Promise<Transcript> {
  const transcript = await apiCall<Transcript>(`/jobs/${uuid}/transcripts`);
  setVersion(uuid, transcript.version);
  return transcript;
}

/** The server's answer when the transcript was changed elsewhere since it was opened. */
export const CONFLICT_STATUS = 412;

// The version each open transcript was loaded or last saved with: the server
// refuses a save made on another one, which would undo someone else's change.
const versions = new Map<string, string>();
// Texts sent whose answer never came: the server may have them all the same.
const unanswered = new Map<string, string[]>();

function setVersion(uuid: string, version?: string): void {
  if (version) versions.set(uuid, version);
  else versions.delete(uuid);
  unanswered.delete(uuid);
}

/** Let the next save replace whatever the server has. */
export function overwriteTranscript(uuid: string): void {
  setVersion(uuid);
}

// Get downsampled waveform peaks for a time range (optionally one envelope per
// channel), for the audio player and the split-segment scrubber
export async function getWaveformPeaks(
  uuid: string,
  start: number,
  end: number,
  buckets = 100,
  splitChannels = false
): Promise<WaveformResponse> {
  const params = new URLSearchParams({
    start: String(start),
    end: String(end),
    buckets: String(buckets),
  });
  if (splitChannels) params.set('split_channels', 'true');
  return await apiCall<WaveformResponse>(`/jobs/${uuid}/waveform?${params}`);
}

// Update speaker names
export async function updateSpeakers(uuid: string, mapping: SpeakerMapping): Promise<unknown> {
  const saved = await apiCall<{ previous_version?: string; version?: string }>(
    `/jobs/${uuid}/speakers`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ mapping }),
    }
  );
  // Renamed on what is open here, or else the next save must find the conflict.
  if (saved.previous_version === versions.get(uuid)) setVersion(uuid, saved.version);
  return saved;
}

// Update transcript content
export async function updateTranscript(
  uuid: string,
  transcript: TranscriptSegment[]
): Promise<unknown> {
  const send = async () => {
    const saved = await apiCall<{ version?: string }>(`/jobs/${uuid}/transcripts`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ transcript, base_version: versions.get(uuid) }),
    });
    setVersion(uuid, saved.version);
  };
  try {
    return await send();
  } catch (err) {
    const status = (err as ApiError).status;
    const earlier = unanswered.get(uuid) ?? [];
    if (status === undefined || status >= 500) {
      unanswered.set(uuid, [...earlier, JSON.stringify(transcript)]);
    } else if (status === CONFLICT_STATUS && earlier.length > 0) {
      // Not someone else's change if it is one of ours whose answer was lost.
      const current = await apiCall<Transcript>(`/jobs/${uuid}/transcripts`);
      if (earlier.includes(JSON.stringify(JSON.parse(current.full_transcript ?? 'null')))) {
        setVersion(uuid, current.version);
        return await send();
      }
    }
    throw err;
  }
}

// Ask for the transcript in European Portuguese (the only target): returned
// at once if it exists, otherwise translated in the background (the response
// carries the task; follow it with getTranslation).
export async function translateTranscript(uuid: string): Promise<TranslateResponse> {
  return await apiCall<TranslateResponse>(`/jobs/${uuid}/transcripts/translate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ target_language: 'pt' }),
  });
}

// The translation if ready, else the state of its background task.
export async function getTranslation(uuid: string): Promise<TranslateResponse> {
  return await apiCall<TranslateResponse>(`/jobs/${uuid}/transcripts/translation`);
}

// The cached summary and/or the state of its background task.
export async function getSummary(uuid: string): Promise<Summary> {
  return await apiCall<Summary>(`/jobs/${uuid}/summaries`);
}

// Update summary content
export async function updateSummary(uuid: string, summary: string): Promise<unknown> {
  return await apiCall(`/jobs/${uuid}/summaries`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ summary }),
  });
}

// Ask for the summary: the cached one at once (unless `regenerate` or a custom
// prompt asks for a new one), otherwise it is made in the background and the
// response carries the task (follow it with getSummary).
export async function generateSummary(
  uuid: string,
  customPrompt: string | null = null,
  regenerate = false
): Promise<Summary> {
  const body = {
    ...(customPrompt ? { custom_prompt: customPrompt } : {}),
    ...(regenerate ? { regenerate: true } : {}),
  };

  return await apiCall<Summary>(`/jobs/${uuid}/summaries`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

interface DownloadResult {
  success: boolean;
}

// Trigger a browser download for a blob returned by an export endpoint
function triggerBlobDownload(blob: Blob, filename: string): void {
  const downloadUrl = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = downloadUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.URL.revokeObjectURL(downloadUrl);
}

// Download Markdown (Summary + Transcript)
export async function downloadMarkdown(
  uuid: string,
  originalFilename: string | null | undefined
): Promise<DownloadResult> {
  try {
    const url = `${API_BASE_URL}/jobs/${uuid}/exports/markdown`;
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        ...REQUEST_HEADER,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });

    if (!response.ok) {
      throw new Error(`Download failed: ${response.status}`);
    }

    const blob = await response.blob();
    triggerBlobDownload(blob, generateMarkdownFilename(originalFilename));

    return { success: true };
  } catch (error) {
    console.error('Markdown Download Error:', error);
    throw error;
  }
}

// Download Transcript Markdown (transcript only, no AI summary)
export async function downloadTranscriptMarkdown(
  uuid: string,
  originalFilename: string | null | undefined,
  /** Nothing but the lines: no call data, date, notes or Word template. */
  onlyLines = false
): Promise<DownloadResult> {
  try {
    const url = `${API_BASE_URL}/jobs/${uuid}/exports/transcript/markdown`;
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        ...REQUEST_HEADER,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ only_lines: onlyLines }),
    });

    if (!response.ok) {
      throw new Error(`Download failed: ${response.status}`);
    }

    const blob = await response.blob();
    triggerBlobDownload(blob, generateTranscriptMarkdownFilename(originalFilename));

    return { success: true };
  } catch (error) {
    console.error('Transcript Markdown Download Error:', error);
    throw error;
  }
}

// Download Transcript Word document (transcript only, no AI summary)
export async function downloadTranscriptDocx(
  uuid: string,
  originalFilename: string | null | undefined,
  /** Nothing but the lines: no call data, date, notes or Word template. */
  onlyLines = false
): Promise<DownloadResult> {
  try {
    const url = `${API_BASE_URL}/jobs/${uuid}/exports/transcript/docx`;
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        ...REQUEST_HEADER,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ only_lines: onlyLines }),
    });

    if (!response.ok) {
      throw new Error(`Download failed: ${response.status}`);
    }

    const blob = await response.blob();
    triggerBlobDownload(blob, generateTranscriptDocxFilename(originalFilename));

    return { success: true };
  } catch (error) {
    console.error('Transcript DOCX Download Error:', error);
    throw error;
  }
}

// Delete job
export async function deleteJob(uuid: string): Promise<unknown> {
  return await apiCall(`/jobs/${uuid}`, {
    method: 'DELETE',
  });
}

// Cue points: marked instants of an audio, with a note
export async function listCuePoints(uuid: string): Promise<CuePoint[]> {
  return await apiCall<CuePoint[]>(`/jobs/${uuid}/cue-points`);
}

export async function createCuePoint(
  uuid: string,
  positionSeconds: number,
  note = ''
): Promise<CuePoint> {
  return await apiCall<CuePoint>(`/jobs/${uuid}/cue-points`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ position_seconds: positionSeconds, note }),
  });
}

export async function updateCuePoint(uuid: string, id: number, note: string): Promise<CuePoint> {
  return await apiCall<CuePoint>(`/jobs/${uuid}/cue-points/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ note }),
  });
}

export async function deleteCuePoint(uuid: string, id: number): Promise<void> {
  await apiCall(`/jobs/${uuid}/cue-points/${id}`, { method: 'DELETE' });
}

// Health check
export async function healthCheck(): Promise<unknown> {
  return await apiCall('/health');
}

// Detected hardware + resolved ML configuration
export async function getSystemInfo(): Promise<SystemInfo> {
  return await apiCall<SystemInfo>('/system');
}

// The tasks under way or waiting, and how busy the machine is
export async function getActivity(): Promise<Activity> {
  return await apiCall<Activity>('/system/activity');
}

// Non-sensitive runtime settings the upload screens need (set in the admin panel).
export async function getPublicConfig(): Promise<PublicConfig> {
  return await apiCall<PublicConfig>('/config');
}

// ============================================================================
// New Workflow Step APIs
// ============================================================================

// Start transcription step. With no model, the backend uses the model of its
// configured hardware profile (or WHISPER_MODEL_NAME).
export async function startTranscription(
  uuid: string,
  model: string | null = null,
  language: string | null = null
): Promise<unknown> {
  const params = new URLSearchParams();
  if (model) {
    params.append('model_name', model);
  }
  if (language) {
    params.append('language', language);
  }
  const query = params.toString();
  return await apiCall(`/jobs/${uuid}/transcriptions${query ? `?${query}` : ''}`, {
    method: 'POST',
  });
}

// Process a completed audio again from the very start, with the admin panel's
// current settings (administrator only). Its transcript and everything made
// from it are deleted; its cue points stay; no token is charged.
export async function reprocessJob(uuid: string): Promise<unknown> {
  return await apiCall(`/jobs/${uuid}/reprocess`, { method: 'POST' });
}

// Transcribe a completed audio again in the given language (Whisper code).
// Everything made from its old transcript is deleted; no token is charged.
export async function retranscribeJob(uuid: string, language: string): Promise<unknown> {
  return await apiCall(`/jobs/${uuid}/retranscribe`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ language }),
  });
}

// Start diarization step
export async function startDiarization(uuid: string): Promise<unknown> {
  return await apiCall(`/jobs/${uuid}/diarizations`, {
    method: 'POST',
  });
}

// Start alignment step
export async function startAlignment(uuid: string): Promise<unknown> {
  return await apiCall(`/jobs/${uuid}/alignments`, {
    method: 'POST',
  });
}

// Get audio stream URL for a job
export function getAudioUrl(uuid: string): string {
  return `${API_BASE_URL}/jobs/${uuid}/audio`;
}

/** Rename an audio: only the name shown changes (its files are named by its UUID). */
export async function renameJob(uuid: string, fileName: string): Promise<{ new_name: string }> {
  return await apiCall<{ new_name: string }>(`/jobs/${uuid}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ file_name: fileName }),
  });
}

/** Look for a text in every transcript the user may open. */
export async function searchTranscripts(query: string): Promise<SearchResponse> {
  return await apiCall<SearchResponse>('/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
}

/** The user's notes ("Observações") on an audio. */
export async function getJobNotes(uuid: string): Promise<string> {
  return (await apiCall<{ notes: string }>(`/jobs/${uuid}/notes`)).notes;
}

export async function saveJobNotes(uuid: string, notes: string): Promise<string> {
  const saved = await apiCall<{ notes: string }>(`/jobs/${uuid}/notes`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ notes }),
  });
  return saved.notes;
}

/** How an audio was processed (administrator, or a user with unlimited tokens). */
export async function getJobProcessing(uuid: string): Promise<JobProcessingInfo> {
  return await apiCall<JobProcessingInfo>(`/jobs/${uuid}/processing`);
}

/** Keep an audio (outside a project) until a later date (ISO, at most a year from now). */
export async function extendAudioExpiry(
  uuid: string,
  expiresAt: string
): Promise<{ expires_at: string }> {
  return await apiCall(`/jobs/${uuid}/expiry`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expires_at: expiresAt }),
  });
}

/** Mark the transcription as concluded, or undo the mark. */
export async function setJobConcluded(
  uuid: string,
  concluded: boolean
): Promise<{ concluded_at: string | null; concluded_by: string | null }> {
  return await apiCall(`/jobs/${uuid}/concluded`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ concluded }),
  });
}

export async function getTranscriptEdits(uuid: string): Promise<TranscriptEdit[]> {
  return await apiCall<TranscriptEdit[]>(`/jobs/${uuid}/transcripts/edits`);
}

export async function getTranscriptChanges(uuid: string): Promise<TranscriptChanges> {
  return await apiCall<TranscriptChanges>(`/jobs/${uuid}/transcripts/changes`);
}
