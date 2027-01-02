"""
Jobs router for job CRUD and workflow operations.

This router handles job creation, listing, status, deletion and starting over.
The processing itself is the server-side queue's (services/project_queue.py).
"""
import logging
import os
import uuid as uuid_lib
from datetime import datetime, timezone
from typing import Optional

import aiofiles
import aiofiles.os as aioos
from access import (
    NO_TOKENS_DETAIL,
    Principal,
    authorize_path,
    get_principal,
    require_request_header,
    require_user,
    tokens_available,
)
from config import Settings, get_settings
from database import InsufficientTokensError, update_status
from dependencies import (
    get_admin_repository,
    get_audio_service,
    get_job_repository,
    get_project_repository,
    get_transcript_edit_repository,
    get_user_repository,
)
from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    Request,
    UploadFile,
)
from models import (
    DeleteResponse,
    DiarizationDataResponse,
    JobListResponse,
    JobResponse,
    JobStatusResponse,
    RenameJobRequest,
    RenameResponse,
    RetranscribeRequest,
    TranscriptionDataResponse,
    WorkflowActionResponse,
)
from pydantic import BaseModel
from repositories.admin_repository import AdminRepository
from repositories.job_repository import JobRepository
from repositories.project_repository import RESUMABLE_STATES, ProjectRepository
from repositories.transcript_edit_repository import TranscriptEditRepository
from repositories.user_repository import UserRepository
from runtime_settings import WHISPER_LANGUAGE_CODES
from services.audio_service import AudioService
from services.eta import STEPS_LEFT, eta_fields, job_remaining, load_step_rates
from services.expiry import job_expires_at
from services.gpu_turn import waiting_position
from services.job_files import (
    asr_file_paths,
    audio_path,
    derived_file_paths,
    read_segments,
    remove_files,
    remove_job_files,
    remove_upload,
)
from services.processing_info import processing_info
from services.runtime_settings_service import RuntimeSettingsService
from utils.audio_info import wav_seconds

from api.v1.admin import ExpiryRequest, extend_audio

logger = logging.getLogger(__name__)

router = APIRouter(dependencies=[Depends(require_request_header), Depends(authorize_path)])


@router.post("/jobs", response_model=JobResponse, status_code=202)
async def create_job(  # pylint: disable=too-many-arguments,too-many-positional-arguments
    request: Request,
    file: UploadFile = File(...),
    model: str = Form(None),
    language: str = Form(None),
    # How many people speak, if known: helps diarization (ignored for a call
    # transcribed per channel, whose channels are the speakers).
    num_speakers: Optional[int] = Form(None, ge=2, le=6),
    principal: Principal = Depends(require_user),
    audio_service: AudioService = Depends(get_audio_service),
    job_repo: JobRepository = Depends(get_job_repository),
    users: UserRepository = Depends(get_user_repository),
    settings: Settings = Depends(get_settings)
) -> JobResponse:
    """
    Create new job by uploading audio file.

    Checks for duplicate files using hash comparison.
    Returns immediately with job UUID; the queue processes it.
    """
    job_uuid = str(uuid_lib.uuid4())
    created = False

    # Refuse early rather than after receiving the whole file; the charge
    # below is what actually guarantees the balance.
    account = await users.get(principal.user_uuid)
    if tokens_available(account) < 1:
        raise HTTPException(status_code=402, detail=NO_TOKENS_DETAIL)

    try:
        # Upload and validate file
        file_name, stored_name, file_hash = await audio_service.upload_audio(job_uuid, file)
        file_path = os.path.join(settings.upload_dir, stored_name)

        # Check for duplicate
        existing_job = await audio_service.check_duplicate(file_hash, principal.user_uuid)
        if existing_job:
            logger.info(
                "Duplicate file detected. Returning existing job %s",
                existing_job['uuid']
            )
            return JobResponse(
                uuid=str(existing_job['uuid']),
                file_name=existing_job['file_name'],
                status_code=existing_job['status_code']
            )

        # Convert to WAV if needed
        if not stored_name.endswith(".wav"):
            try:
                await audio_service.convert_to_wav_async(stored_name, f"{job_uuid}.wav")
                file_name = f"{os.path.splitext(file_name)[0]}.wav"
            except Exception as e:
                logger.error("Audio conversion failed: %s", e, exc_info=True)
                raise HTTPException(
                    status_code=500,
                    detail="Audio conversion failed"
                ) from e
            await aiofiles.os.remove(file_path)

        # Create job record, paid with one of the user's tokens
        try:
            await job_repo.create(
                job_uuid, file_name, file_hash, 'uploaded', model, language,
                principal.user_uuid, charge=True, num_speakers=num_speakers,
            )
        except InsufficientTokensError as e:
            raise HTTPException(status_code=402, detail=NO_TOKENS_DETAIL) from e
        created = True
        # Its length, for the estimate of how long it takes to process.
        await job_repo.set_audio_seconds(
            job_uuid, wav_seconds(audio_path(settings, job_uuid))
        )
        _wake_queue(request)
        logger.info("Job %s created successfully with model=%s, language=%s", job_uuid, model, language)

        return JobResponse(
            uuid=job_uuid,
            file_name=file_name,
            status_code=202
        )

    except HTTPException:
        raise
    except Exception as e:
        logger.error("Error creating job: %s", e, exc_info=True)
        try:
            await update_status(job_uuid, 500)
        except Exception as status_error:  # pylint: disable=broad-exception-caught
            logger.error("Failed to update job status during error handling: %s", status_error)
        raise HTTPException(status_code=500, detail="Failed to create job") from e
    finally:
        if not created:
            await remove_upload(settings, job_uuid)


