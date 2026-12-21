"""What leaves the server safely: download names of any alphabet, and logs without content."""
from security import sanitize_log_data
from utils.formatters import attachment_header


def test_download_names_fit_a_latin1_header():
    header = attachment_header("reunião – parte 1.md")
    header.encode("latin-1")
    assert header == "attachment; filename*=UTF-8''reuni%C3%A3o%20%E2%80%93%20parte%201.md"


def test_logs_never_hold_the_transcript():
    assert sanitize_log_data("segredo" * 50) == "[350 chars]"
