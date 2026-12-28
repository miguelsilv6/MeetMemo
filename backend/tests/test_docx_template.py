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

    document = _fill(build, call=None)
    title = document.paragraphs[0].runs[0]
    assert (title.text, title.bold, title.font.size) == ("escuta.wav", True, Pt(20))
    speaker, text = document.paragraphs[1].runs
    assert (speaker.text, speaker.bold, speaker.font.size) == ("Interlocutor 1: ", True, Pt(9))
    assert (text.text, text.font.size) == ("Olá", Pt(9))


def test_the_transcript_block_replaces_its_line():
    def build(document):
        document.add_paragraph("Antes")
        document.add_paragraph("{{transcricao}}")
        document.add_paragraph("Depois")

    assert [p.text for p in _fill(build, call=None).paragraphs] == [
        "Antes", "Interlocutor 1: Olá", "Interlocutor 2: Boa tarde", "Depois",
    ]


def test_call_data_the_template_does_not_place_is_added_before_the_transcript():
    def build(document):
        document.add_paragraph("Antes")
        document.add_paragraph("{{transcricao}}")

    document = _fill(build)
    assert [p.text for p in document.paragraphs] == [
        "Antes", "Dados da chamada", "", "Interlocutor 1: Olá", "Interlocutor 2: Boa tarde",
    ]
    assert document.paragraphs[1].style.name == "Heading 2"
    assert ["De", "912052349"] in [[c.text for c in r.cells] for r in document.tables[0].rows]
    # The table sits between its title and the transcript.
    body = [child.tag.rsplit("}", 1)[1] for child in document.element.body]
    assert body[:5] == ["p", "p", "tbl", "p", "p"]


def test_call_data_goes_at_the_end_without_a_transcript_marker():
    document = _fill(lambda d: d.add_paragraph("Só texto"))
    assert [p.text for p in document.paragraphs] == ["Só texto", "Dados da chamada", ""]
    assert len(document.tables) == 1


def test_call_data_is_not_added_twice_or_without_a_call():
    def placed(document):  # one field in the header counts as placing the data
        document.sections[0].header.paragraphs[0].text = "De {{caller}}"
        document.add_paragraph("{{transcricao}}")

    assert not _fill(placed).tables
    assert not _fill(lambda d: d.add_paragraph("{{transcricao}}"), call=None).tables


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

    document = _fill(build, call=None)
    cell = document.tables[0].cell(0, 0)
    assert [p.text for p in cell.paragraphs] == ["Interlocutor 1: Olá", "Interlocutor 2: Boa tarde", ""]
    # With a call, its data goes before the transcript, in the same cell.
    cell = _fill(build).tables[0].cell(0, 0)
    assert cell.paragraphs[0].text == "Dados da chamada" and len(cell.tables) == 1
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


def test_markers_in_hyperlinks_content_controls_and_tracked_changes_are_found():
    from docx.oxml import parse_xml  # pylint: disable=import-outside-toplevel

    w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'

    def build(document):
        p = document.add_paragraph("Título: ")
        p._p.append(parse_xml(f'<w:sdt {w}><w:sdtContent><w:r><w:t>{{{{titulo}}}}</w:t></w:r>'
                              '</w:sdtContent></w:sdt>'))
        p = document.add_paragraph()
        p._p.append(parse_xml(f'<w:ins {w} w:id="1" w:author="a"><w:r><w:t>{{{{transcricao}}}}'
                              '</w:t></w:r></w:ins>'))

    texts = [p.text for p in _fill(build, call=None).paragraphs]
    assert texts[0] == "Título: " and texts[1:] == ["Interlocutor 1: Olá", "Interlocutor 2: Boa tarde"]
    assert "escuta.wav" in _fill(build, call=None).element.body.xml


def test_transcript_lines_keep_the_marker_line_alignment_and_indent():
    from docx.enum.text import WD_ALIGN_PARAGRAPH  # pylint: disable=import-outside-toplevel
    from docx.shared import Cm  # pylint: disable=import-outside-toplevel

    def build(document):
        p = document.add_paragraph("{{transcricao}}")
        p.alignment, p.paragraph_format.left_indent = WD_ALIGN_PARAGRAPH.JUSTIFY, Cm(1)

    indent = Document(BytesIO(_template(build))).paragraphs[0].paragraph_format.left_indent  # Cm(1), as Word rounds it
    for p in _fill(build, call=None).paragraphs:
        assert (p.alignment, p.paragraph_format.left_indent) == (WD_ALIGN_PARAGRAPH.JUSTIFY, indent)