@router.get("/jobs", response_model=JobListResponse)
async def list_jobs(
    limit: int = Query(default=100, le=1000),
    offset: int = Query(default=0, ge=0),
    principal: Principal = Depends(get_principal),
    job_repo: JobRepository = Depends(get_job_repository),
    settings: Settings = Depends(get_settings)
) -> JobListResponse:
    """The caller's jobs (everyone's for the administrator), newest first."""
    try:
        jobs, total = await job_repo.get_all(
            limit, offset, None if principal.is_admin else principal.user_uuid
        )

        jobs_dict = {}
        for job in jobs:
            job_uuid = str(job['uuid'])
            summary_path = settings.summary_path / f"{job_uuid}.txt"
            job['has_summary'] = await aioos.path.exists(str(summary_path))
            jobs_dict[job_uuid] = job

        return JobListResponse(
            jobs=jobs_dict,
            total=total,
            limit=limit,
            offset=offset
        )
    except Exception as e:
        logger.error("Error retrieving job list: %s", e, exc_info=True)
        raise HTTPException(
            status_code=500,
            detail="Internal server error while retrieving job list"
        ) from e


async def _processing_eta(job: dict, runtime) -> dict:
    """How long the audio still takes to process, while it is processed."""
    now = datetime.now(timezone.utc)
    if job.get("workflow_state") not in STEPS_LEFT:
        return eta_fields(None, now)
    return eta_fields(job_remaining(job, await load_step_rates(), runtime, now), now)


@router.get("/jobs/{uuid}", response_model=JobStatusResponse)
async def get_job_status(
    uuid: str,
    request: Request,
    job_repo: JobRepository = Depends(get_job_repository),
    projects: ProjectRepository = Depends(get_project_repository),
    settings: Settings = Depends(get_settings),
) -> JobStatusResponse:
    """Get job status and workflow state."""
    job = await job_repo.get(uuid)
    if not job:
        raise HTTPException(status_code=404, detail=f"Job {uuid} not found")

    runtime = await RuntimeSettingsService(settings).get()

    # In the queue, it waits for the audios ahead of it; once its step has
    # started, for whoever has the graphics card.
    waiting = waiting_position(uuid)
    queue = getattr(request.app.state, "project_queue", None)
    current = queue.current_job if queue else None
    if job.get("workflow_state") in RESUMABLE_STATES and uuid != current:
        order = [other for other in await projects.queue_order() if other != current]
        waiting = order.index(uuid) + 1 if uuid in order else None

    return JobStatusResponse(
        uuid=str(job['uuid']),
        file_name=job['file_name'],
        status_code=job['status_code'],
        status="completed" if job['status_code'] == 200 else "processing",
        workflow_state=job.get('workflow_state', 'uploaded'),
        current_step_progress=job.get('current_step_progress', 0),
        expires_at=job_expires_at(job, runtime.job_retention_hours),
        concluded_at=job.get('concluded_at'),
        concluded_by=job.get('concluded_by'),
        **(await _processing_eta(job, runtime)),
        waiting_position=waiting,
        progress_percentage=job.get('progress_percentage', 0),
        processing_stage=job.get('processing_stage', 'pending'),
        error_message=job.get('error_message')
    )


