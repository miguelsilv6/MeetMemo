"""
Diarization service: PyAnnote pipelines or NVIDIA Nemotron 3 Diarization.

This service handles model loading, caching, and speaker diarization
processing with progress tracking. The model is the one the admin panel
selects (runtime setting diarization_model), loaded on first use.
"""
import asyncio
import gc
import logging
import threading
from typing import Optional

import torch
import torchaudio
from config import Settings
from database import update_error
from pyannote.audio import Pipeline
from repositories.job_repository import JobRepository
from runtime_settings import NEMOTRON_DIARIZATION
from utils.channels import channel_diarization

from services.gpu_turn import gpu_turn
from services.nemotron_diarizer import NemotronDiarizer

logger = logging.getLogger(__name__)

# One loaded model per process. A service instance is created per request,
# so a per-instance cache would reload the model from disk for every audio.
# Switching models (admin panel) loads the new one first and only then frees
# the old one, so a model that cannot be loaded leaves the current one in place.
_pipeline_lock = threading.Lock()
# pylint: disable-next=invalid-name
_loaded_pipeline: tuple[str, Pipeline | NemotronDiarizer] | None = None


# Share of the graphics card's memory left free: a full card makes every program
# using it (the desktop and the browser of that machine included) stall or fail.
FREE_MEMORY_SHARE = 0.1


def limit_video_memory(card: int) -> None:
    """
    Cap what torch may take of the card, from what is free right now (the rest
    is other models' and programs'). At the cap torch first reuses the memory
    it kept, instead of taking more until the card is full.
    """
    free, total = torch.cuda.mem_get_info(card)
    available = free + torch.cuda.memory_reserved(card)
    # On a card already almost full, half of what is left rather than nothing.
    limit = max(available - FREE_MEMORY_SHARE * total, available / 2)
    torch.cuda.set_per_process_memory_fraction(limit / total, card)
    logger.info("Diarization may use up to %.1f of the card's %.1f GB",
                limit / 1024**3, total / 1024**3)


class DiarizationModelError(Exception):
    """The diarization model could not be loaded."""


