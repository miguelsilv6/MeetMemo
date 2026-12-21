"""
DOCX generation utilities for MeetMemo exports.

This module provides functions for generating Word (.docx) transcript
documents in a plain dialogue format, using python-docx.
"""
from io import BytesIO
from typing import Optional

from config import Settings, get_settings
from docx import Document
from docx.shared import RGBColor

from utils.call_record_text import TITLE as CALL_RECORD_TITLE
from utils.call_record_text import call_record_lines
from utils.docx_template import fill_template, xml_safe
from utils.formatters import audio_hash_note, export_date, format_speaker_name


def generate_transcript_docx(
    meeting_title: str,
    transcript_data: list,
    generated_on: str = None,
    settings: Settings = None,
    call_record: Optional[dict] = None,
    template: Optional[bytes] = None,
    revision: Optional[str] = None,
    audio_hash: Optional[str] = None,
) -> BytesIO:
    """
    Generate a Word (.docx) transcript-only document (no AI summary), with a
    table of the call's data first when the audio has a call record.

    Each segment is rendered as a single dialogue line in chronological
    order, formatted as "Speaker: text" (no timestamps), e.g.:

        Interlocutor 1: Ola
        Interlocutor 2: Boa tarde

    Args:
        meeting_title: Meeting title/filename
        transcript_data: List of transcript segments
        generated_on: Optional formatted timestamp string
        settings: Optional Settings instance for timezone
        template: Optional Word template (.docx) whose markers are filled in
            instead of the built-in layout
        revision: Optional note on manual changes to the transcript
        audio_hash: Optional SHA-256 of the audio file as uploaded

    Returns:
        BytesIO buffer containing the DOCX file

    Example:
        >>> transcript = [
        ...     {'speaker': 'SPEAKER_00', 'text': 'Hello', 'start': '0.00', 'end': '1.00'}
        ... ]
        >>> docx_buffer = generate_transcript_docx('Team Meeting', transcript)
    """
    if settings is None:
        settings = get_settings()

    if not generated_on:
        generated_on = export_date(settings.timezone)

    if template:
        return fill_template(template, meeting_title, generated_on, transcript_data, call_record,
                             revision=revision, audio_hash=audio_hash)

    document = Document()

    document.add_heading(xml_safe(meeting_title or 'Transcrição'), level=1)

    subtitle = document.add_paragraph()
    subtitle_run = subtitle.add_run(f"Gerado em {generated_on}")
    subtitle_run.italic = True
    subtitle_run.font.color.rgb = RGBColor(0x7F, 0x8C, 0x8D)
    for note in (revision, audio_hash_note(audio_hash)):
        if note:
            subtitle.add_run(f"\n{note}").italic = True

    lines = call_record_lines(call_record)
    if lines:
        document.add_heading(CALL_RECORD_TITLE, level=2)
        table = document.add_table(rows=0, cols=2)
        table.style = "Table Grid"
        for label, value in lines:
            label_cell, value_cell = table.add_row().cells
            label_cell.paragraphs[0].add_run(label).bold = True
            value_cell.text = xml_safe(value)
        document.add_paragraph()

    for entry in transcript_data:
        text = xml_safe(entry.get('text') or '').strip()
        if not text:
            continue

        speaker = xml_safe(format_speaker_name(entry.get('speaker', 'Interlocutor desconhecido')))
        paragraph = document.add_paragraph()
        speaker_run = paragraph.add_run(f"{speaker}: ")
        speaker_run.bold = True
        paragraph.add_run(text)

    buffer = BytesIO()
    document.save(buffer)
    buffer.seek(0)
    return buffer