@router.patch("/jobs/{uuid}", response_model=RenameResponse)
async def rename_job(
    uuid: str,
    request: RenameJobRequest,
    job_repo: JobRepository = Depends(get_job_repository),
    settings: Settings = Depends(get_settings)
) -> RenameResponse:
    """Rename a job's file."""
    job = await job_repo.get(uuid)
    if not job:
        raise HTTPException(status_code=404, detail=f"Job {uuid} not found")

    # Only the displayed name changes: the files on disk are named by the UUID.
    await job_repo.update_file_name(uuid, request.file_name)
    logger.info("Renamed job %s to %s", uuid, request.file_name)

    return RenameResponse(
        uuid=uuid,
        status="success",
        new_name=request.file_name
    )


@router.delete("/jobs/{uuid}", response_model=DeleteResponse)
async def delete_job(
    uuid: str,
    job_repo: JobRepository = Depends(get_job_repository),
    settings: Settings = Depends(get_settings)
) -> DeleteResponse:
    """Delete job and all associated files."""
    file_name = await job_repo.delete(uuid)
    if not file_name:
        raise HTTPException(status_code=404, detail=f"Job {uuid} not found")

    await remove_job_files(settings, uuid)
    logger.info("Deleted job %s and associated files", uuid)

    return DeleteResponse(
        uuid=uuid,
        status="success",
        message="Job deleted successfully"
    )


@router.post("/jobs/{uuid}/retranscribe", response_model=WorkflowActionResponse, status_code=202)
async def retranscribe_job(
    uuid: str,
    body: RetranscribeRequest,
    request: Request,
    principal: Principal = Depends(get_principal),
    job_repo: JobRepository = Depends(get_job_repository),
    edits: TranscriptEditRepository = Depends(get_transcript_edit_repository),
    settings: Settings = Depends(get_settings),
) -> WorkflowActionResponse:
    """Transcribe a completed audio again, in the given language.

    For when the language was detected with low confidence (or wrongly).
    Everything made from the old transcript goes: the transcript and its
    edits, the summary and translations. The audio then starts over
    ("uploaded") in the queue. No new token is charged (and the first one is
    no longer refundable).
    """
    if body.language not in WHISPER_LANGUAGE_CODES:
        raise HTTPException(status_code=400, detail=f"Unsupported language: {body.language}")
    job = await job_repo.get(uuid)
    if not job:
        raise HTTPException(status_code=404, detail=f"Job {uuid} not found")
    before = await read_segments(settings, uuid)
    reset = await job_repo.reset_for_retranscription(uuid, body.language)
    await _restarted(request, settings, job, reset)
    await edits.record(uuid, "retranscription", principal.username, before, [])
    logger.info("Job %s will be transcribed again in %s", uuid, body.language)
    return _restart_response(uuid)


class ConcludedRequest(BaseModel):
    """Mark the transcription as concluded (True) or undo the mark (False)."""

    concluded: bool


@router.put("/jobs/{uuid}/concluded")
async def set_concluded(
    uuid: str,
    body: ConcludedRequest,
    principal: Principal = Depends(get_principal),
    job_repo: JobRepository = Depends(get_job_repository),
) -> dict:
    """Mark a transcribed audio as concluded, or undo it."""
    job = await job_repo.get(uuid)
    if body.concluded and job["workflow_state"] != "completed":
        raise HTTPException(status_code=409, detail="The audio has not been transcribed yet")
    marked = await job_repo.set_concluded(uuid, principal.username if body.concluded else None)
    logger.info("Job %s %s by %s", uuid,
                "marked as concluded" if body.concluded else "no longer concluded",
                principal.username)
    return marked


def _require_privileged(principal: Principal) -> None:
    if not principal.privileged:
        raise HTTPException(status_code=403, detail="Only the administrator can do this")


@router.get("/jobs/{uuid}/processing")
async def get_processing_info(
    uuid: str,
    principal: Principal = Depends(get_principal),
    job_repo: JobRepository = Depends(get_job_repository),
) -> dict:
    """How the audio was processed (administrator, or a user with unlimited tokens)."""
    _require_privileged(principal)
    return processing_info(
        await job_repo.get(uuid),
        await job_repo.get_transcription(uuid),
        await job_repo.get_diarization(uuid),
    )


