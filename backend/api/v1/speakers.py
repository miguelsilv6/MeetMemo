"""
Speakers router for speaker management operations.

This router handles speaker name updates. Speakers are only ever renamed by
the user; nothing assigns names automatically.
"""
import logging

from access import (
    Principal,
    authorize_path,
    get_principal,
    require_editable,
    require_request_header,
)
from config import Settings, get_settings
from dependencies import (
    get_job_repository,
    get_speaker_service,
    get_summary_service,
    get_transcript_edit_repository,
)
from fastapi import APIRouter, Depends, HTTPException
from models import SpeakerNameMapping, SpeakerUpdateResponse
from repositories.job_repository import JobRepository
from repositories.transcript_edit_repository import TranscriptEditRepository
from services.job_files import read_segments, transcript_lock, transcript_version
from services.speaker_service import SpeakerService, rename_channel_speakers
from services.summary_service import SummaryService

logger = logging.getLogger(__name__)

router = APIRouter(dependencies=[Depends(require_request_header), Depends(authorize_path)])


@router.patch("/jobs/{uuid}/speakers", response_model=SpeakerUpdateResponse)
async def update_speakers(  # pylint: disable=too-many-arguments,too-many-positional-arguments
    uuid: str,
    speaker_map: SpeakerNameMapping,
    principal: Principal = Depends(get_principal),
    job_repo: JobRepository = Depends(get_job_repository),
    edits: TranscriptEditRepository = Depends(get_transcript_edit_repository),
    speaker_service: SpeakerService = Depends(get_speaker_service),
    summary_service: SummaryService = Depends(get_summary_service),
    settings: Settings = Depends(get_settings),
) -> SpeakerUpdateResponse:
    """Update speaker names in transcript."""
    try:
        async with transcript_lock:
            job = await job_repo.get(uuid)
            if not job:
                raise HTTPException(status_code=404, detail=f"Job {uuid} not found")
            require_editable(job)

            # Update speaker names, then record the rename in the edit history
            before = await read_segments(settings, uuid)
            updated_transcript = await speaker_service.update_speaker_names(
                uuid,
                uuid,
                speaker_map.mapping
            )
            await edits.record(uuid, "speakers", principal.username, before, updated_transcript)

        # The channels of a call transcribed per channel show the new names too.
        transcription_data = await job_repo.get_transcription(uuid)
        if rename_channel_speakers(transcription_data, speaker_map.mapping):
            await job_repo.save_transcription(uuid, transcription_data)

        # Invalidate cached summary
        await summary_service.delete_summary(uuid)
        logger.info("Updated speakers for %s, summary cache invalidated", uuid)

        return SpeakerUpdateResponse(
            uuid=uuid,
            status="success",
            message="Speaker names updated successfully",
            transcript=updated_transcript,
            previous_version=transcript_version(before),
            version=transcript_version(updated_transcript),
        )

    except HTTPException:
        raise
    except Exception as e:
        logger.error("Error updating speakers for job %s: %s", uuid, e, exc_info=True)
        raise HTTPException(
            status_code=500,
            detail="Internal server error while updating speaker names"
        ) from e