class DiarizationService:
    """Service for speaker diarization (PyAnnote or Nemotron 3 Diarization)."""

    def __init__(self, settings: Settings, job_repo: JobRepository):
        """
        Initialize DiarizationService.

        Args:
            settings: Application settings
            job_repo: Job repository for database operations
        """
        self.settings = settings
        self.job_repo = job_repo

    def get_pipeline(self, model_name: Optional[str] = None) -> Pipeline | NemotronDiarizer:
        """
        Get the process-wide diarization model ``model_name`` (the env's
        PYANNOTE_MODEL_NAME when None): a PyAnnote pipeline, or the Nemotron 3
        Diarization model. Loads it if needed. Blocking.

        Raises:
            DiarizationModelError: The model could not be loaded (e.g. the
                gated model's conditions were not accepted on Hugging Face).
        """
        global _loaded_pipeline  # pylint: disable=global-statement
        model_name = model_name or self.settings.pyannote_model_name
        with _pipeline_lock:
            if _loaded_pipeline is not None and _loaded_pipeline[0] == model_name:
                return _loaded_pipeline[1]

            logger.info("Loading speaker diarization model %s", model_name)
            try:
                if model_name == NEMOTRON_DIARIZATION:
                    pipeline = NemotronDiarizer.load(
                        model_name, self.settings.hf_token, torch.device(self.settings.device)
                    )
                else:
                    pipeline = Pipeline.from_pretrained(model_name, token=self.settings.hf_token)
                    if pipeline is None:
                        raise RuntimeError("no access to the model")
                    pipeline = pipeline.to(torch.device(self.settings.device))
            except Exception as e:  # pylint: disable=broad-exception-caught
                if model_name == NEMOTRON_DIARIZATION:
                    hint = (
                        "Check that the server can download it from Hugging Face "
                        f"(https://huggingface.co/{model_name}) and that the installed "
                        "transformers is 5.18 or newer, or choose another diarization "
                        "model in the admin panel."
                    )
                else:
                    hint = (
                        "Accept its conditions on Hugging Face "
                        f"(https://huggingface.co/{model_name}) with the account of HF_TOKEN, "
                        "or choose another diarization model in the admin panel."
                    )
                raise DiarizationModelError(
                    f"Could not load the diarization model {model_name}: {e}. {hint}"
                ) from e

            previous, _loaded_pipeline = _loaded_pipeline, (model_name, pipeline)
            if previous is not None:
                logger.info("Releasing diarization model %s", previous[0])
                del previous
                gc.collect()
                if torch.cuda.is_available():
                    torch.cuda.empty_cache()
            logger.info(
                "Diarization model %s loaded successfully on %s (%d torch CPU threads)",
                model_name,
                self.settings.device,
                torch.get_num_threads(),
            )
            return pipeline

    async def diarize(
        self,
        job_uuid: str,
        file_path: str,
        model_name: Optional[str] = None,
        num_speakers: Optional[int] = None,
    ) -> dict:
        """
        Perform speaker diarization with progress tracking.

        Args:
            job_uuid: Job UUID
            file_path: Path to audio file
            model_name: The pyannote pipeline (the admin panel's choice);
                None for the env's PYANNOTE_MODEL_NAME
            num_speakers: How many people speak, if the uploader said

        Returns:
            Diarization data dict with speaker segments

        Raises:
            Exception: If diarization fails
        """
        async with gpu_turn(job_uuid):
            try:
                model_name = model_name or self.settings.pyannote_model_name
                transcription = await self.job_repo.get_transcription(job_uuid)
                split = bool(transcription and transcription.get("channel_mode") == "split")
                # Taken from the channels, this step takes no time at all: its
                # timing is kept apart from pyannote's.
                await self.job_repo.update_workflow_state(
                    job_uuid, 'diarizing', 0, "split" if split else model_name
                )
                logger.info("Starting diarization for job %s", job_uuid)

                if split:
                    # One speaker per channel: the channels are the diarization,
                    # with no pyannote guesswork.
                    diarization_data = channel_diarization(transcription)
                    logger.info("Diarization of job %s taken from its channels", job_uuid)
                else:
                    # Diarize audio - run in executor to avoid blocking event loop.
                    # Loading the pipeline (a download the first time), torchaudio.load
                    # and the pipeline are all blocking; bundle them together so none
                    # runs on the event loop thread. Passing the waveform dict
                    # bypasses torchcodec, which fails on CUDA 12.8.
                    await self.job_repo.update_step_progress(job_uuid, 10)
                    loop = asyncio.get_event_loop()
                    # The number of speakers, when the uploader gave it, keeps
                    # pyannote from splitting one voice into two (or merging two).
                    options = {"num_speakers": num_speakers} if num_speakers else {}

                    def _load_and_diarize() -> list[tuple[float, float, str]]:
                        try:
                            if self.settings.device != "cpu":
                                limit_video_memory(
                                    int(self.settings.device.partition(":")[2] or 0)
                                )
                            pipeline = self.get_pipeline(model_name)
                            waveform, sample_rate = torchaudio.load(file_path)
                            if isinstance(pipeline, NemotronDiarizer):
                                # No setting for the number of speakers: it decides.
                                return pipeline.diarize(waveform, sample_rate)
                            diarization = pipeline(
                                {"waveform": waveform, "sample_rate": sample_rate}, **options
                            )
                            # pyannote 4.x returns a DiarizeOutput; itertracks is on
                            # the inner Annotation
                            return [
                                (turn.start, turn.end, speaker)
                                for turn, _, speaker in
                                diarization.speaker_diarization.itertracks(yield_label=True)
                            ]
                        finally:
                            # torch keeps the video memory it used for itself, and
                            # the transcription (CTranslate2) would run out of it.
                            if torch.cuda.is_available():
                                torch.cuda.empty_cache()
                    turns = await loop.run_in_executor(None, _load_and_diarize)

                    await self.job_repo.update_step_progress(job_uuid, 90)
                    logger.info("Diarization complete for job %s", job_uuid)

                    # Serializable format. The model is kept with the result, so
                    # it is known which model made each diarization.
                    diarization_data = {
                        "model": model_name,
                        "segments": [
                            {"start": start, "end": end, "speaker": speaker}
                            for start, end, speaker in turns
                        ],
                    }

                # Save diarization data to database
                await self.job_repo.save_diarization(job_uuid, diarization_data)

                # Update state to diarized
                await self.job_repo.update_step_progress(job_uuid, 100)
                await self.job_repo.update_workflow_state(job_uuid, 'diarized', 100)
                logger.info("Diarization step completed for job %s", job_uuid)

                return diarization_data

            except Exception as e:
                error_msg = str(e)
                logger.error(
                    "Diarization failed for job %s: %s",
                    job_uuid,
                    error_msg,
                    exc_info=True
                )
                await update_error(job_uuid, f"Diarization failed: {error_msg}")
                await self.job_repo.update_workflow_state(job_uuid, 'error', 0)
                raise
