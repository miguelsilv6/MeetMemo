"""
Audio service for file upload, validation, and conversion.

This service handles audio file uploads, format conversion, duplicate detection,
and file management operations.
"""
import asyncio
import json
import logging
import os
from pathlib import Path
from typing import Optional

import aiofiles
from config import Settings
from fastapi import HTTPException, UploadFile
from repositories.job_repository import JobRepository
from runtime_settings import MIB
from security import sanitize_filename
from utils.asr_audio import (
    CHANNELS,
    asr_audio_path,
    channel_analysis_path,
    channel_asr_path,
    prepare_asr_audio,
    prepare_channel_asr_audio,
)
from utils.file_utils import calculate_file_hash, convert_to_wav

from services.runtime_settings_service import RuntimeSettingsService

logger = logging.getLogger(__name__)


class AudioService:
    """Service for audio file operations."""

    def __init__(
        self,
        settings: Settings,
        job_repo: JobRepository,
        runtime_settings: Optional[RuntimeSettingsService] = None,
    ):
        """
        Initialize AudioService.

        Args:
            settings: Application settings
            job_repo: Job repository for database operations
            runtime_settings: Source of the admin-panel upload limit
        """
        self.settings = settings
        self.job_repo = job_repo
        self.runtime_settings = runtime_settings or RuntimeSettingsService(settings)

    async def max_upload_bytes(self) -> int:
        """The upload size limit set in the admin panel, in bytes."""
        return (await self.runtime_settings.get()).max_upload_mb * MIB

    async def upload_audio(
        self,
        job_uuid: str,
        file: UploadFile
    ) -> tuple[str, str, str]:
        """
        Upload and validate audio file.

        The file is stored as "<job_uuid><ext>", never under the user's name, so
        uploads of different users can never collide on disk.

        Args:
            job_uuid: UUID for the job
            file: Uploaded file

        Returns:
            Tuple of (display filename, stored filename, file_hash)

        Raises:
            HTTPException: If file is invalid or too large
        """
        # Validate file size and collect chunks
        max_bytes = await self.max_upload_bytes()
        file_size = 0
        chunks = []

        chunk = await file.read(8192)
        while chunk:
            file_size += len(chunk)
            if file_size > max_bytes:
                raise HTTPException(
                    status_code=413,
                    detail=f"File too large. Maximum size: {max_bytes // MIB} MB"
                )
            chunks.append(chunk)
            chunk = await file.read(8192)

        # Calculate file hash for duplicate detection
        file_hash = calculate_file_hash(chunks)

        # Sanitize filename
        try:
            safe_filename = sanitize_filename(file.filename)
        except HTTPException:
            # If sanitization fails, use UUID-based filename with original extension
            ext = Path(file.filename).suffix or '.wav'
            safe_filename = f"{job_uuid[:8]}{ext}"

        stored_name = f"{job_uuid}{Path(safe_filename).suffix.lower()}"
        file_path = os.path.join(self.settings.upload_dir, stored_name)

        # Save the file to disk (async)
        async with aiofiles.open(file_path, "wb") as buffer:
            for chunk in chunks:
                await buffer.write(chunk)

        return safe_filename, stored_name, file_hash

    async def convert_to_wav_async(
        self,
        input_filename: str,
        output_filename: str,
    ) -> None:
        """
        Convert audio file to WAV, keeping its channels and sample rate (async wrapper).

        Args:
            input_filename: Input audio filename in upload directory
            output_filename: Output WAV filename in upload directory

        Raises:
            Exception: If conversion fails
        """
        input_path = os.path.join(self.settings.upload_dir, input_filename)
        output_path = os.path.join(self.settings.upload_dir, output_filename)

        # Run conversion in thread pool to avoid blocking event loop
        loop = asyncio.get_event_loop()
        await loop.run_in_executor(None, convert_to_wav, input_path, output_path)

    async def ensure_asr_audio(
        self,
        job_uuid: str,
        source_path: str,
        highpass: bool = True,
        loudnorm: bool = True,
    ) -> str:
        """
        Return the path of the job's ASR-optimized audio, creating it if needed.

        The derivative is created once per job, so diarization reuses the one
        transcription made. Falls back to ``source_path`` if preprocessing
        fails, so a missing or broken ffmpeg degrades accuracy instead of
        failing the whole job.
        """
        asr_path = asr_audio_path(self.settings.upload_dir, job_uuid)
        if os.path.exists(asr_path):
            return asr_path

        loop = asyncio.get_running_loop()
        try:
            await loop.run_in_executor(
                None, prepare_asr_audio, source_path, asr_path, highpass, loudnorm
            )
            return asr_path
        except Exception as e:  # pylint: disable=broad-exception-caught
            stderr = getattr(e, "stderr", b"") or b""
            logger.warning(
                "ASR audio preprocessing failed for job %s, using the original file: %s %s",
                job_uuid,
                e,
                stderr.decode(errors="replace").strip(),
            )
            return source_path

    async def ensure_channel_audio(
        self,
        job_uuid: str,
        source_path: str,
        highpass: bool = True,
        loudnorm: bool = True,
    ) -> Optional[dict]:
        """
        How the job's channels are to be transcribed, preparing one ASR
        derivative per channel when the recording has one speaker per channel.

        Returns the saved decision (``utils.channels.analyze_channels``, with
        ``"paths"`` for a split recording), computed once per job. Returns
        None if it cannot be made, so a problem degrades to the mono path
        instead of failing the job.
        """
        analysis_path = channel_analysis_path(self.settings.upload_dir, job_uuid)
        paths = [channel_asr_path(self.settings.upload_dir, job_uuid, n) for n in range(CHANNELS)]
        if os.path.exists(analysis_path):
            try:
                with open(analysis_path, encoding="utf-8") as f:
                    analysis = json.load(f)
                if analysis.get("mode") != "split" or all(os.path.exists(p) for p in paths):
                    return analysis
            except (OSError, ValueError) as e:
                logger.warning("Unreadable channel analysis for job %s: %s", job_uuid, e)

        loop = asyncio.get_running_loop()
        try:
            analysis = await loop.run_in_executor(
                None, prepare_channel_asr_audio, source_path, paths, analysis_path,
                highpass, loudnorm,
            )
        except Exception as e:  # pylint: disable=broad-exception-caught
            stderr = getattr(e, "stderr", b"") or b""
            logger.warning(
                "Channel analysis failed for job %s, transcribing the mixed audio: %s %s",
                job_uuid,
                e,
                stderr.decode(errors="replace").strip() if isinstance(stderr, bytes) else stderr,
            )
            return None
        logger.info("Channels of job %s: %s (%s)", job_uuid, analysis["mode"], analysis["reason"])
        return analysis

    async def check_duplicate(self, file_hash: str, user_uuid: str) -> Optional[dict]:
        """
        Check if the user already uploaded a file with the same hash.

        Args:
            file_hash: SHA256 file hash
            user_uuid: The uploader

        Returns:
            Existing job data if duplicate found, None otherwise
        """
        return await self.job_repo.find_by_hash(file_hash, user_uuid)

    def validate_audio_type(self, content_type: str) -> bool:
        """
        Validate audio file MIME type.

        Args:
            content_type: File MIME type

        Returns:
            True if valid audio type, False otherwise
        """
        return content_type in self.settings.allowed_audio_types
