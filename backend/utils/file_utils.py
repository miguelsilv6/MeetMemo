"""
File operation utilities.

This module provides utilities for file handling and audio conversion.
"""
import os
import subprocess

import aiofiles
import aiofiles.os


def convert_to_wav(input_path: str, output_path: str) -> None:
    """
    Convert an audio file to WAV, keeping its channels and sample rate.

    The WAV is the recording users listen to and inspect (per channel, too),
    so nothing is downmixed or resampled here. Transcription and diarization
    work on a separate 16 kHz mono derivative (see ``utils.asr_audio``).

    Args:
        input_path: Path to input audio file
        output_path: Path to output WAV file

    Raises:
        subprocess.CalledProcessError: If the file is not audio ffmpeg can read.

    Example:
        >>> convert_to_wav("/tmp/call.mp3", "/tmp/call.wav")
    """
    # Recordings of more than 16 bits (FLAC, ALAC) keep their depth: the source is deleted.
    depth = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "a:0",
         "-show_entries", "stream=bits_per_raw_sample", "-of", "csv=p=0", input_path],
        check=True, capture_output=True, text=True,
    ).stdout.strip().strip(",")
    codec = "pcm_s24le" if depth.isdigit() and int(depth) > 16 else "pcm_s16le"
    # File to file: a long recording is never whole in memory.
    subprocess.run(
        ["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
         "-i", input_path, "-map", "0:a:0", "-c:a", codec, output_path],
        check=True, capture_output=True,
    )


async def get_transcript_path(
    base_name: str,
    transcript_dir: str,
    transcript_edited_dir: str
) -> str:
    """
    Get the path to the transcript file, preferring the edited version.

    Args:
        base_name: Base filename without extension
        transcript_dir: Directory containing original transcripts
        transcript_edited_dir: Directory containing edited transcripts

    Returns:
        Path to the transcript file (edited if exists, otherwise original)

    Raises:
        FileNotFoundError: If no transcript file exists

    Example:
        >>> await get_transcript_path("meeting", "/transcripts", "/transcripts_edited")
        '/transcripts_edited/meeting.json'
    """
    edited_path = os.path.join(transcript_edited_dir, f"{base_name}.json")
    original_path = os.path.join(transcript_dir, f"{base_name}.json")

    # Check edited version first
    if await aiofiles.os.path.exists(edited_path):
        return edited_path

    # Fall back to original
    if await aiofiles.os.path.exists(original_path):
        return original_path

    raise FileNotFoundError(f"No transcript found for {base_name}")
