"""The transcript export filled into the administrator's Word template."""
from io import BytesIO
from types import SimpleNamespace

import pytest

pytest.importorskip("docx")

from docx import Document
from docx.shared import Pt
from utils.docx_generator import generate_transcript_docx
from utils.docx_template import TemplateError, check_template, fill_template

TRANSCRIPT = [
    {"speaker": "SPEAKER_00", "text": "Olá"},
    {"speaker": "SPEAKER_01", "text": "  "},
    {"speaker": "SPEAKER_01", "text": "Boa tarde"},
]
CALL = {"caller": "351912052349", "callee_imei": "356938035643809", "duration_seconds": 58}


def _template(build) -> bytes:
    document = Document()
    build(document)
    buffer = BytesIO()
    document.save(buffer)
    return buffer.getvalue()


def _fill(build, call=CALL) -> Document:
    return Document(fill_template(_template(build), "escuta.wav", "13/12/2026", TRANSCRIPT, call))


def test_inline_markers_are_replaced_even_split_across_runs():
    def build(document):
        p = document.add_paragraph("Ficheiro: ")
        for piece in ("{{ti", "tulo", "}}"):  # as Word often saves a typed marker
            p.add_run(piece).bold = True
        document.add_paragraph("De {{caller}} ({{callee_imei}}), {{duration_seconds}} em {{data_exportacao}}")
        document.add_paragraph("Fim {{end}}. {{desconhecido}} fica.")

    texts = [p.text for p in _fill(build).paragraphs]

    assert texts[0] == "Ficheiro: escuta.wav"
    assert texts[1] == "De 912052349 (356938035643809), 0:58 em 13/12/2026"
    assert texts[2] == "Fim . {{desconhecido}} fica."


def test_the_marker_keeps_its_format():
    def build(document):
        run = document.add_paragraph().add_run("{{titulo}}")
        run.bold, run.font.size = True, Pt(20)
        run = document.add_paragraph().add_run("{{transcricao}}")
        run.font.size = Pt(9)

    document = _fill(build)
    title = document.paragraphs[0].runs[0]
    assert (title.text, title.bold, title.font.size) == ("escuta.wav", True, Pt(20))
    speaker, text = document.paragraphs[1].runs
    assert (speaker.text, speaker.bold, speaker.font.size) == ("Speaker 1: ", True, Pt(9))
    assert (text.text, text.font.size) == ("Olá", Pt(9))


def test_the_transcript_block_replaces_its_line():
    def build(document):
        document.add_paragraph("Antes")
        document.add_paragraph("{{transcricao}}")
        document.add_paragraph("Depois")

    assert [p.text for p in _fill(build).paragraphs] == [
        "Antes", "Speaker 1: Olá", "Speaker 2: Boa tarde", "Depois",
    ]


def test_the_call_table_goes_where_its_marker_was():
    def build(document):
        document.add_paragraph("Dados:")
        document.add_paragraph("{{dados_chamada}}")

    document = _fill(build)
    assert [p.text for p in document.paragraphs] == ["Dados:"]
    rows = [[c.text for c in row.cells] for row in document.tables[0].rows]
    assert ["De", "912052349"] in rows and ["Duração", "0:58"] in rows
    # Without a call record the marker just goes.
    assert [p.text for p in _fill(build, call=None).paragraphs] == ["Dados:"]
    assert not _fill(build, call=None).tables


def test_markers_in_tables_and_the_header_are_filled():
    def build(document):
        cell = document.add_table(rows=1, cols=1).cell(0, 0)
        cell.text = "{{transcricao}}"
        document.sections[0].header.paragraphs[0].text = "Processo — {{titulo}}"

    document = _fill(build)
    cell = document.tables[0].cell(0, 0)
    assert [p.text for p in cell.paragraphs] == ["Speaker 1: Olá", "Speaker 2: Boa tarde", ""]
    assert document.sections[0].header.paragraphs[0].text == "Processo — escuta.wav"


def test_the_export_uses_the_template_when_there_is_one():
    template = _template(lambda d: d.add_paragraph("Modelo {{titulo}}"))
    buffer = generate_transcript_docx("escuta.wav", TRANSCRIPT, generated_on="hoje",
                                      settings=SimpleNamespace(), template=template)
    assert [p.text for p in Document(buffer).paragraphs] == ["Modelo escuta.wav"]


def test_only_word_documents_are_accepted():
    check_template(_template(lambda d: d.add_paragraph("{{titulo}}")))
    for content in (b"not a zip", b"PK\x03\x04broken", b"x" * (10 * 1024 * 1024 + 1)):
        with pytest.raises(TemplateError):
            check_template(content)
