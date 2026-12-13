"""
The transcript export filled into a Word template the administrator imported.

The template holds markers such as ``{{titulo}}`` where the values go. A
marker keeps the formatting of its text (font, size, colour). Word often
splits typed text into several runs, so a marker is found across runs.

``{{transcricao}}`` and ``{{dados_chamada}}`` are blocks (the dialogue lines,
the table of the call's data): they belong alone on their line. When the
audio has call data and the template places none of it, the data is added
anyway, before the transcript.
"""
import re
import zipfile
from copy import deepcopy
from io import BytesIO
from typing import Optional

from docx import Document
from docx.oxml.ns import qn
from docx.text.paragraph import Paragraph

from utils.call_record_text import FIELDS, call_record_lines, call_record_values
from utils.call_record_text import TITLE as CALL_RECORD_TITLE
from utils.formatters import format_speaker_name

TRANSCRIPT = "transcricao"
CALL_TABLE = "dados_chamada"
# In the order the settings page lists them; the call's fields are named as
# the summary names them (caller, callee_imei, ...).
MARKERS = ("titulo", "data_exportacao", TRANSCRIPT, CALL_TABLE) + tuple(key for _, key in FIELDS)

CALL_MARKERS = {CALL_TABLE} | {key for _, key in FIELDS}

MAX_TEMPLATE_BYTES = 10 * 1024 * 1024
# What the template's files may add up to once unzipped (a zip bomb is refused).
_MAX_UNZIPPED_BYTES = 100 * 1024 * 1024
_MARKER = re.compile(r"\{\{\s*([\w.]+)\s*\}\}")


class TemplateError(ValueError):
    """The file is not a Word document that can be used as a template."""


def check_template(content: bytes) -> None:
    """Refuse what is not a .docx Word can open (or would unzip too large)."""
    if len(content) > MAX_TEMPLATE_BYTES:
        raise TemplateError("The template is larger than 10 MB.")
    try:
        with zipfile.ZipFile(BytesIO(content)) as archive:
            if sum(item.file_size for item in archive.infolist()) > _MAX_UNZIPPED_BYTES:
                raise TemplateError("The template is too large once unzipped.")
        Document(BytesIO(content))
    except TemplateError:
        raise
    except Exception as e:  # zipfile.BadZipFile, KeyError, lxml errors, ...
        raise TemplateError("The file is not a Word document (.docx).") from e


def _replace_inline(paragraph: Paragraph, values: dict[str, str]) -> None:
    """Put each known marker's value in its place, in the format of the marker's first run."""
    runs = paragraph.runs
    text = "".join(run.text for run in runs)
    matches = [m for m in _MARKER.finditer(text) if m.group(1) in values]
    # From the last match back, so the offsets of the earlier ones still hold.
    for match in reversed(matches):
        start, end, offset = match.start(), match.end(), 0
        for run in runs:
            run_start, offset = offset, offset + len(run.text)
            if offset <= start or run_start >= end:
                continue
            before = run.text[:start - run_start] if run_start <= start else ""
            after = run.text[end - run_start:] if offset >= end else ""
            run.text = before + (values[match.group(1)] if run_start <= start else "") + after
        runs = paragraph.runs
        text = "".join(run.text for run in runs)


def _marker_format(paragraph: Paragraph, name: str):
    """The run properties of the run that holds the marker (so its format is kept)."""
    for run in paragraph.runs:
        if "{{" in run.text or name in run.text:
            return run._r.rPr  # pylint: disable=protected-access
    return None


def _add_run(paragraph: Paragraph, text: str, rpr, bold: bool = False) -> None:
    run = paragraph.add_run(text)
    if rpr is not None:
        run._r.insert(0, deepcopy(rpr))  # pylint: disable=protected-access
    if bold:
        run.bold = True


