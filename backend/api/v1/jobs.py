"""
Jobs router for job CRUD and workflow operations.

This router handles job creation, listing, status, deletion, and workflow step
initiation (transcription, diarization, alignment).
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
from database import InsufficientTokensError, get_export_paths, update_status
from dependencies import (
    get_admin_repository,
    get_alignment_service,
    get_audio_service,
    get_diarization_service,
    get_job_repository,
    get_transcript_edit_repository,
    get_transcription_service,
    get_user_repository,
)
from fastapi import (
    APIRouter,
    BackgroundTasks,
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
from repositories.transcript_edit_repository import TranscriptEditRepository
from repositories.user_repository import UserRepository
from runtime_settings import WHISPER_LANGUAGE_CODES
from services.alignment_service import AlignmentService
from services.audio_service import AudioService
from services.diarization_service import DiarizationService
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
)
from services.pipeline import prepare_audio, resolve_transcription_options
from services.processing_info import processing_info
from services.runtime_settings_service import RuntimeSettingsService
from services.transcription_service import TranscriptionService
from utils.audio_info import wav_seconds

from api.v1.admin import ExpiryRequest, extend_audio

logger = logging.getLogger(__name__)

router = APIRouter(dependencies=[Depends(require_request_header), Depends(authorize_path)])


async def _claim_step(
    job_repo: JobRepository, uuid: str, required_state: str, step_state: str
) -> None:
    """Refuse a step the audio is not ready for, or one already started (409)."""
    if not await job_repo.claim_step(uuid, required_state, step_state):
        raise HTTPException(
            status_code=409,
            detail=f"This step can only start once the audio is {required_state}.",
        )


def _reject_project_job(job: dict) -> None:
    """Project audios are processed by the server-side queue, never step by step."""
    if job.get('project_uuid'):
        raise HTTPException(
            status_code=409,
            detail="This audio belongs to a project and is processed by the project queue.",
        )


@router.post("/jobs", response_model=JobResponse, status_code=202)
async def create_job(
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
    Returns immediately with job UUID.
    """
    job_uuid = str(uuid_lib.uuid4())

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
            # Remove duplicate upload
            if await aiofiles.os.path.exists(file_path):
                await aiofiles.os.remove(file_path)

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
                    detail=f"Audio conversion failed: {str(e)}"
                ) from e
            finally:
                if await aiofiles.os.path.exists(file_path):
                    await aiofiles.os.remove(file_path)

        # Create job record
        # Create job record, paid with one of the user's tokens
        try:
            await job_repo.create(
                job_uuid, file_name, file_hash, 'uploaded', model, language,
                principal.user_uuid, charge=True, num_speakers=num_speakers,
            )
        except InsufficientTokensError as e:
            stored = audio_path(settings, job_uuid)
            if await aiofiles.os.path.exists(stored):
                await aiofiles.os.remove(stored)
            raise HTTPException(status_code=402, detail=NO_TOKENS_DETAIL) from e
        # Its length, for the estimate of how long it takes to process.
        await job_repo.set_audio_seconds(
            job_uuid, wav_seconds(audio_path(settings, job_uuid))
        )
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
    job_repo: JobRepository = Depends(get_job_repository),
    settings: Settings = Depends(get_settings),
) -> JobStatusResponse:
    """Get job status and workflow state."""
    job = await job_repo.get(uuid)
    if not job:
        raise HTTPException(status_code=404, detail=f"Job {uuid} not found")

    runtime = await RuntimeSettingsService(settings).get()

    # Determine available actions based on workflow state
    workflow_state = job.get('workflow_state', 'uploaded')
    available_actions = []

    if workflow_state == 'uploaded':
        available_actions = ['transcribe', 'delete']
    elif workflow_state == 'transcribed':
        available_actions = ['diarize', 'delete']
    elif workflow_state == 'diarized':
        available_actions = ['align', 'delete']
    elif workflow_state == 'completed':
        available_actions = ['export', 'delete']

    return JobStatusResponse(
        uuid=str(job['uuid']),
        file_name=job['file_name'],
        status_code=job['status_code'],
        status="completed" if job['status_code'] == 200 else "processing",
        workflow_state=workflow_state,
        current_step_progress=job.get('current_step_progress', 0),
        available_actions=available_actions,
        expires_at=job_expires_at(job, runtime.job_retention_hours),
        concluded_at=job.get('concluded_at'),
        concluded_by=job.get('concluded_by'),
        **(await _processing_eta(job, runtime)),
        waiting_position=waiting_position(uuid),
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
    export_paths = await get_export_paths(uuid)
    file_name = await job_repo.delete(uuid)
    if not file_name:
        raise HTTPException(status_code=404, detail=f"Job {uuid} not found")

    await remove_job_files(settings, uuid, export_paths)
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
    edits, the summary, translations and exports. The audio then starts over
    ("uploaded"): a single audio is processed step by step by the page as
    after an upload, a project audio by the project queue. No new token is
    charged (and the first one is no longer refundable).
    """
    if body.language not in WHISPER_LANGUAGE_CODES:
        raise HTTPException(status_code=400, detail=f"Unsupported language: {body.language}")
    job = await job_repo.get(uuid)
    if not job:
        raise HTTPException(status_code=404, detail=f"Job {uuid} not found")
    before = await read_segments(settings, uuid)
    export_paths = await job_repo.reset_for_retranscription(uuid, body.language)
    await _restarted(request, settings, job, export_paths)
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
    export_paths = await job_repo.reset_for_reprocessing(uuid)
    await _restarted(request, settings, job, export_paths, asr_file_paths(settings, uuid))
    await edits.record(uuid, "retranscription", principal.username, before, [])
    logger.info("Job %s will be processed again from the start (asked by %s)",
                uuid, principal.username)
    return _restart_response(uuid)


async def _restarted(
    request: Request,
    settings: Settings,
    job: dict,
    export_paths: Optional[list[str]],
    extra_paths: Optional[list[str]] = None,
) -> None:
    """
    After an audio was put back at the start: refuse if it was not completed,
    delete what was made from its old transcript (and ``extra_paths``), and
    wake the project queue for a project audio.
    """
    if export_paths is None:
        raise HTTPException(
            status_code=409,
            detail="Only an audio whose processing has finished can be transcribed again.",
        )
    uuid = str(job["uuid"])
    await remove_files(
        [*derived_file_paths(settings, uuid, export_paths),
         *(extra_paths or [])],
        uuid,
    )
    if job.get("project_uuid"):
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
# Workflow Step Endpoints
# ============================================================================

@router.post("/jobs/{uuid}/transcriptions", response_model=WorkflowActionResponse, status_code=202)
async def start_transcription(  # pylint: disable=too-many-arguments,too-many-positional-arguments
    uuid: str,
    background_tasks: BackgroundTasks,
    model_name: str = Query(default=None),
    language: str = Query(default=None),
    transcription_service: TranscriptionService = Depends(get_transcription_service),
    audio_service: AudioService = Depends(get_audio_service),
    job_repo: JobRepository = Depends(get_job_repository),
    settings: Settings = Depends(get_settings)
) -> WorkflowActionResponse:
    """Start transcription step for uploaded audio file."""
    job = await job_repo.get(uuid)
    if not job:
        raise HTTPException(status_code=404, detail=f"Job {uuid} not found")
    _reject_project_job(job)

    file_path = audio_path(settings, uuid)

    runtime_service = RuntimeSettingsService(settings)
    runtime = await runtime_service.get()

    try:
        effective_model, effective_language = resolve_transcription_options(
            job, runtime, runtime_service.allowed_models(), model_name, language
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e

    async def run() -> None:
        audio_path, channels = await prepare_audio(audio_service, uuid, file_path, runtime)
        await transcription_service.transcribe(
            uuid, audio_path, effective_model, effective_language, runtime, channels
        )

    await _claim_step(job_repo, uuid, "uploaded", "transcribing")
    background_tasks.add_task(run)

    return WorkflowActionResponse(
        uuid=uuid,
        workflow_state="transcribing",
        status_code=202,
        message="Transcription started"
    )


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


@router.post("/jobs/{uuid}/diarizations", response_model=WorkflowActionResponse, status_code=202)
async def start_diarization(
    uuid: str,
    background_tasks: BackgroundTasks,
    diarization_service: DiarizationService = Depends(get_diarization_service),
    audio_service: AudioService = Depends(get_audio_service),
    job_repo: JobRepository = Depends(get_job_repository),
    settings: Settings = Depends(get_settings)
) -> WorkflowActionResponse:
    """Start diarization step for audio file."""
    job = await job_repo.get(uuid)
    if not job:
        raise HTTPException(status_code=404, detail=f"Job {uuid} not found")
    _reject_project_job(job)

    file_path = audio_path(settings, uuid)

    runtime = await RuntimeSettingsService(settings).get()

    async def run() -> None:
        audio_path = await audio_service.ensure_asr_audio(
            uuid, file_path, runtime.audio_highpass, runtime.audio_loudnorm
        )
        await diarization_service.diarize(
            uuid, audio_path, runtime.diarization_model, job.get("num_speakers")
        )

    await _claim_step(job_repo, uuid, "transcribed", "diarizing")
    background_tasks.add_task(run)

    return WorkflowActionResponse(
        uuid=uuid,
        workflow_state="diarizing",
        status_code=202,
        message="Diarization started"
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


@router.post("/jobs/{uuid}/alignments", response_model=WorkflowActionResponse, status_code=202)
async def start_alignment(
    uuid: str,
    background_tasks: BackgroundTasks,
    alignment_service: AlignmentService = Depends(get_alignment_service),
    job_repo: JobRepository = Depends(get_job_repository)
) -> WorkflowActionResponse:
    """Start alignment step to combine transcription and diarization."""
    job = await job_repo.get(uuid)
    if not job:
        raise HTTPException(status_code=404, detail=f"Job {uuid} not found")
    _reject_project_job(job)

    await _claim_step(job_repo, uuid, "diarized", "aligning")
    background_tasks.add_task(alignment_service.align, uuid, uuid)

    return WorkflowActionResponse(
        uuid=uuid,
        workflow_state="aligning",
        status_code=202,
        message="Alignment started"
    )
