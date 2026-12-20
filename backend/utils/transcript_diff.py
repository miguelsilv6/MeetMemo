"""
What changed between two versions of a transcript (lists of segments).

Segments are matched by speaker, text and times, so a line inserted or deleted
shows as that one change rather than as every later line shifting. The words,
their confidences and review marks are left out: they are not the text.
"""
from difflib import SequenceMatcher
from typing import Any


def _time(value: Any) -> Any:
    try:
        return round(float(value), 2)
    except (TypeError, ValueError):
        return value


def _key(segment: dict) -> tuple:
    return (
        str(segment.get("speaker") or ""),
        str(segment.get("text") or "").strip(),
        _time(segment.get("start")),
        _time(segment.get("end")),
    )


def _view(segment: dict, index: int) -> dict:
    return {
        "index": index,
        "speaker": segment.get("speaker"),
        "text": segment.get("text"),
        "start": segment.get("start"),
        "end": segment.get("end"),
    }


def transcript_changes(before: list[dict], after: list[dict]) -> list[dict]:
    """
    The changes from ``before`` to ``after``, in order: each one an ``op``
    ("replace", "insert" or "delete") with the segments ``before`` and
    ``after`` it (with their positions in each version).
    """
    matcher = SequenceMatcher(
        None, [_key(s) for s in before], [_key(s) for s in after], autojunk=False
    )
    return [
        {
            "op": op,
            "before": [_view(before[i], i) for i in range(i1, i2)],
            "after": [_view(after[j], j) for j in range(j1, j2)],
        }
        for op, i1, i2, j1, j2 in matcher.get_opcodes()
        if op != "equal"
    ]


def revision_note(count: int) -> str:
    """The line exported documents carry about manual changes to the transcript."""
    if not count:
        return "Transcrição automática, sem alterações manuais."
    lines = "1 fala alterada" if count == 1 else f"{count} falas alteradas"
    return f"Transcrição revista manualmente: {lines} em relação à transcrição automática."


def change_count(changes: list[dict]) -> int:
    """How many lines the changes touch (a replaced line counts once)."""
    return sum(max(len(c["before"]), len(c["after"])) for c in changes)
