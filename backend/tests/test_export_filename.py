"""The names of exported files."""
import re
from datetime import timezone
from types import SimpleNamespace

from services.export_service import ExportService

STAMP = r"_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}"


def test_export_names():
    name = ExportService(SimpleNamespace(timezone=timezone.utc)).generate_filename
    assert re.fullmatch(f"Reunião_1_2{STAMP}.md", name("Reunião 1.2.MP3", "md"))
    # The transcript alone never takes the summary's name.
    assert re.fullmatch(f"chamada_Transcript{STAMP}.md", name("chamada.wav", "md", True))
    assert re.fullmatch(f"a_b{STAMP}.docx", name("../a/b", "docx"))
    assert re.fullmatch(f"MeetMemo{STAMP}.md", name("???", "md"))
    assert len(name("ã" * 255, "docx", True).encode()) <= 255
