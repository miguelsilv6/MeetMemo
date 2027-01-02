"""
Text formatting utilities.

This module provides functions for formatting speaker names and transcripts.
"""
import json
import re
from datetime import datetime, tzinfo
from typing import Optional
from urllib.parse import quote


def format_timestamp(seconds_str: str) -> str:
    """
    Format timestamp from seconds to MM:SS format.

    Args:
        seconds_str: Time in seconds as string (e.g., "65.50")

    Returns:
        Formatted timestamp in MM:SS format (e.g., "1:05")

    Example:
        >>> format_timestamp("65.50")
        '1:05'
        >>> format_timestamp("5.25")
        '0:05'
    """
    try:
        total_seconds = max(0, int(float(seconds_str)))
        minutes, seconds = divmod(total_seconds, 60)
        return f"{minutes}:{seconds:02d}"
    except (ValueError, TypeError):
        return "0:00"


def format_speaker_name(speaker_name: str) -> str:
    """
    Format speaker name from SPEAKER_XX format to 'Interlocutor X'.

    If the speaker name doesn't match SPEAKER_XX pattern, return as-is.

    Args:
        speaker_name: Raw speaker name (e.g., "SPEAKER_00" or "John Doe")

    Returns:
        Formatted speaker name

    Example:
        >>> format_speaker_name("SPEAKER_00")
        'Interlocutor 1'
        >>> format_speaker_name("John Doe")
        'John Doe'
    """
    if not speaker_name:
        return "Interlocutor 1"

    match = re.match(r'^SPEAKER_(\d+)$', speaker_name)
    if match:
        speaker_number = int(match.group(1)) + 1
        return f"Interlocutor {speaker_number}"

    return speaker_name


def format_transcript_for_llm(transcript_json: str) -> str:
    """
    Format transcript JSON for LLM consumption with proper speaker names.

    Converts SPEAKER_XX format to 'Interlocutor X' while preserving
    manual renames.

    Args:
        transcript_json: JSON string of transcript data

    Returns:
        Formatted transcript text for LLM input

    Example:
        >>> json_str = '[{"speaker": "SPEAKER_00", "text": "Hello"}]'
        >>> format_transcript_for_llm(json_str)
        'Interlocutor 1: Hello'
    """
    try:
        transcript_data = json.loads(transcript_json)
        formatted_lines = []

        for entry in transcript_data:
            raw_speaker = entry.get('speaker', 'Interlocutor desconhecido')
            formatted_speaker = format_speaker_name(raw_speaker)
            text = entry.get('text', '').strip()

            if text:
                formatted_lines.append(f"{formatted_speaker}: {text}")

        return "\n\n".join(formatted_lines)
    except json.JSONDecodeError:
        return transcript_json


_MONTHS = ("janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho",
           "agosto", "setembro", "outubro", "novembro", "dezembro")


def export_date(tz: tzinfo) -> str:
    """Now, as exported documents show it: "21 de dezembro de 2026, 14:05"."""
    now = datetime.now(tz)
    return f"{now.day} de {_MONTHS[now.month - 1]} de {now.year}, {now:%H:%M}"


def audio_hash_note(audio_hash: Optional[str]) -> Optional[str]:
    """The line that ties an exported document to the audio file it was made from."""
    return f"SHA-256 do ficheiro de áudio carregado: {audio_hash}" if audio_hash else None


def attachment_header(filename: str) -> str:
    """Content-Disposition of a download; headers are Latin-1, so the name is encoded."""
    return f"attachment; filename*=UTF-8''{quote(filename)}"
