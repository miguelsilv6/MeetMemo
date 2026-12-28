"""
The main fields of an audio's call record (see services/call_record.py), as
text for the exports and the summary.
"""
import re
from typing import Optional

TITLE = "Dados da chamada"

# (label, summary field), in the order shown.
FIELDS = (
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


def target_name(targets: list[dict], number: Optional[str]) -> Optional[str]:
    """The name of the project target that has this number (with or without 351), or None."""
    wanted = national_number(number)
    if not wanted:
        return None
    return next((target["name"] for target in targets
                 if wanted in (national_number(n) for n in target.get("numbers", []))), None)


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


# The inquiry's markers of the Word export, with their labels (see case_values).
CASE_FIELDS = (
    ("NUIPC", "nuipc"),
    ("NAI", "nai"),
    ("Operadora", "operadora"),
    ("IMEI", "imei"),
    ("Data e hora de início", "data_hora_inicio"),
    ("Direção da chamada", "direcao_chamada"),
)


def case_values(project: Optional[dict], summary: Optional[dict],
                targets: Optional[list[dict]] = None) -> dict[str, str]:
    """
    The inquiry's values for the export: the project's NUIPC (its reference),
    NAI and operator, and from the call the target's IMEI, the start and
    whether the target was the caller ("Emissor") or the callee ("Receptor").
    """
    project, summary = project or {}, summary or {}
    numbers = [summary.get("target")] + [n for t in targets or [] for n in t.get("numbers", [])]

    def plain(number):
        return _SEPARATORS.sub("", national_number(number) or "")

    wanted = {plain(n) for n in numbers if n}
    side = ("caller" if plain(summary.get("caller")) in wanted
            else "callee" if plain(summary.get("callee")) in wanted else None)
    imeis = [summary.get(f"{party}_imei") for party in ("caller", "callee")]
    known = [imei for imei in imeis if imei]
    values = {
        "nuipc": project.get("reference"),
        "nai": project.get("nai"),
        "operadora": project.get("operator"),
        # Without knowing the target's side, its IMEI is the only one the record has.
        "imei": summary.get(f"{side}_imei") if side else (known[0] if len(known) == 1 else None),
        "data_hora_inicio": summary.get("start"),
        "direcao_chamada": {"caller": "Emissor", "callee": "Receptor"}.get(
            side, summary.get("direction")),
    }
    return {key: str(value) for key, value in values.items() if value not in (None, "")}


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
