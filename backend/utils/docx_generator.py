"""
DOCX generation utilities for MeetMemo exports.

This module provides functions for generating Word (.docx) transcript
documents in a plain dialogue format, using python-docx.
"""
import re
from io import BytesIO
from typing import Optional

from config import Settings, get_settings
from docx import Document
from docx.shared import RGBColor

from utils.call_record_text import CASE_FIELDS, call_record_lines
from utils.call_record_text import TITLE as CALL_RECORD_TITLE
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
    only_lines: bool = False,
    case: Optional[dict] = None,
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
        only_lines: Leave out all but the transcript's lines (and the template)
        case: The inquiry's values (NUIPC, NAI, ...: see call_record_text.case_values)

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

    if template and not only_lines:
        return fill_template(template, meeting_title, generated_on, transcript_data, call_record,
                             revision=revision, audio_hash=audio_hash, case=case)

    document = Document()

    if only_lines:
        document.add_heading('Transcrição', level=1)
    else:
        document.add_heading(xml_safe(meeting_title or 'Transcrição'), level=1)

        subtitle = document.add_paragraph()
        subtitle_run = subtitle.add_run(f"Gerado em {generated_on}")
        subtitle_run.italic = True
        subtitle_run.font.color.rgb = RGBColor(0x7F, 0x8C, 0x8D)
        for note in (revision, audio_hash_note(audio_hash)):
            if note:
                subtitle.add_run(f"\n{note}").italic = True
        # Those of the call are in its table below.
        for label, key in CASE_FIELDS[:3]:
            if (case or {}).get(key):
                document.add_paragraph().add_run(f"{label}: ").bold = True
                document.paragraphs[-1].add_run(xml_safe(case[key]))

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


# Bold is the only inline Markdown kept.
_BOLD = re.compile(r"\*\*(.+?)\*\*")
_HEADING = re.compile(r"#{1,6}\s+(.*)")
_BULLET = re.compile(r"\s*[-*+]\s+(.*)")
_RULE = re.compile(r"\s*([-*_])(\s*\1){2,}\s*")


def _add_markdown(document, text: str) -> None:
    """
    Add a summary's Markdown: headings, bullets, quotes, bold and plain lines.

    shortcut: tables, links and italics stay as typed; parse them if summaries start using them.
    """
    for line in xml_safe(text).splitlines():
        if not line.strip() or _RULE.fullmatch(line):
            continue
        if heading := _HEADING.fullmatch(line.strip()):
            document.add_heading(heading.group(1).replace("**", ""), level=3)
            continue
        bullet = _BULLET.fullmatch(line)
        paragraph = document.add_paragraph(style="List Bullet" if bullet else None)
        content = bullet.group(1) if bullet else line.strip().removeprefix(">").strip()
        # Split on a group: the odd parts are the bold ones.
        for index, part in enumerate(_BOLD.split(content)):
            if part:
                paragraph.add_run(part).bold = index % 2 == 1


def generate_project_summaries_docx(
    title: str, reference: Optional[str], generated_on: str, calls: list[dict],
) -> BytesIO:
    """
    Generate a Word (.docx) document with the summary of each of a project's
    audios, without any transcript.

    Args:
        title: The project's name
        reference: The project's reference, if any
        generated_on: Formatted timestamp string
        calls: One per audio, in order: "file_name", "product", "caller",
            "callee", "start" and "summary" (Markdown), None when unknown

    Returns:
        BytesIO buffer containing the DOCX file
    """
    document = Document()
    document.add_heading(xml_safe(f"Resumos: {title}"), level=1)
    if reference:
        document.add_paragraph(xml_safe(f"Referência: {reference}"))
    document.add_paragraph().add_run(f"Gerado em {generated_on}").italic = True

    for call in calls:
        # Without call data only the file name tells which audio it is.
        document.add_heading(xml_safe(
            f"Produto n.º {call['product']}" if call["product"] else call["file_name"]
        ), level=2)
        details = document.add_paragraph()
        for label, key in (("De", "caller"), ("Para", "callee"), ("Data e hora", "start")):
            if key != "caller":
                details.add_run("\n")
            details.add_run(f"{label}: ").bold = True
            details.add_run(xml_safe(call[key] or "—"))
        if call["summary"]:
            _add_markdown(document, call["summary"])
        else:
            document.add_paragraph().add_run("Sem resumo disponível.").italic = True

    buffer = BytesIO()
    document.save(buffer)
    buffer.seek(0)
    return buffer
