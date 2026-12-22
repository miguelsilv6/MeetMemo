"""Tests for the DOCX transcript export generator."""
from types import SimpleNamespace

import pytest

pytest.importorskip("docx")

from docx import Document
from utils.docx_generator import generate_project_summaries_docx, generate_transcript_docx

# generated_on is always passed explicitly below, so settings.timezone is
# never touched; this stub avoids needing a fully-configured Settings()
# (which requires DATABASE_URL, LLM_API_URL, etc. from the environment).
_STUB_SETTINGS = SimpleNamespace()


def _paragraph_texts(buffer):
    document = Document(buffer)
    return [p.text for p in document.paragraphs]


def test_generates_one_dialogue_line_per_segment():
    transcript = [
        {"speaker": "SPEAKER_00", "text": "Ola", "start": "0.00", "end": "1.00"},
        {"speaker": "SPEAKER_01", "text": "Boa tarde", "start": "1.00", "end": "2.00"},
    ]

    buffer = generate_transcript_docx(
        "Team Meeting", transcript, generated_on="Jan 1, 2026", settings=_STUB_SETTINGS
    )

    texts = _paragraph_texts(buffer)
    assert "Interlocutor 1: Ola" in texts
    assert "Interlocutor 2: Boa tarde" in texts


def test_preserves_chronological_order_and_repeated_speakers():
    transcript = [
        {"speaker": "SPEAKER_00", "text": "Como estas?", "start": "0.00", "end": "1.00"},
        {"speaker": "SPEAKER_01", "text": "Estou bem, e tu?", "start": "1.00", "end": "2.00"},
        {"speaker": "SPEAKER_01", "text": "Estas a trabalhar?", "start": "2.00", "end": "3.00"},
    ]

    buffer = generate_transcript_docx(
        "Team Meeting", transcript, generated_on="Jan 1, 2026", settings=_STUB_SETTINGS
    )

    texts = [t for t in _paragraph_texts(buffer) if t]
    dialogue_lines = texts[-3:]
    assert dialogue_lines == [
        "Interlocutor 1: Como estas?",
        "Interlocutor 2: Estou bem, e tu?",
        "Interlocutor 2: Estas a trabalhar?",
    ]


def test_respects_manually_renamed_speakers():
    transcript = [{"speaker": "Moderator", "text": "Welcome", "start": "0.00", "end": "1.00"}]

    buffer = generate_transcript_docx(
        "Team Meeting", transcript, generated_on="Jan 1, 2026", settings=_STUB_SETTINGS
    )

    assert "Moderator: Welcome" in _paragraph_texts(buffer)


def test_skips_empty_text_segments():
    transcript = [
        {"speaker": "SPEAKER_00", "text": "", "start": "0.00", "end": "1.00"},
        {"speaker": "SPEAKER_00", "text": "Hello", "start": "1.00", "end": "2.00"},
    ]

    buffer = generate_transcript_docx(
        "Team Meeting", transcript, generated_on="Jan 1, 2026", settings=_STUB_SETTINGS
    )

    texts = [t for t in _paragraph_texts(buffer) if t]
    assert texts.count("Interlocutor 1: Hello") == 1
    assert not any(t.startswith("Interlocutor 1: ") and t != "Interlocutor 1: Hello" for t in texts)


def test_carries_the_note_on_manual_changes():
    from utils.transcript_diff import revision_note

    transcript = [{"speaker": "SPEAKER_00", "text": "Ola", "start": "0.00", "end": "1.00"}]
    note = revision_note(3)
    assert note == ("Transcrição revista manualmente: 3 falas alteradas em relação à "
                    "transcrição automática.")
    buffer = generate_transcript_docx("Team Meeting", transcript, generated_on="Jan 1, 2026",
                                      settings=_STUB_SETTINGS, revision=note)
    assert any(note in text for text in _paragraph_texts(buffer))
    assert revision_note(0) == "Transcrição automática, sem alterações manuais."
    assert "1 fala alterada " in revision_note(1)


def test_the_markdown_carries_the_note_too():
    from utils.markdown_generator import generate_transcript_markdown

    md = generate_transcript_markdown("T", [], "hoje", _STUB_SETTINGS, revision="Revista: 2")
    assert "*Revista: 2*" in md.getvalue().decode()


def test_project_summaries_have_the_call_data_and_formatted_summaries():
    calls = [
        {"file_name": "a.wav", "product": "123", "caller": "912345678 (Rui)", "callee": None,
         "start": "17-11-2026 20:31:50",
         "summary": "# Resumo\n\nFalam do **carro**.\n\n---\n- **Rui**: entrega\x0b amanhã\n> Nota"},
        {"file_name": "b.wav", "product": None, "caller": None, "callee": None, "start": None,
         "summary": None},
    ]

    document = Document(generate_project_summaries_docx("Caso 1", "NUIPC 1/26", "hoje", calls))

    assert [(p.style.name, p.text) for p in document.paragraphs] == [
        ("Heading 1", "Resumos: Caso 1"),
        ("Normal", "Referência: NUIPC 1/26"),
        ("Normal", "Gerado em hoje"),
        ("Heading 2", "Produto n.º 123"),
        ("Normal", "De: 912345678 (Rui)\nPara: —\nData e hora: 17-11-2026 20:31:50"),
        ("Heading 3", "Resumo"),
        ("Normal", "Falam do carro."),
        ("List Bullet", "Rui: entrega amanhã"),
        ("Normal", "Nota"),
        ("Heading 2", "b.wav"),
        ("Normal", "De: —\nPara: —\nData e hora: —"),
        ("Normal", "Sem resumo disponível."),
    ]
    assert [r.text for r in document.paragraphs[6].runs if r.bold] == ["carro"]