def _insert_transcript(paragraph: Paragraph, transcript: list) -> None:
    rpr = _marker_format(paragraph, TRANSCRIPT)
    for entry in transcript:
        text = (entry.get("text") or "").strip()
        if not text:
            continue
        line = paragraph.insert_paragraph_before(style=paragraph.style)
        _add_run(line, f"{format_speaker_name(entry.get('speaker', 'Unknown Speaker'))}: ", rpr, True)
        _add_run(line, text, rpr)


def _insert_call_table(document, paragraph: Paragraph, call_record: Optional[dict]) -> None:
    lines = call_record_lines(call_record)
    if not lines:
        return
    table = document.add_table(rows=0, cols=2)
    try:
        table.style = "Table Grid"
    except KeyError:
        pass  # a template without Word's grid style: the table has no borders
    for label, value in lines:
        label_cell, value_cell = table.add_row().cells
        label_cell.paragraphs[0].add_run(label).bold = True
        value_cell.text = value
    paragraph._p.addprevious(table._tbl)  # pylint: disable=protected-access


def _names(paragraph: Paragraph) -> set[str]:
    return {m.group(1) for m in _MARKER.finditer(paragraph.text)}


def _add_call_section_if_missing(document, parts: list) -> None:
    """
    A template that places none of the call's data still shows it: its title
    and table go before the transcript (as in the built-in layout), or at the end.
    """
    paragraphs = [Paragraph(p, document._body)  # pylint: disable=protected-access
                  for p in document.element.body.iter(qn("w:p"))]
    paragraphs += [p for part in parts for p in part.paragraphs]
    if any(_names(p) & CALL_MARKERS for p in paragraphs):
        return
    anchor = next((p for p in document.paragraphs if TRANSCRIPT in _names(p)), None)
    add = anchor.insert_paragraph_before if anchor else document.add_paragraph
    title = add(CALL_RECORD_TITLE)
    add(f"{{{{{CALL_TABLE}}}}}")  # filled in with the other markers
    add()  # space between the table and the transcript, as in the built-in layout
    try:
        title.style = "Heading 2"
    except KeyError:
        title.runs[0].bold = True  # a template without Word's heading styles


def fill_template(  # pylint: disable=too-many-arguments,too-many-positional-arguments
    content: bytes,
    meeting_title: str,
    generated_on: str,
    transcript: list,
    call_record: Optional[dict] = None,
) -> BytesIO:
    """The template with every marker replaced; unknown markers are left as typed."""
    document = Document(BytesIO(content))
    values = {key: "" for _, key in FIELDS}
    values.update(call_record_values(call_record))
    values.update({"titulo": meeting_title or "", "data_exportacao": generated_on,
                   TRANSCRIPT: "", CALL_TABLE: ""})
    body = document.element.body
    parts = [part for section in document.sections
             for part in (section.header, section.first_page_header, section.even_page_header,
                          section.footer, section.first_page_footer, section.even_page_footer)
             if not part.is_linked_to_previous]
    if call_record_lines(call_record):
        _add_call_section_if_missing(document, parts)
    for p in list(body.iter(qn("w:p"))):
        paragraph = Paragraph(p, document._body)  # pylint: disable=protected-access
        names = _names(paragraph)
        if TRANSCRIPT in names:
            _insert_transcript(paragraph, transcript)
        if CALL_TABLE in names:
            _insert_call_table(document, paragraph, call_record)
        _replace_inline(paragraph, values)
        # A block's own line goes, unless it must stay: a table cell ends with a
        # paragraph, and a paragraph can carry a section break.
        if (names & {TRANSCRIPT, CALL_TABLE} and not paragraph.text.strip()
                and p.getparent() is body and not p.xpath("./w:pPr/w:sectPr")):
            body.remove(p)
    for part in parts:
        for p in list(part._element.iter(qn("w:p"))):  # pylint: disable=protected-access
            _replace_inline(Paragraph(p, part), values)
    buffer = BytesIO()
    document.save(buffer)
    buffer.seek(0)
    return buffer
