"""
The handsets a call record names: each IMEI found in it, checked (length and
Luhn check digit) and looked up by its TAC (the first 8 digits, the model's
type allocation code) in the Osmocom TAC database kept with the application.

The lookup is offline on purpose: no IMEI of a case leaves the server. The
database is community-maintained, so recent models may not be in it. The
administrator can download it again from Osmocom (download_osmocom); the
downloaded one is kept in the database and replaces the bundled copy.
"""
import csv
import hashlib
import io
import re
from functools import lru_cache
from pathlib import Path
from typing import Optional

import httpx

TAC_DATABASE = Path(__file__).resolve().parents[1] / "data" / "tacdb.csv"

# Osmocom serves it over plain HTTP only (its HTTPS certificate names another
# host), so what comes back is checked before it replaces anything.
OSMOCOM_EXPORT_URL = "http://tacdb.osmocom.org/export/tacdb.csv"
_OSMOCOM_TITLE = "Osmocom TAC database"
_MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024
# The bundled copy has ~22,500; far fewer means a truncated or wrong file.
MIN_ENTRIES = 10_000
_HEADER = (
    "# Osmocom TAC database (http://tacdb.osmocom.org), CC-BY-SA v3.0 (c) Harald Welte 2016.\n"
    "# Trimmed to tac, brand, model and other names (aka).\n"
)

# The database downloaded by the administrator, once loaded; None: the bundled copy.
_downloaded: Optional[dict[str, dict]] = None


class TacDatabaseError(ValueError):
    """The download is not an Osmocom TAC database that can be used."""


def read_trimmed(text: str) -> dict[str, dict]:
    """A trimmed TAC CSV (as data/tacdb.csv) by TAC."""
    lines = (line for line in io.StringIO(text) if not line.startswith("#"))
    return {row["tac"]: row for row in csv.DictReader(lines)}


# 14 digits: IMEI without its check digit; 15: IMEI; 16: IMEISV (software version).
_LENGTHS = {14: "imei_no_check_digit", 15: "imei", 16: "imeisv"}


@lru_cache(maxsize=1)
def _bundled() -> dict[str, dict]:
    return read_trimmed(TAC_DATABASE.read_text(encoding="utf-8"))


def _tac_database() -> dict[str, dict]:
    return _downloaded if _downloaded is not None else _bundled()


def use_downloaded(content: Optional[str]) -> int:
    """Look IMEIs up in a downloaded database (trimmed CSV), or the bundled one for None."""
    global _downloaded  # pylint: disable=global-statement
    _downloaded = read_trimmed(content) if content else None
    return len(_tac_database())


def bundled_status() -> dict:
    """The copy that ships with the application, as the admin panel shows it."""
    return {
        "source": "bundled",
        "entries": len(_bundled()),
        "sha256": hashlib.sha256(TAC_DATABASE.read_bytes()).hexdigest(),
        "source_url": OSMOCOM_EXPORT_URL,
        "updated_by": None,
        "updated_at": None,
    }


def trim_osmocom_export(raw: bytes) -> tuple[str, int]:
    """
    The Osmocom export (a title line, a header, then tac, brand, model, ...,
    aka) trimmed as the bundled copy is, and how many TACs it has.

    Raises:
        TacDatabaseError: Not that export, or far too few TACs in it.
    """
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError as e:
        raise TacDatabaseError("The download is not UTF-8 text") from e
    lines = text.splitlines()
    if len(lines) < 2 or not lines[0].startswith(_OSMOCOM_TITLE):
        raise TacDatabaseError("The download is not the Osmocom TAC database export")
    if not lines[1].lower().startswith("tac,"):
        raise TacDatabaseError("The export's columns are not the expected ones")
    rows: dict[str, tuple[str, str, str]] = {}
    for row in csv.reader(lines[2:]):
        tac = row[0].strip() if row else ""
        if len(row) >= 3 and re.fullmatch(r"\d{8}", tac):
            aka = row[7].strip() if len(row) > 7 else ""
            rows.setdefault(tac, (row[1].strip(), row[2].strip(), aka))
    if len(rows) < MIN_ENTRIES:
        raise TacDatabaseError(
            f"The export has only {len(rows)} TACs (at least {MIN_ENTRIES} expected)"
        )
    out = io.StringIO()
    out.write(_HEADER)
    writer = csv.writer(out, lineterminator="\n")
    writer.writerow(["tac", "brand", "model", "aka"])
    for tac in sorted(rows):
        writer.writerow([tac, *rows[tac]])
    return out.getvalue(), len(rows)


async def download_osmocom(timeout: float = 60.0) -> bytes:
    """
    The Osmocom export as downloaded (at most 20 MB).

    Raises:
        TacDatabaseError: Unreachable, an HTTP error or too big.
    """
    try:
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as client:
            async with client.stream("GET", OSMOCOM_EXPORT_URL) as response:
                response.raise_for_status()
                chunks, size = [], 0
                async for chunk in response.aiter_bytes():
                    size += len(chunk)
                    if size > _MAX_DOWNLOAD_BYTES:
                        raise TacDatabaseError("The download is larger than 20 MB")
                    chunks.append(chunk)
                return b"".join(chunks)
    except httpx.HTTPError as e:
        raise TacDatabaseError(f"Could not download the Osmocom TAC database: {e}") from e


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
