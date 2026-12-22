"""Pydantic models for request/response validation."""
# pylint: disable=R0903
from datetime import datetime
from typing import Optional

from pydantic import BaseModel, Field, validator


# Request Models
class SpeakerNameMapping(BaseModel):
    """Model for mapping old speaker names to new ones."""
    mapping: dict[str, str]


# Far more segments than the transcript of any real recording (48 h at one
# every ~9 s): each is sent to the LLM when the transcript is translated.
MAX_TRANSCRIPT_SEGMENTS = 20_000


class TranscriptUpdateRequest(BaseModel):
    """Model for updating transcript content."""
    transcript: list[dict] = Field(max_length=MAX_TRANSCRIPT_SEGMENTS)
    # The version the changes were made on (None: replace whatever is there).
    base_version: Optional[str] = None


# Longest recording a cue point can point into (48 h): any real call fits.
MAX_CUE_POINT_SECONDS = 48 * 3600


class CuePointCreateRequest(BaseModel):
    """A new cue point: an instant of the audio and an optional note."""
    position_seconds: float = Field(..., ge=0, le=MAX_CUE_POINT_SECONDS, allow_inf_nan=False)
    note: str = Field("", max_length=500)


class CuePointUpdateRequest(BaseModel):
    """A cue point's new note."""
    note: str = Field(..., max_length=500)


class CuePoint(BaseModel):
    """A marked instant of an audio, with who marked it and when."""
    id: int
    position_seconds: float
    note: str
    created_by: Optional[str] = None
    created_at: datetime
    updated_at: datetime


class SummarizeRequest(BaseModel):
    """Model for summarization requests with optional custom prompts."""
    custom_prompt: Optional[str] = None
    system_prompt: Optional[str] = None
    # Make a new summary even if one is cached (custom prompts always do).
    regenerate: bool = False


class LlmTaskInfo(BaseModel):
    """A background summary or translation task, as the page polls it."""
    id: int
    kind: str
    status: str
    progress_done: int = 0
    progress_total: int = 0
    # How many tasks run before this one (queued tasks only).
    queue_position: Optional[int] = None
    error_code: Optional[str] = None
    error: Optional[str] = None
    # While queued or running: seconds left and when it should be done (None
    # until this server has the timings to tell; see services/eta.py).
    eta_seconds: Optional[int] = None
    eta_at: Optional[datetime] = None


class UpdateSummaryRequest(BaseModel):
    """Model for updating cached summary content."""
    summary: str = Field(..., min_length=1)


class TranslateRequest(BaseModel):
    """Model for transcript translation requests.

    Translation always targets European Portuguese; the field is kept so
    existing clients that send it keep working.
    """
    target_language: str = Field("pt", pattern="^pt$")
    # Range of segments to translate. Clients translate long transcripts in
    # blocks so each request stays inside the LLM and proxy timeouts; without
    # a limit, everything from `start` on is translated in one request.
    start: int = Field(0, ge=0)
    limit: Optional[int] = Field(None, ge=1, le=100)


class RetranscribeRequest(BaseModel):
    """The language to transcribe an audio in again (a Whisper language code)."""
    language: str = Field(..., min_length=2, max_length=10)


class RenameJobRequest(BaseModel):
    """Model for renaming a job."""
    file_name: str = Field(..., min_length=1, max_length=255)

    @validator('file_name')
    def validate_filename(cls, v):  # pylint: disable=no-self-argument
        """
        Only the name shown changes (the files on disk are named by the UUID),
        so any text goes: no extension needed. Line breaks and other control
        characters become spaces.
        """
        name = " ".join("".join(c if c.isprintable() else " " for c in v).split())
        if not name:
            raise ValueError("The name cannot be empty")
        return name


class ExportRequest(BaseModel):
    """Model for export requests with optional timestamp."""
    generated_on: Optional[str] = None
    # Transcript exports: nothing but the lines (no call data, date, notes or Word template).
    only_lines: bool = False


class CreateExportRequest(BaseModel):
    """Model for creating export jobs."""
    export_type: str = Field(..., pattern="^markdown$")

    class Config:
        """Pydantic configuration for CreateExportRequest."""
        json_schema_extra = {
            "example": {
                "export_type": "markdown"
            }
        }


# Response Models
class TranscriptSegment(BaseModel):
    """Model for a single transcript segment."""
    speaker: str
    text: str
    start: str
    end: str
    low_confidence: bool = False


class JobResponse(BaseModel):
    """Model for job information."""
    uuid: str
    file_name: str
    status_code: int

    class Config:
        """Pydantic configuration for JobResponse."""
        json_schema_extra = {
            "example": {
                "uuid": "550e8400-e29b-41d4-a716-446655440000",
                "file_name": "meeting-recording.wav",
                "status_code": 200
            }
        }


class JobStatusResponse(BaseModel):
    """Model for job status information with workflow state."""
    uuid: str
    file_name: str
    status_code: int
    status: str
    workflow_state: Optional[str] = "uploaded"
    current_step_progress: Optional[int] = 0
    available_actions: Optional[list[str]] = []
    # When an audio outside a project is deleted (None in a project: it lives
    # until its project expires).
    expires_at: Optional[datetime] = None
    # While it is processed: seconds left and when it should be done (None
    # until this server has the timings to tell; see services/eta.py).
    eta_seconds: Optional[int] = None
    eta_at: Optional[datetime] = None
    # Its place among the audios waiting for the GPU (None: not waiting).
    waiting_position: Optional[int] = None
    # When and by whom the transcription was marked as concluded (None: not).
    concluded_at: Optional[datetime] = None
    concluded_by: Optional[str] = None

    # Legacy fields (for backwards compatibility)
    progress_percentage: Optional[int] = 0
    processing_stage: Optional[str] = "pending"
    error_message: Optional[str] = None

    class Config:
        """Pydantic configuration for JobStatusResponse."""
        json_schema_extra = {
            "example": {
                "uuid": "550e8400-e29b-41d4-a716-446655440000",
                "file_name": "meeting-recording.wav",
                "status_code": 200,
                "status": "completed",
                "workflow_state": "completed",
                "current_step_progress": 100,
                "available_actions": ["export", "delete"],
                "progress_percentage": 100,
                "processing_stage": "completed",
                "error_message": None
            }
        }


