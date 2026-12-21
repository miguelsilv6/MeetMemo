"""What leaves the server safely: download names of any alphabet, and logs without content."""
import re
from datetime import timezone
from types import SimpleNamespace

from security import sanitize_log_data
from utils.formatters import attachment_header
from utils.markdown_generator import generate_transcript_markdown


def test_download_names_fit_a_latin1_header():
    header = attachment_header("reunião – parte 1.md")
    header.encode("latin-1")
    assert header == "attachment; filename*=UTF-8''reuni%C3%A3o%20%E2%80%93%20parte%201.md"


def test_logs_never_hold_the_transcript():
    assert sanitize_log_data("segredo" * 50) == "[350 chars]"


def test_exports_are_in_portuguese_and_name_the_audio():
    text = generate_transcript_markdown(
        "chamada.wav", [{"speaker": "SPEAKER_00", "text": "Olá", "start": 0, "end": 1}],
        settings=SimpleNamespace(timezone=timezone.utc), audio_hash="ab12",
    ).getvalue().decode()
    assert re.search(r"Gerado em \d+ de [a-zç]+ de \d{4}, \d\d:\d\d", text)
    assert "SHA-256 do ficheiro de áudio carregado: ab12" in text
    assert "**Interlocutor 1**" in text and "## Transcrição" in text
