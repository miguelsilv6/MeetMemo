"""
The main fields of an audio's call record (see services/call_record.py), as
text for the exports and the summary.
"""
import re
from typing import Optional

TITLE = "Dados da chamada"

# (label, summary field), in the order shown.
FIELDS = (
    ("NUIPC", "nuipc"),
    ("NAI", "nai"),
    ("Operadora", "operadora"),
    ("IMEI do alvo", "imei"),
    ("Direção da chamada", "direcao_chamada"),
    ("Nº de produto do alvo", "target_product_number"),
    ("Tipo", "product_type"),
    ("Protocolo", "protocol"),
    ("Início", "start"),
    ("Fim", "end"),
    ("Duração", "duration_seconds"),
    ("Atendida às", "answered_at"),
    ("De", "caller"),
    ("De (IMEI)", "caller_imei"),
    ("De (equipamento)", "caller_device"),
    ("Para", "callee"),
    ("Para (IMEI)", "callee_imei"),
    ("Para (equipamento)", "callee_device"),
    ("Direção", "direction"),
    ("Caso", "case"),
    ("Alvo", "target"),
)
# Those of the inquiry, which an audio without a call record has too.
INQUIRY_FIELDS = ("nuipc", "nai")

# The phone numbers of the summary.
PHONE_FIELDS = ("caller", "callee", "target")
# A Portuguese number with its country code (351, +351 or 00351) and 9 digits.
_PORTUGUESE = re.compile(r"(?:\+|00)?351(\d{9})")


# What may surround or split a number as a network writes it ("tel:", spaces, dashes...).
_SEPARATORS = re.compile(r"^tel:|[\s\-.()/]", re.IGNORECASE)


def national_number(value: Optional[str]) -> Optional[str]:
    """A Portuguese number without its country code ("351 912 052 349" → "912052349")."""
    match = _PORTUGUESE.fullmatch(_SEPARATORS.sub("", value)) if value else None
    return match.group(1) if match else value


def _target_with(targets: list[dict], number: Optional[str]) -> dict:
    """The project target that has this number (with or without 351), or {}."""
    wanted = national_number(number)
    if not wanted:
        return {}
    return next((target for target in targets
                 if wanted in (national_number(n) for n in target.get("numbers", []))), {})


def target_name(targets: list[dict], number: Optional[str]) -> Optional[str]:
    """The name of the project target that has this number (with or without 351), or None."""
    return _target_with(targets, number).get("name")


def _identities(*values: Optional[str]) -> set[str]:
    """Numbers and IMEIs to compare: without 351, and without an IMEI's last digits."""
    found = set()
    for value in values:
        for part in re.split(r"[;,|]", value or ""):
            part = _SEPARATORS.sub("", national_number(part.strip()) or "")
            if part:
                found.add(part[:14] if part.isdigit() and 14 <= len(part) <= 16 else part)
    return found


def _target_side(summary: dict, target: dict) -> Optional[str]:
    """
    Whether the call's target made it ("caller") or received it ("callee"):
    the side its number or IMEI is on, else what the file's direction says.
    None when neither tells: it is never guessed.
    """
    own = _identities(summary.get("target"), *target.get("numbers", []), target.get("imei"))
    sides = [side for side in ("caller", "callee")
             if own & _identities(summary.get(side), summary.get(f"{side}_imei"))]
    if len(sides) == 1:
        return sides[0]
    direction = (summary.get("direction") or "").casefold()
    if "saída" in direction:
        return "caller"
    return "callee" if "entrada" in direction else None


def with_inquiry_details(
    summary: Optional[dict], project: Optional[dict], targets: list[dict]
) -> Optional[dict]:
    """
    The call's summary with what the exports add to it: the inquiry's NUIPC
    (else the file's case) and NAI, the target's operator and IMEI (the one
    in the file, else the one written in the inquiry), and whether the target
    was the caller or the receiver. None when there is nothing to show.
    """
    call, project = summary or {}, project or {}
    target = _target_with(targets, call.get("target"))
    side = _target_side(call, target)
    details = {
        "nuipc": project.get("reference") or call.get("case"),
        "nai": project.get("nai"),
        "operadora": target.get("operator"),
        "imei": call.get(f"{side}_imei") or target.get("imei"),
        "direcao_chamada": {"caller": "Emissor", "callee": "Receptor"}.get(side),
    }
    return {**call, **{key: value for key, value in details.items() if value}} or None


def call_names(summary: dict, targets: list[dict], contacts: list[dict]) -> dict:
    """
    The names the project gives a call's numbers: its target's,
    and who is behind "De" and "Para" (a contact, else a target with that number).
    """
    people = contacts + targets
    return {
        "target_name": target_name(targets, summary.get("target")),
        "caller_name": target_name(people, summary.get("caller")),
        "callee_name": target_name(people, summary.get("callee")),
    }


def format_duration(seconds: Optional[int]) -> Optional[str]:
    """58 → "0:58"; 3725 → "1:02:05"."""
    if seconds is None:
        return None
    hours, rest = divmod(int(seconds), 3600)
    minutes, secs = divmod(rest, 60)
    return f"{hours}:{minutes:02d}:{secs:02d}" if hours else f"{minutes}:{secs:02d}"


def call_record_values(summary: Optional[dict]) -> dict[str, str]:
    """Summary field → value as shown, for every main field the record has."""
    values = {}
    for _label, key in FIELDS:
        value = (summary or {}).get(key)
        if key == "duration_seconds":
            value = format_duration(value)
        elif key in PHONE_FIELDS:
            value = national_number(value)
        if value not in (None, ""):
            values[key] = str(value)
    return values


def call_record_lines(summary: Optional[dict]) -> list[tuple[str, str]]:
    """(label, value) for every main field the record has."""
    values = call_record_values(summary)
    return [(label, values[key]) for label, key in FIELDS if key in values]


def _escape_markdown(text: str) -> str:
    for char in "\\`*_[]<>|":
        text = text.replace(char, "\\" + char)
    return text


def call_record_markdown(summary: Optional[dict]) -> str:
    """The section the Markdown exports start with ('' without a record)."""
    lines = call_record_lines(summary)
    if not lines:
        return ""
    items = "".join(f"- **{label}:** {_escape_markdown(value)}\n" for label, value in lines)
    return f"## {TITLE}\n\n{items}\n"


def call_record_prompt(summary: Optional[dict]) -> str:
    """
    What the summary is told about the call: who called whom, when and for
    how long (not the case, the target, the interception or the cells).
    """
    if not summary:
        return ""
    parts = [
        ("De", national_number(summary.get("caller"))),
        ("Para", national_number(summary.get("callee"))),
        ("Início", summary.get("start")),
        ("Duração", format_duration(summary.get("duration_seconds"))),
    ]
    known = [f"{label}: {value}" for label, value in parts if value]
    return ("Dados da chamada — " + "; ".join(known) + ".") if known else ""
