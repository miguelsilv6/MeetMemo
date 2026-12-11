"""
The handsets a call record names: each IMEI found in it, checked (length and
Luhn check digit) and looked up by its TAC (the first 8 digits, the model's
type allocation code) in the Osmocom TAC database kept with the application.

The lookup is offline on purpose: no IMEI of a case leaves the server. The
database is community-maintained, so recent models may not be in it.
"""
import csv
import re
from functools import lru_cache
from pathlib import Path
from typing import Optional

TAC_DATABASE = Path(__file__).resolve().parents[1] / "data" / "tacdb.csv"

# 14 digits: IMEI without its check digit; 15: IMEI; 16: IMEISV (software version).
_LENGTHS = {14: "imei_no_check_digit", 15: "imei", 16: "imeisv"}


@lru_cache(maxsize=1)
def _tac_database() -> dict[str, dict]:
    with open(TAC_DATABASE, encoding="utf-8") as f:
        return {row["tac"]: row for row in csv.DictReader(l for l in f if not l.startswith("#"))}


def luhn_valid(digits: str) -> bool:
    """Whether the last digit is the Luhn check digit of the others (as in a 15-digit IMEI)."""
    total = 0
    for index, char in enumerate(reversed(digits)):
        n = int(char) * (2 if index % 2 else 1)
        total += n - 9 if n > 9 else n
    return total % 10 == 0


def analyse_imei(value: str) -> Optional[dict]:
    """What an IMEI tells: its kind, TAC, serial, whether its check digit holds, the handset."""
    digits = re.sub(r"[\s-]", "", value or "")
    if not digits.isdigit() or len(digits) not in _LENGTHS:
        return None
    tac = digits[:8]
    handset = _tac_database().get(tac)
    return {
        "imei": value,
        "kind": _LENGTHS[len(digits)],
        "tac": tac,
        "serial": digits[8:14],
        "check_digit_valid": luhn_valid(digits) if len(digits) == 15 else None,
        "software_version": digits[14:] if len(digits) == 16 else None,
        "brand": handset["brand"] or None if handset else None,
        "model": handset["model"] or None if handset else None,
        "other_names": handset["aka"] or None if handset else None,
    }


def _imeis(data: dict) -> list[str]:
    """
    Every IMEI value in a parsed record: an attribute named after the IMEI
    (of the root or of any element), or the identifier of an element whose
    data type is IMEI (a participant given by its IMEI).
    """
    found = []
    for attributes in [data.get("attributes", {})] + [
        element["attributes"] for element in data.get("elements", [])
    ]:
        typed = any(str(v).strip().upper() in ("IMEI", "IMEISV") for v in attributes.values())
        for name, value in attributes.items():
            if "imei" in name.lower() or (typed and name.startswith("Identificador")):
                if value and value not in found:
                    found.append(value)
    return found


def devices(data: dict) -> list[dict]:
    """The handsets of a parsed call record, one per distinct IMEI that reads as one."""
    return [info for info in map(analyse_imei, _imeis(data)) if info]
