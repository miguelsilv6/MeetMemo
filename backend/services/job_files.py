"""
Every file a job leaves on disk, so that deleting a job removes all of it.

Every file of a job is named by its UUID (audio, ASR copies, transcripts,
translations, summary), never by the file name the user gave, so one user's
audio can never be stored under another's name.
"""
import asyncio
import glob
import hashlib
import json
import logging
import os
from collections import Counter
from collections.abc import Iterable

import aiofiles
import aiofiles.os
from config import Settings
from utils.asr_audio import (
    CHANNELS,
    asr_audio_path,
    channel_analysis_path,
    channel_asr_path,
)
from utils.transcript_diff import change_count, revision_note, transcript_changes

logger = logging.getLogger(__name__)

# Held while a transcript is read, checked and written again, so two saves
# never both start from the same version (one process serves the API).
transcript_lock = asyncio.Lock()


async def read_segments(settings: Settings, job_uuid: str, edited: bool = True) -> list[dict]:
    """
    The transcript's segments: as it is now (the edited copy if there is one)
    or, with ``edited=False``, as transcribed. Empty if there is none.
    """
    paths = [os.path.join(settings.transcript_dir, f"{job_uuid}.json")]
    if edited:
        paths.insert(0, os.path.join(settings.transcript_edited_dir, f"{job_uuid}.json"))
    for path in paths:
        if await aiofiles.os.path.exists(path):
            async with aiofiles.open(path, "r", encoding="utf-8") as f:
                text = await f.read()
            return parse_segments(job_uuid, text)
    return []


def parse_segments(job_uuid: str, text: str) -> list[dict]:
    """The segments in a transcript file's text (none if it is damaged)."""
    try:
        segments = json.loads(text)
    except ValueError:
        # A damaged transcript must not block a re-transcription that replaces it.
        logger.warning("Transcript of %s is not valid JSON", job_uuid)
        return []
    return segments if isinstance(segments, list) else []


def transcript_version(segments: list[dict]) -> str:
    """What identifies this content of a transcript: it changes with any edit."""
    return hashlib.sha256(json.dumps(segments).encode()).hexdigest()


async def write_segments(settings: Settings, job_uuid: str, segments: list[dict]) -> None:
    """Write the edited copy whole or not at all (a full disk keeps the earlier one)."""
    os.makedirs(settings.transcript_edited_dir, exist_ok=True)
    path = os.path.join(settings.transcript_edited_dir, f"{job_uuid}.json")
    async with aiofiles.open(f"{path}.tmp", "w", encoding="utf-8") as f:
        await f.write(json.dumps(segments, indent=4))
    os.replace(f"{path}.tmp", path)


# What exported documents say of a summary made before the transcript's last change.
SUMMARY_OUTDATED_NOTE = "Nota: este resumo é anterior à última alteração da transcrição."


def mark_summary_outdated(settings: Settings, job_uuid: str) -> None:
    """
    Note that the transcript was changed after its summary was made. The mark
    is the file's date, set to 1970: a new or edited summary clears it.
    """
    try:
        os.utime(os.path.join(settings.summary_dir, f"{job_uuid}.txt"), (0, 0))
    except FileNotFoundError:
        pass


def summary_outdated(settings: Settings, job_uuid: str) -> bool:
    """Whether the transcript was changed after its summary was made (or last edited)."""
    try:
        return os.path.getmtime(os.path.join(settings.summary_dir, f"{job_uuid}.txt")) == 0
    except FileNotFoundError:
        return False


async def revision_of(settings: Settings, job_uuid: str) -> str:
    """The exported documents' note on how far the transcript was changed by hand."""
    changes = transcript_changes(
        await read_segments(settings, job_uuid, edited=False),
        await read_segments(settings, job_uuid),
    )
    return revision_note(change_count(changes))


def translation_files(translation_dir: str, base_name: str) -> list[str]:
    """Cached translations of a transcript (complete and partial, any target and engine)."""
    if not base_name or not os.path.isdir(translation_dir):
        return []
    prefix = f"{base_name}."
    matches = []
    for entry in os.listdir(translation_dir):
        if not (entry.startswith(prefix) and entry.endswith(".json")):
            continue
        # "<base>.<target>[.nllb][.partial].json" (".nllb": translated by
        # NLLB-200); a further dot means the file belongs to another audio,
        # e.g. "<base>.v2.pt-PT.json" to "<base>.v2"; and the caches of "<base>"
        # ("<base>.pt-PT.nllb.json", "<base>.pt-PT.partial.json") are never
        # targets "nllb" or "partial" of an audio "<base>.pt-PT".
        name = entry[len(prefix):-len(".json")].removesuffix(".partial")
        target = name.removesuffix(".nllb")
        if target and "." not in target and name not in ("nllb", "partial"):
            matches.append(os.path.join(translation_dir, entry))
    return matches


