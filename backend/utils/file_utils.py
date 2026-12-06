"""
File operation utilities.

This module provides utilities for file handling, hashing, and audio conversion.
"""
import hashlib
import os

import aiofiles
import aiofiles.os
from pydub import AudioSegment


def calculate_file_hash(chunks: list[bytes]) -> str:
    """
    Calculate SHA256 hash of file content from chunks.

    Args:
        chunks: List of file content chunks

    Returns:
        Hexadecimal SHA256 hash string

    Example:
        >>> chunks = [b"hello", b"world"]
        >>> calculate_file_hash(chunks)
        '936a185caaa266bb9cbe981e9e05cb78cd732b0b3280eb944412bb6f8f8f07af'
    """
    sha256_hash = hashlib.sha256()
    for chunk in chunks:
        sha256_hash.update(chunk)
    return sha256_hash.hexdigest()


def convert_to_wav(input_path: str, output_path: str) -> None:
    """
    Convert an audio file to WAV, keeping its channels and sample rate.

    The WAV is the recording users listen to and inspect (per channel, too),
    so nothing is downmixed or resampled here. Transcription and diarization
    work on a separate 16 kHz mono derivative (see ``utils.asr_audio``).

    Args:
        input_path: Path to input audio file
        output_path: Path to output WAV file

    Example:
        >>> convert_to_wav("/tmp/call.mp3", "/tmp/call.wav")
    """
    audio = AudioSegment.from_file(input_path)
    audio.export(output_path, format="wav")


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