class FileNameResponse(BaseModel):
    """Model for file name response."""
    uuid: str
    file_name: str


class TranscriptResponse(BaseModel):
    """Model for transcript response."""
    uuid: str
    status: str
    full_transcript: str
    file_name: str
    status_code: int
    is_edited: bool
    # Sent back when saving, to notice changes made meanwhile elsewhere.
    version: Optional[str] = None
    language: Optional[str] = None
    language_probability: Optional[float] = None
    # How the language was found: candidates, per-window results and flags
    # (utils.language_detection), or {"forced": true} when it was given.
    language_detection: Optional[dict] = None


class SummaryResponse(BaseModel):
    """Model for summary response."""
    uuid: str
    file_name: str
    # "cached" (the summary is here) or the task's state: "queued",
    # "running", "error", or "none" when there is neither.
    status: str
    status_code: int
    summary: Optional[str] = None
    # The latest summary task, while one is under way or when it failed.
    task: Optional[LlmTaskInfo] = None


class DeleteResponse(BaseModel):
    """Model for delete operation response."""
    uuid: str
    status: str
    message: str


class RenameResponse(BaseModel):
    """Model for rename operation response."""
    uuid: str
    status: str
    new_name: str


class TranslateResponse(BaseModel):
    """Model for transcript translation response."""
    uuid: str
    # "original" (already Portuguese) or "cached" with the segments, else the
    # task's state: "queued", "running", "error", or "none".
    status: str
    status_code: int
    target_language: str
    # The engine that translated (or is translating): "llm" or "nllb".
    engine: str = "llm"
    # The translated segments for the requested range, starting at `start`,
    # out of `total` segments in the transcript (empty until translated).
    segments: list[dict] = []
    start: int = 0
    total: int = 0
    task: Optional[LlmTaskInfo] = None


class SpeakerUpdateResponse(BaseModel):
    """Model for speaker update response."""
    uuid: str
    status: str
    message: str
    transcript: list[dict]
    previous_version: str
    version: str


class JobListResponse(BaseModel):
    """Model for paginated job list."""
    jobs: dict[str, dict]
    total: int
    limit: int
    offset: int


class ExportJobResponse(BaseModel):
    """Model for export job creation response."""
    export_uuid: str
    job_uuid: str
    export_type: str
    status_code: int

    class Config:
        """Pydantic configuration for ExportJobResponse."""
        json_schema_extra = {
            "example": {
                "export_uuid": "650e8400-e29b-41d4-a716-446655440001",
                "job_uuid": "550e8400-e29b-41d4-a716-446655440000",
                "export_type": "markdown",
                "status_code": 202
            }
        }


class ExportJobStatusResponse(BaseModel):
    """Model for export job status."""
    uuid: str
    job_uuid: str
    export_type: str
    status_code: int
    progress_percentage: int
    error_message: Optional[str] = None
    download_url: Optional[str] = None

    class Config:
        """Pydantic configuration for ExportJobStatusResponse."""
        json_schema_extra = {
            "example": {
                "uuid": "650e8400-e29b-41d4-a716-446655440001",
                "job_uuid": "550e8400-e29b-41d4-a716-446655440000",
                "export_type": "markdown",
                "status_code": 200,
                "progress_percentage": 100,
                "error_message": None,
                "download_url": (
                    "/api/v1/jobs/550e8400-e29b-41d4-a716-446655440000/"
                    "exports/650e8400-e29b-41d4-a716-446655440001/download"
                )
            }
        }


class ErrorResponse(BaseModel):
    """Model for error responses."""
    detail: str
    status_code: Optional[int] = None

    class Config:
        """Pydantic configuration for ErrorResponse."""
        json_schema_extra = {
            "example": {
                "detail": "Resource not found",
                "status_code": 404
            }
        }


# Workflow-specific Response Models
class WorkflowActionResponse(BaseModel):
    """Model for workflow action responses (transcribe, diarize, align)."""
    uuid: str
    workflow_state: str
    status_code: int
    message: str

    class Config:
        """Pydantic configuration for WorkflowActionResponse."""
        json_schema_extra = {
            "example": {
                "uuid": "550e8400-e29b-41d4-a716-446655440000",
                "workflow_state": "transcribing",
                "status_code": 202,
                "message": "Transcription started"
            }
        }


class TranscriptionDataResponse(BaseModel):
    """Model for raw transcription data response."""
    uuid: str
    transcription_data: dict
    workflow_state: str

    class Config:
        """Pydantic configuration for TranscriptionDataResponse."""
        json_schema_extra = {
            "example": {
                "uuid": "550e8400-e29b-41d4-a716-446655440000",
                "transcription_data": {"text": "Meeting transcript...", "segments": []},
                "workflow_state": "transcribed"
            }
        }


class DiarizationDataResponse(BaseModel):
    """Model for raw diarization data response."""
    uuid: str
    diarization_data: dict
    workflow_state: str

    class Config:
        """Pydantic configuration for DiarizationDataResponse."""
        json_schema_extra = {
            "example": {
                "uuid": "550e8400-e29b-41d4-a716-446655440000",
                "diarization_data": {"speakers": []},
                "workflow_state": "diarized"
            }
        }
