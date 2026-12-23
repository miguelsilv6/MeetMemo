# API Reference

Complete API documentation for MeetMemo v2.0.

Base URL: `/api/v1`

## Health

### GET /health

Health check and system status.

**Response:**
```json
{
  "status": "healthy",
  "version": "2.0.0",
  "database": "connected",
  "gpu_available": true
}
```

## System

### GET /system/activity

The caller's transcriptions, summaries and translations under way or waiting
(everyone's for the administrator), and how busy the machine is (`machine` is `null`
for anyone but the administrator). Tasks of other users are only counted, in `others`. A reading the server cannot take is `null`;
sizes are in bytes.

**Response:**
```json
{
  "tasks": [
    {
      "kind": "transcription",
      "status": "running",
      "step": "diarizing",
      "progress": 60,
      "position": null,
      "job_uuid": "uuid",
      "project_uuid": "uuid",
      "file_name": "call.wav",
      "eta_seconds": 95,
      "eta_at": "2026-01-17T12:01:35Z"
    }
  ],
  "others": 2,
  "machine": {
    "cpu_percent": 37,
    "memory": {"used": 8589934592, "total": 34359738368},
    "gpu": {"percent": 98, "memory_used": 12884901888, "memory_total": 25753026560},
    "disk": {"used": 107374182400, "total": 536870912000}
  }
}
```

## Jobs

### GET /jobs

List all transcription jobs.

**Query Parameters:**
- `limit` (integer, optional): Max results (default: 50)
- `offset` (integer, optional): Pagination offset (default: 0)

**Response:**
```json
{
  "jobs": [
    {
      "id": "uuid",
      "file_name": "meeting.wav",
      "status": "completed",
      "created_at": "2026-01-17T12:00:00Z"
    }
  ],
  "total": 10
}
```

### POST /jobs

Create a new job by uploading audio.

**Request:**
- Multipart form data
- Field: `file` (audio file)

**Response:**
```json
{
  "id": "uuid",
  "file_name": "meeting.wav",
  "status": "pending"
}
```

### GET /jobs/{uuid}

Get job details and status.

**Response:**
```json
{
  "id": "uuid",
  "file_name": "meeting.wav",
  "status": "completed",
  "workflow_state": "transcript_ready",
  "created_at": "2026-01-17T12:00:00Z",
  "updated_at": "2026-01-17T12:05:00Z"
}
```

### PATCH /jobs/{uuid}

Rename a job.

**Request:**
```json
{
  "file_name": "new_name.wav"
}
```

### DELETE /jobs/{uuid}

Delete a job and all associated data.

## Transcription Workflow

### POST /jobs/{uuid}/transcriptions

Start Whisper transcription.

**Response:**
```json
{
  "status": "processing",
  "message": "Transcription started"
}
```

### GET /jobs/{uuid}/transcriptions

Get raw transcription data (Whisper output).

### POST /jobs/{uuid}/diarizations

Start PyAnnote speaker diarization.

### GET /jobs/{uuid}/diarizations

Get diarization data (speaker segments).

### POST /jobs/{uuid}/alignments

Align transcription with diarization to create final transcript.

## Audio Playback

### GET /jobs/{uuid}/audio

Stream audio file for playback with HTTP range request support.

**Headers:**
- `Range` (optional): Byte range for partial content (e.g., `bytes=0-1023`)

**Response (200 - Full Content):**
- Audio file stream with appropriate content type

**Response (206 - Partial Content):**
- Partial audio content for the requested byte range
- Headers include `Content-Range`, `Accept-Ranges`, `Content-Length`

**Example:**
```bash
# Full audio download
curl -o audio.wav http://localhost/api/v1/jobs/{uuid}/audio

# Range request for seeking
curl -H "Range: bytes=0-1000000" http://localhost/api/v1/jobs/{uuid}/audio
```

**Supported Formats:**
- WAV (`audio/wav`)
- MP3 (`audio/mpeg`)
- MP4/M4A (`audio/mp4`)
- WebM (`audio/webm`)
- FLAC (`audio/flac`)
- OGG (`audio/ogg`)

### GET /jobs/{uuid}/waveform

Downsampled min/max peak envelope of a time range, for drawing the player's
waveform and the split-segment scrubber.

**Query parameters:** `start`, `end` (seconds), `buckets` (1-2000, default
100), `split_channels` (default `false`).

**Response:**
```json
{
  "channels": 2,
  "peaks": [{"min": -0.42, "max": 0.45}],
  "channel_peaks": [
    [{"min": -0.81, "max": 0.83}],
    [{"min": -0.02, "max": 0.02}]
  ]
}
```

`peaks` is always the downmixed envelope; `channel_peaks` (one list per
channel, left first) is only present with `split_channels=true`.

> The stored recording keeps its original channels and sample rate (a
> non-WAV upload is converted to WAV without downmixing or resampling), so
> each channel can be heard and inspected on its own. Transcription and
> diarization use a separate 16 kHz mono copy.