@router.put("/jobs/{uuid}/expiry")
async def extend_expiry(  # pylint: disable=too-many-arguments,too-many-positional-arguments
    uuid: str,
    body: ExpiryRequest,
    principal: Principal = Depends(get_principal),
    job_repo: JobRepository = Depends(get_job_repository),
    admins: AdminRepository = Depends(get_admin_repository),
    settings: Settings = Depends(get_settings),
) -> dict:
    """Keep the audio until a later date (administrator, or a user with unlimited tokens)."""
    _require_privileged(principal)
    return await extend_audio(uuid, body.expires_at, principal.username, admins, job_repo,
                              settings)


@router.post("/jobs/{uuid}/reprocess", response_model=WorkflowActionResponse, status_code=202)
async def reprocess_job(
    uuid: str,
    request: Request,
    principal: Principal = Depends(get_principal),
    job_repo: JobRepository = Depends(get_job_repository),
    edits: TranscriptEditRepository = Depends(get_transcript_edit_repository),
    settings: Settings = Depends(get_settings),
) -> WorkflowActionResponse:
    """Process a completed audio again from the very start (administrator, or a
    user with unlimited tokens).

    Unlike a re-transcription in another language, nothing of the first run
    is kept: the audio is prepared again (ASR copies and channel analysis),
    and the admin panel's current model and language (or detection) apply.
    What was made from the old transcript goes as on a re-transcription; the
    audio's cue points and the number of speakers given at upload stay. No
    token is charged.
    """
    _require_privileged(principal)
    job = await job_repo.get(uuid)
    if not job:
        raise HTTPException(status_code=404, detail=f"Job {uuid} not found")
    before = await read_segments(settings, uuid)
    reset = await job_repo.reset_for_reprocessing(uuid)
    await _restarted(request, settings, job, reset, asr_file_paths(settings, uuid))
    await edits.record(uuid, "retranscription", principal.username, before, [])
    logger.info("Job %s will be processed again from the start (asked by %s)",
                uuid, principal.username)
    return _restart_response(uuid)


async def _restarted(
    request: Request,
    settings: Settings,
    job: dict,
    reset: bool,
    extra_paths: Optional[list[str]] = None,
) -> None:
    """
    After an audio was put back at the start: refuse if it was not completed,
    delete what was made from its old transcript (and ``extra_paths``), and
    wake the queue.
    """
    if not reset:
        raise HTTPException(
            status_code=409,
            detail="Only an audio whose processing has finished can be transcribed again.",
        )
    uuid = str(job["uuid"])
    await remove_files(
        [*derived_file_paths(settings, uuid),
         *(extra_paths or [])],
        uuid,
    )
    _wake_queue(request)


def _wake_queue(request: Request) -> None:
    queue = getattr(request.app.state, "project_queue", None)
    if queue is not None:
        queue.notify()


def _restart_response(uuid: str) -> WorkflowActionResponse:
    return WorkflowActionResponse(
        uuid=uuid,
        workflow_state="uploaded",
        status_code=202,
        message="Transcription restarted",
    )


# ============================================================================
# Results of each step
# ============================================================================

@router.get("/jobs/{uuid}/transcriptions", response_model=TranscriptionDataResponse)
async def get_transcription_data(
    uuid: str,
    job_repo: JobRepository = Depends(get_job_repository)
) -> TranscriptionDataResponse:
    """Get raw transcription data."""
    job = await job_repo.get(uuid)
    if not job:
        raise HTTPException(status_code=404, detail=f"Job {uuid} not found")

    transcription_data = await job_repo.get_transcription(uuid)
    if not transcription_data:
        raise HTTPException(status_code=404, detail="Transcription data not found")

    return TranscriptionDataResponse(
        uuid=uuid,
        transcription_data=transcription_data,
        workflow_state=job.get('workflow_state', 'unknown')
    )


@router.get("/jobs/{uuid}/diarizations", response_model=DiarizationDataResponse)
async def get_diarization_data(
    uuid: str,
    job_repo: JobRepository = Depends(get_job_repository)
) -> DiarizationDataResponse:
    """Get raw diarization data."""
    job = await job_repo.get(uuid)
    if not job:
        raise HTTPException(status_code=404, detail=f"Job {uuid} not found")

    diarization_data = await job_repo.get_diarization(uuid)
    if not diarization_data:
        raise HTTPException(status_code=404, detail="Diarization data not found")

    return DiarizationDataResponse(
        uuid=uuid,
        diarization_data=diarization_data,
        workflow_state=job.get('workflow_state', 'unknown')
    )