def audio_path(settings: Settings, job_uuid: str) -> str:
    """The job's audio (always WAV, converted at upload)."""
    return os.path.join(settings.upload_dir, f"{job_uuid}.wav")


def derived_file_paths(
    settings: Settings,
    job_uuid: str,
) -> list[str]:
    """
    Paths of what was made from the audio's transcript (existing or not):
    transcripts, summary and translations. The audio itself and its ASR copy are not among them.
    """
    job_uuid = str(job_uuid)
    return [
        os.path.join(settings.summary_dir, f"{job_uuid}.txt"),
        os.path.join(settings.transcript_dir, f"{job_uuid}.json"),
        os.path.join(settings.transcript_edited_dir, f"{job_uuid}.json"),
        os.path.join(settings.transcript_edited_dir, f"{job_uuid}.json.tmp"),
        *translation_files(settings.translation_dir, job_uuid),
    ]


async def remove_files(paths: Iterable[str], job_uuid: str) -> list[str]:
    """Delete the files that exist, logging (not raising) individual failures."""
    removed = []
    for path in paths:
        try:
            if await aiofiles.os.path.exists(path):
                await aiofiles.os.remove(path)
                removed.append(path)
        except OSError as e:
            logger.error("Failed to delete %s of job %s: %s", path, job_uuid, e)
    return removed


def asr_file_paths(settings: Settings, job_uuid: str) -> list[str]:
    """
    Paths of the audio's ASR copies (existing or not): the 16 kHz copy, the
    channel analysis and each channel's copy. Deleting them makes the next
    transcription prepare the audio again, with the settings in effect then.
    """
    return [
        asr_audio_path(settings.upload_dir, str(job_uuid)),
        channel_analysis_path(settings.upload_dir, str(job_uuid)),
        *(channel_asr_path(settings.upload_dir, str(job_uuid), n) for n in range(CHANNELS)),
    ]


def job_file_paths(
    settings: Settings,
    job_uuid: str,
) -> list[str]:
    """Paths of every file the job may have created (existing or not)."""
    return [
        audio_path(settings, job_uuid),
        *asr_file_paths(settings, job_uuid),
        *derived_file_paths(settings, job_uuid),
    ]


async def remove_job_files(
    settings: Settings,
    job_uuid: str,
) -> list[str]:
    """
    Delete every file of a job, logging (not raising) individual failures.

    Returns:
        The paths that were deleted.
    """
    return await remove_files(job_file_paths(settings, job_uuid), job_uuid)


async def remove_upload(settings: Settings, job_uuid: str) -> None:
    """Delete what an upload that never became an audio left, in any format."""
    await remove_files(
        glob.glob(os.path.join(settings.upload_dir, f"{job_uuid}.*")), job_uuid
    )


def rename_legacy_files(settings: Settings, jobs: Iterable[dict]) -> int:
    """
    Give the files of audios stored before files were named by UUID (under
    the name the user gave) their UUID names. Safe to run at every startup:
    an audio whose UUID-named file exists is skipped.

    Audios that claim the same name (the collision this naming replaced)
    are left alone and logged: their files cannot be told apart, and giving
    them to either audio could hand one user's audio to another.

    Returns:
        How many audios were moved.
    """
    jobs = [j for j in jobs if j["file_name"]
            and not os.path.exists(audio_path(settings, str(j["uuid"])))]
    claims = Counter(os.path.splitext(j["file_name"])[0] for j in jobs)
    moved = 0
    for job in jobs:
        job_uuid, name = str(job["uuid"]), job["file_name"]
        base = os.path.splitext(name)[0]
        source = os.path.join(settings.upload_dir, name)
        if claims[base] > 1 or os.path.basename(name) != name or not os.path.isfile(source):
            logger.warning(
                "Audio %s: its file %r was not given its UUID name (%s)", job_uuid, name,
                "shared with another audio" if claims[base] > 1 else "missing",
            )
            continue
        pairs = [(source, audio_path(settings, job_uuid))]
        for directory in (settings.transcript_dir, settings.transcript_edited_dir):
            pairs.append((os.path.join(directory, f"{base}.json"),
                          os.path.join(directory, f"{job_uuid}.json")))
        for path in translation_files(settings.translation_dir, base):
            suffix = os.path.basename(path)[len(base):]
            pairs.append((path, os.path.join(settings.translation_dir, job_uuid + suffix)))
        for old, new in pairs:
            if os.path.isfile(old) and not os.path.exists(new):
                os.replace(old, new)
        moved += 1
    if moved:
        logger.info("Gave the files of %d audio(s) their UUID names", moved)
    return moved