def test_control_characters_do_not_break_the_export():
    transcript = [{"speaker": "Ana\x0b", "text": "linha\x0bcolada\x00"}]
    call = {"caller": "9120\x0c52349"}
    filled = fill_template(_template(lambda d: d.add_paragraph("{{transcricao}} {{caller}}")),
                           "a\x01.wav", "hoje", transcript, call)
    assert "Ana: linhacolada" in [p.text for p in Document(filled).paragraphs]
    built_in = generate_transcript_docx("a\x01.wav", transcript, generated_on="hoje",
                                        settings=SimpleNamespace(), call_record=call)
    assert "Ana: linhacolada" in [p.text for p in Document(built_in).paragraphs]


def test_a_word_template_dotx_is_kept_as_a_document():
    import zipfile  # pylint: disable=import-outside-toplevel

    docx = _template(lambda d: d.add_paragraph("Modelo {{titulo}}"))
    dotx = BytesIO()
    with zipfile.ZipFile(BytesIO(docx)) as src, zipfile.ZipFile(dotx, "w") as dst:
        for item in src.infolist():
            data = src.read(item)
            if item.filename == "[Content_Types].xml":
                data = data.replace(b"document.main+xml", b"template.main+xml")
            dst.writestr(item, data)
    with pytest.raises(ValueError):
        Document(BytesIO(dotx.getvalue()))  # what python-docx makes of a .dotx

    content = check_template(dotx.getvalue())
    filled = fill_template(content, "escuta.wav", "hoje", TRANSCRIPT)
    assert [p.text for p in Document(filled).paragraphs] == ["Modelo escuta.wav"]
    assert check_template(docx) == docx


def test_the_revision_marker_holds_the_note_on_manual_changes():
    def build(document):
        document.add_paragraph("{{revisao}}")

    filled = fill_template(_template(build), "escuta.wav", "hoje", TRANSCRIPT,
                           revision="Transcrição revista manualmente: 2 falas alteradas")
    assert Document(filled).paragraphs[0].text == (
        "Transcrição revista manualmente: 2 falas alteradas")


def test_the_inquiry_markers_hold_the_project_and_the_target_side():
    from utils.call_record_text import case_values

    call = {"caller": "351912052349", "callee": "+351915592482", "caller_imei": "111",
            "callee_imei": "222", "start": "17-11-2026 20:31:50", "direction": "Desconhecido"}
    project = {"reference": "NUIPC 1/26", "nai": "NAI 7", "operator": "MEO"}
    targets = [{"name": "Alvo", "numbers": ["915 592 482"]}]

    def build(document):
        document.add_paragraph("{{nuipc}}|{{nai}}|{{operadora}}|{{imei}}|{{data_hora_inicio}}"
                               "|{{direcao_chamada}}|{{data_exportacao}}")

    filled = fill_template(_template(build), "escuta.wav", "hoje", TRANSCRIPT, call,
                           case=case_values(project, call, targets))
    assert Document(filled).paragraphs[0].text == (
        "NUIPC 1/26|NAI 7|MEO|222|17-11-2026 20:31:50|Receptor|hoje")
    # The target calling; and, not knowing its side, the record's own direction.
    assert case_values(None, call, [{"name": "A", "numbers": ["912052349"]}])["direcao_chamada"] \
        == "Emissor"
    assert case_values(None, {**call, "caller_imei": None})["imei"] == "222"
    assert "imei" not in case_values(None, call)
    assert case_values(None, call)["direcao_chamada"] == "Desconhecido"
    # Without a project or a call, the markers are emptied.
    empty = fill_template(_template(build), "escuta.wav", "hoje", TRANSCRIPT)
    assert Document(empty).paragraphs[0].text == "||||||hoje"


def test_the_built_in_layout_shows_the_inquiry():
    document = Document(generate_transcript_docx(
        "escuta.wav", TRANSCRIPT, "hoje", SimpleNamespace(timezone="UTC"),
        case={"nuipc": "NUIPC 1/26", "operadora": "MEO"}))
    texts = [p.text for p in document.paragraphs]
    assert "NUIPC: NUIPC 1/26" in texts and "Operadora: MEO" in texts
