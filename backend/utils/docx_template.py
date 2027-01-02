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
from docx.text.run import Run

from utils.call_record_text import CASE_FIELDS, FIELDS, call_record_lines, call_record_values
from utils.call_record_text import TITLE as CALL_RECORD_TITLE
from utils.formatters import format_speaker_name

TRANSCRIPT = "transcricao"
CALL_TABLE = "dados_chamada"
# In the order the settings page lists them; the call's fields are named as
# the summary names them (caller, callee_imei, ...).
MARKERS = ("titulo", "data_exportacao", "revisao") + tuple(key for _, key in CASE_FIELDS) + (
    TRANSCRIPT, CALL_TABLE) + tuple(key for _, key in FIELDS) + ("sha256_audio",)

CALL_MARKERS = {CALL_TABLE} | {key for _, key in FIELDS}

MAX_TEMPLATE_BYTES = 10 * 1024 * 1024
# What the template's files may add up to once unzipped (a zip bomb is refused).
_MAX_UNZIPPED_BYTES = 100 * 1024 * 1024
_MARKER = re.compile(r"\{\{\s*([\w.]+)\s*\}\}")
# Control characters Word's XML cannot hold (python-docx refuses them).
_NOT_XML = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")


def xml_safe(text: str) -> str:
    """The text without the control characters a .docx cannot hold (e.g. a pasted \\v)."""
    return _NOT_XML.sub("", text)


class TemplateError(ValueError):
    """The file is not a Word document that can be used as a template."""


_DOTX = b"wordprocessingml.template.main+xml"
_DOCX = b"wordprocessingml.document.main+xml"


def _as_document(content: bytes) -> bytes:
    """A Word template (.dotx) as the document (.docx) it holds; anything else unchanged."""
    with zipfile.ZipFile(BytesIO(content)) as archive:
        types = archive.read("[Content_Types].xml")
        if _DOTX not in types:
            return content
        out = BytesIO()
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as copy:
            for item in archive.infolist():
                data = archive.read(item)
                copy.writestr(item, types.replace(_DOTX, _DOCX) if item.filename == "[Content_Types].xml"
                              else data)
    return out.getvalue()


def check_template(content: bytes) -> bytes:
    """
    The template as a .docx (a .dotx is accepted too); refuses what Word cannot
    open as a document (a macro-enabled one included) or would unzip too large.
    """
    if len(content) > MAX_TEMPLATE_BYTES:
        raise TemplateError("The template is larger than 10 MB.")
    try:
        with zipfile.ZipFile(BytesIO(content)) as archive:
            if sum(item.file_size for item in archive.infolist()) > _MAX_UNZIPPED_BYTES:
                raise TemplateError("The template is too large once unzipped.")
        content = _as_document(content)
        Document(BytesIO(content))
    except TemplateError:
        raise
    except Exception as e:  # zipfile.BadZipFile, KeyError, lxml errors, ...
        raise TemplateError("The file is not a Word document (.docx or .dotx).") from e
    return content


def _runs(paragraph: Paragraph) -> list[Run]:
    """
    The paragraph's runs, also those inside a hyperlink, a content control or a
    tracked insertion (``paragraph.runs`` has only its direct ones), but not
    those of a text box anchored in it, which is a paragraph of its own.
    """
    p = paragraph._p  # pylint: disable=protected-access
    return [Run(r, paragraph) for r in p.iter(qn("w:r"))
            if next(r.iterancestors(qn("w:p"))) is p]


def _text(paragraph: Paragraph) -> str:
    return "".join(run.text for run in _runs(paragraph))


def _replace_inline(paragraph: Paragraph, values: dict[str, str]) -> None:
    """Put each known marker's value in its place, in the format of the marker's first run."""
    runs = _runs(paragraph)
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
            value = xml_safe(values[match.group(1)]) if run_start <= start else ""
            run.text = before + value + after
        runs = _runs(paragraph)
        text = "".join(run.text for run in runs)


def _marker_format(paragraph: Paragraph, name: str):
    """The run properties of the run the marker starts in (so its format is kept)."""
    runs = _runs(paragraph)
    match = next((m for m in _MARKER.finditer("".join(r.text for r in runs))
                  if m.group(1) == name), None)
    offset = 0
    for run in runs:
        offset += len(run.text)
        if match and offset > match.start():
            return run._r.rPr  # pylint: disable=protected-access
    return None


def _add_run(paragraph: Paragraph, text: str, rpr, bold: bool = False) -> None:
    run = paragraph.add_run(text)
    if rpr is not None:
        run._r.insert(0, deepcopy(rpr))  # pylint: disable=protected-access
    if bold:
        run.bold = True


def _copy_paragraph_format(source: Paragraph, target: Paragraph) -> None:
    """The marker line's style, alignment, indents and spacing, without its section break."""
    ppr = source._p.pPr  # pylint: disable=protected-access
    if ppr is None:
        return
    ppr = deepcopy(ppr)
    for child in ppr.findall(qn("w:sectPr")):
        ppr.remove(child)
    target._p.insert(0, ppr)  # pylint: disable=protected-access


def _insert_transcript(paragraph: Paragraph, transcript: list) -> None:
    rpr = _marker_format(paragraph, TRANSCRIPT)
    for entry in transcript:
        text = xml_safe(entry.get("text") or "").strip()
        if not text:
            continue
        line = paragraph.insert_paragraph_before()
        _copy_paragraph_format(paragraph, line)
        speaker = xml_safe(format_speaker_name(entry.get("speaker", "Interlocutor desconhecido")))
        _add_run(line, f"{speaker}: ", rpr, True)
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
        value_cell.text = xml_safe(value)
    paragraph._p.addprevious(table._tbl)  # pylint: disable=protected-access


def _names(paragraph: Paragraph) -> set[str]:
    return {m.group(1) for m in _MARKER.finditer(_text(paragraph))}


def _add_call_section_if_missing(document, parts: list) -> None:
    """
    A template that places none of the call's data still shows it: its title
    and table go before the transcript (as in the built-in layout), or at the end.
    """
    body = [Paragraph(p, document._body)  # pylint: disable=protected-access
            for p in document.element.body.iter(qn("w:p"))]
    if any(_names(p) & CALL_MARKERS for p in body + [p for part in parts for p in part.paragraphs]):
        return
    anchor = next((p for p in body if TRANSCRIPT in _names(p)), None)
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
    revision: Optional[str] = None,
    audio_hash: Optional[str] = None,
    case: Optional[dict] = None,
) -> BytesIO:
    """
    The template with every marker replaced (``case``: see call_record_text.case_values);
    unknown markers are left as typed.
    """
    document = Document(BytesIO(content))
    values = {key: "" for _, key in FIELDS + CASE_FIELDS}
    values["operadora"] = ""  # no longer a marker, but templates may still have it
    values.update(call_record_values(call_record))
    values.update(case or {})
    values.update({"titulo": meeting_title or "", "data_exportacao": generated_on,
                   "revisao": revision or "", "sha256_audio": audio_hash or "",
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
        if (names & {TRANSCRIPT, CALL_TABLE} and not _text(paragraph).strip()
                and p.getparent() is body and not p.xpath("./w:pPr/w:sectPr")):
            body.remove(p)
    for part in parts:
        for p in list(part._element.iter(qn("w:p"))):  # pylint: disable=protected-access
            _replace_inline(Paragraph(p, part), values)
    buffer = BytesIO()
    document.save(buffer)
    buffer.seek(0)
    return buffer