## Transcript

### GET /jobs/{uuid}/transcript

Get the aligned transcript with speaker labels. The response also carries the
language Whisper detected during transcription and its confidence, if known
(`null` when transcription hasn't run yet, e.g. for a job still being aligned).

**Response:**
```json
{
  "segments": [
    {
      "speaker": "SPEAKER_00",
      "text": "Hello everyone",
      "start": 0.0,
      "end": 2.5
    }
  ],
  "language": "en",
  "language_probability": 0.97
}
```

### PATCH /jobs/{uuid}/transcript

Update transcript content (manual edits). Invalidates any cached summary and
cached translations for this transcript, since both may now be stale.

### POST /jobs/{uuid}/transcripts/translate

Translate the transcript's segments into European Portuguese with the engine
the admin panel selects: the configured LLM (`engine: "llm"`) or NLLB-200
offline (`engine: "nllb"`). Only segment text is translated — speaker and
timing are preserved so the translation stays aligned with the audio.

A transcript already in Portuguese (`status: "original"`) or one translated
before by that engine (`status: "cached"`) is returned at once (200). Otherwise
a background task is queued, or the one under way returned (202, with `task`),
and the page polls `GET /jobs/{uuid}/transcripts/translation` until the status
is `cached`. Each engine has its own cache on disk, dropped when the
transcript is edited. A failed task carries an `error_code` (`timeout`,
`unavailable`, `unusable`, `unsupported_language`, `engine_unavailable`, ...).

**Response:**
```json
{
  "uuid": "550e8400-e29b-41d4-a716-446655440000",
  "status": "cached",
  "status_code": 200,
  "target_language": "pt-PT",
  "engine": "llm",
  "segments": [
    {
      "speaker": "SPEAKER_00",
      "text": "Ola a todos",
      "start": "0.00",
      "end": "2.50"
    }
  ]
}
```

## Summary

### GET /jobs/{uuid}/summary

Get or generate summary. If not cached, generates new summary.

**Query Parameters:**
- `custom_prompt` (string, optional): Custom summarization prompt

### POST /jobs/{uuid}/summary

Generate summary with custom prompt.

**Request:**
```json
{
  "custom_prompt": "Summarize focusing on action items"
}
```

### PATCH /jobs/{uuid}/summary

Update cached summary.

### DELETE /jobs/{uuid}/summary

Delete cached summary (will be regenerated on next GET).

### GET /projects/{project_uuid}/summaries

How many of the project's transcribed audios have a summary:
`{"total": 10, "summarized": 7, "pending": 2, "failed": 1}`.

### POST /projects/{project_uuid}/summaries

Queue a summary of every transcribed audio without one (202,
`{"queued": 3}`). Saved summaries are kept.

### GET /projects/{project_uuid}/summaries/docx

A Word document with each audio's product number, from, to, date and time and
summary, in the order of the calls, without transcripts.

### PUT /projects/{project_uuid}/controls/order

Put the project's controls in the order given: `{"control_uuids": ["...", "..."]}`
with every control of the project once (204), or 409 if they are not exactly those.

### GET /projects/{project_uuid}/export

The whole project as a ZIP file: audios (as stored, WAV), transcripts (original
and edited), edit history, summaries, translations, call records, cue points,
notes, controls, targets and contacts. `manifest.json` has the SHA-256 of every
other file; the file's name ends with the SHA-256 of the ZIP itself. 409 while
an audio is queued or being processed, or if a file is missing or damaged.

### POST /projects/import

Import an exported project (multipart, field `file`) as a new project of the
caller, with new UUIDs and the retention of the admin panel, counted from now.
Every file is checked against the manifest first; if one was changed, is missing
or was added, the answer is 422 and nothing is stored. Audios that had failed
stay failed (they can be retried). No token is charged.

Response (201): `{"uuid": "...", "name": "...", "audio_count": 12, "sha256": "..."}`,
where `sha256` is that of the ZIP received.

The manifest detects damage and careless changes, but is not a signature:
someone who changes a package on purpose can also rewrite its manifest. To rule
that out, note the ZIP's SHA-256 at export and send it by another channel, then
compare it with the one the import returns.

### GET /jobs/{uuid}/export

One transcribed audio as a ZIP file (users with unlimited tokens, and the
administrator; 403 otherwise): the same as an audio in a project's package, in the
folder `audio/`. If it is in a project, the control and the names of targets and
contacts are not included. 409 if it is not transcribed, or a file is missing or damaged.

### POST /jobs/import

Import an exported transcription (multipart, field `file`) as a new audio of the
caller, a user with unlimited tokens, outside any project. It is deleted once the
audio retention of the admin panel, counted from the import, has passed. Checked and
refused (422) like a project; a project's package is refused here, and the other way
round. Response (201): `{"uuid": "...", "name": "...", "sha256": "..."}`.

## Speakers

### PATCH /jobs/{uuid}/speakers

Update speaker names.

**Request:**
```json
{
  "speaker_names": {
    "SPEAKER_00": "John",
    "SPEAKER_01": "Jane"
  }
}
```

Speakers are only renamed through this endpoint, by the user. There is no
automatic (LLM-based) speaker naming.

## Call Records

The `TranslatedPRI.xml` of an intercepted audio (the product's case, target,
start and end, caller and callee, cells and events). One per audio; only its
owner or the administrator reach it. The file is parsed without a DTD
(`defusedxml`), at most 1 MB, and its root must be `<Produto>`.

### GET /jobs/{uuid}/call-record

The audio's call record, or 404 if it has none:

```json
{
  "source_name": "TranslatedPRI.xml",
  "sha256": "…",
  "imported_by": "ana",
  "imported_at": "2026-11-26T15:00:00Z",
  "history": [],
  "guid_matches_audio": true,
  "data": {
    "attributes": {"Caso": "…", "Hora_de_início": "17-11-2026 20:31:50", "…": "…"},
    "elements": [{"tag": "Etiqueta", "attributes": {"Hora": "…", "Tipo": "Atendida"}}],
    "summary": {"caller": "…", "callee": "…", "start": "…", "end": "…",
                "duration_seconds": 58, "answered_at": "…", "case": "…", "…": "…"}
  }
}
```

`attributes` holds every attribute of `<Produto>`, `elements` every child
element in file order, `summary` the main fields (the duration worked out from
the start and end, `answered_at` from the "Atendida" event). Times are as the
file writes them (no time zone). `guid_matches_audio` says whether the file's
`GUID` names the audio (the audio in `__CLIENT__` is named after it).

### PUT /jobs/{uuid}/call-record

Import the file (multipart field `file`). Returns the record as above; 422 if
the file is not a readable `TranslatedPRI.xml`. Replacing a record keeps the
replaced file's name, SHA-256, importer and time in `history`; the same file
again changes nothing.

### GET /jobs/{uuid}/call-record/file

The file exactly as it was imported (`application/xml`).

## Exports (Synchronous)

> **Note:** Export endpoints use POST requests (not GET) to support optional request body parameters like `generated_on` timestamp. This is a breaking change from v1.0 which used GET requests.

### POST /jobs/{uuid}/exports/pdf

Download summary as PDF (summary + transcript).

**Request (optional):**
```json
{
  "generated_on": "2026-01-17 14:30:00"
}
```

**Response:** PDF file download

### POST /jobs/{uuid}/exports/markdown

Download summary as Markdown (summary + transcript).

**Request (optional):**
```json
{
  "generated_on": "2026-01-17 14:30:00"
}
```

**Response:** Markdown file download

### POST /jobs/{uuid}/exports/transcript/pdf

Download transcript-only PDF (no AI summary).

**Request (optional):**
```json
{
  "generated_on": "2026-01-17 14:30:00"
}
```

**Response:** PDF file download

### POST /jobs/{uuid}/exports/transcript/markdown

Download transcript-only Markdown (no AI summary). `/exports/transcript/docx` takes the
same request and gives a Word document. With `only_lines`, the file has nothing but the
transcript's lines: no call data, date, revision note, audio SHA-256 or Word template.

**Request (optional):**
```json
{
  "generated_on": "2026-01-17 14:30:00",
  "only_lines": false
}
```

**Response:** Markdown file download

## Export Jobs (Asynchronous)

### POST /jobs/{uuid}/exports

Create async export job for large files.

**Request:**
```json
{
  "export_type": "pdf_summary",
  "options": {}
}
```

**Export Types:**
- `pdf_summary`
- `markdown_summary`
- `pdf_transcript`
- `markdown_transcript`

**Response:**
```json
{
  "export_id": "export-uuid",
  "status": "pending"
}
```

### GET /jobs/{uuid}/exports/{export_uuid}

Get export job status.

**Response:**
```json
{
  "id": "export-uuid",
  "status": "completed",
  "progress": 100,
  "file_path": "/exports/file.pdf"
}
```

### GET /jobs/{uuid}/exports/{export_uuid}/download

Download completed export.

### DELETE /jobs/{uuid}/exports/{export_uuid}

Delete export job and file.

## Error Responses

All endpoints return standard error responses:

**400 Bad Request:**
```json
{
  "detail": "Invalid input"
}
```

**404 Not Found:**
```json
{
  "detail": "Job not found"
}
```

**500 Internal Server Error:**
```json
{
  "detail": "Internal server error",
  "error": "Error details"
}
```

## Rate Limiting

Currently no rate limiting is implemented. For production deployments, consider adding nginx rate limiting.

## Authentication

Currently no authentication is required. For multi-user deployments, add an authentication layer via nginx or FastAPI middleware.
