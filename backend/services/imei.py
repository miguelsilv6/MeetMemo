"""
The handsets a call record names: each IMEI found in it, checked (length and
Luhn check digit) and looked up by its TAC (the first 8 digits, the model's
type allocation code) in the Osmocom TAC database kept with the application.

The database is community-maintained, so recent models may not be in it:
with IMEI_LOOKUP_API_KEY set, a TAC it does not know is looked up at
imeicheck.com's free TAC API (the IMEI is sent there), and the answer is kept
with the record. Without the key, no IMEI leaves the server. The
administrator can download it again from Osmocom (download_osmocom); the
downloaded one is kept in the database and replaces the bundled copy.
"""
import csv
import hashlib
import io
import logging
import re
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path
from typing import Optional

import httpx

logger = logging.getLogger(__name__)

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


def check_digit(body: str) -> str:
    """The Luhn check digit of an IMEI's first 14 digits (its 15th digit)."""
    return next(d for d in "0123456789" if luhn_valid(body + d))


def _digits(value: Optional[str]) -> str:
    return re.sub(r"[\s-]", "", value or "")


def analyse_imei(value: str, online: Optional[dict] = None) -> Optional[dict]:
    """
    What an IMEI tells. The check digit is worked out first from the first 14
    digits (Luhn), whatever the file gives as the 15th (networks often send a
    0 there); then the handset is looked up by the TAC, and, when the TAC
    database does not know it, among the record's online lookups (``online``,
    by full IMEI, see lookup_online).
    """
    digits = _digits(value)
    if not digits.isdigit() or len(digits) not in _LENGTHS:
        return None
    body = digits[:14]
    computed = check_digit(body)
    given = digits[14] if len(digits) == 15 else None
    tac = digits[:8]
    handset = _tac_database().get(tac)
    source = "tacdb" if handset else None
    found = (online or {}).get(body + computed) or {}
    if not handset and found.get("brand"):
        handset = {"brand": found["brand"], "model": found.get("model") or "",
                   "aka": found.get("name") or ""}
        source = ONLINE_SOURCE
    return {
        "imei": value,
        "kind": _LENGTHS[len(digits)],
        "full_imei": body + computed,
        "check_digit": computed,
        "given_check_digit": given,
        "tac": tac,
        "serial": digits[8:14],
        "check_digit_valid": given == computed if given is not None else None,
        "software_version": digits[14:] if len(digits) == 16 else None,
        "brand": handset["brand"] or None if handset else None,
        "model": handset["model"] or None if handset else None,
        "other_names": handset["aka"] or None if handset else None,
        "source": source,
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
    online = data.get("online_handsets")
    return [info for info in (analyse_imei(i, online) for i in _imeis(data)) if info]


def _all_party_imeis(data: dict) -> list[str]:
    """Every IMEI of the record: those devices() finds and a De or Para that is one."""
    attributes = data.get("attributes") or {}
    found = list(_imeis(data))
    for name in ("De", "Para"):
        value = attributes.get(name)
        if value and 14 <= len(_digits(value)) <= 16 and _digits(value).isdigit():
            found.append(value)
    return found


ONLINE_SOURCE = "imeicheck.com"
ONLINE_URL = "https://alpha.imeicheck.com/api/free_with_key/modelBrandName"


async def lookup_online(client: httpx.AsyncClient, key: str, imei: str) -> Optional[dict]:
    """
    The handset imeicheck.com's free TAC API names for a full (15-digit) IMEI:
    {"brand", "model", "name"}, {} when it does not know the TAC, or None when
    it could not answer (no key accepted, rate limit, network...).
    """
    try:
        response = await client.get(
            ONLINE_URL, params={"key": key, "imei": imei, "format": "json"}, timeout=15.0
        )
    except httpx.HTTPError as e:
        logger.warning("IMEI lookup at %s failed: %s", ONLINE_SOURCE, e)
        return None
    if response.status_code == 400:  # unknown TAC (or the same unknown one again)
        return {}
    try:
        body = response.json() if response.status_code == 200 else None
    except ValueError:
        body = None
    found = (body or {}).get("object") if isinstance(body, dict) else None
    if not isinstance(found, dict) or not found.get("brand"):
        logger.warning("IMEI lookup at %s: HTTP %s", ONLINE_SOURCE, response.status_code)
        return None
    return {k: str(found.get(k) or "").strip() for k in ("brand", "model", "name")}


async def add_online_lookups(data: dict, client: httpx.AsyncClient, key: Optional[str]) -> bool:
    """
    Look up online the record's IMEIs the TAC database does not know and that
    were not looked up yet, keeping each answer in data["online_handsets"]
    (with the record, as the API's terms ask). Returns whether any was added.
    """
    if not key:
        return False
    online = data.setdefault("online_handsets", {})
    added = False
    for value in _all_party_imeis(data):
        info = analyse_imei(value, online)
        # shortcut: an unknown TAC is kept as such and never asked again (the API
        # blocks repeats of unknown TACs); clear online_handsets to retry.
        if not info or info["brand"] or info["full_imei"] in online:
            continue
        found = await lookup_online(client, key, info["full_imei"])
        if found is None:
            continue
        online[info["full_imei"]] = {
            **found, "looked_up_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        }
        added = True
    return added


def _phone_digits(value: Optional[str]) -> str:
    """A number's digits without the international prefix ("+351..." and "00351..." → "351...")."""
    digits = re.sub(r"\D", "", value or "")
    return digits[2:] if (value or "").strip().startswith("00") else digits


def _party_imei(value: Optional[str], party_type: str, participants: list[dict]) -> Optional[str]:
    # shortcut: a De/Para of 14 to 16 digits is read as an IMEI (phone numbers seen
    # have 12); if a 15-digit phone number turns up, check its participant's type instead.
    if 14 <= len(_digits(value)) <= 16 and _digits(value).isdigit():
        return value
    number = _phone_digits(value)
    own = next(
        (p.get("Tipo_de_participante") for p in participants
         if number and _phone_digits(p.get("Identificador_do_participante")) == number),
        party_type,
    )
    return next(
        (p.get("Identificador_do_participante") for p in participants
         if str(p.get("Tipo_de_dados_do_participante", "")).strip().upper() in ("IMEI", "IMEISV")
         and p.get("Tipo_de_participante") == own and p.get("Identificador_do_participante")),
        None,
    )


def summary_with_imeis(data: dict) -> dict:
    """
    The record's summary with the IMEI of the caller ("De (IMEI)") and of the
    callee ("Para (IMEI)"), as full IMEIs (check digit worked out). An IMEI is
    the De or Para itself, or a participant typed IMEI of the same participant
    type as that number (type 1 for De and 2 for Para when the number is not
    among the participants). When De or Para is the IMEI, it is no longer shown
    as a number: the MSISDN of that participant type is, if the file has one.
    The handset's brand and model, when the TAC database knows them, are in
    caller_device and callee_device.
    """
    summary = dict(data.get("summary") or {})
    attributes = data.get("attributes") or {}
    participants = [
        e["attributes"] for e in data.get("elements", []) if e.get("tag") == "Participantes_do_produto"
    ]
    online = data.get("online_handsets")
    for key, attribute, party_type in (("caller", "De", "1"), ("callee", "Para", "2")):
        value = attributes.get(attribute)
        found = _party_imei(value, party_type, participants)
        info = analyse_imei(found, online) if found else None
        summary[f"{key}_imei"] = info["full_imei"] if info else None
        device = " ".join(v for v in (info and (info["brand"], info["model"])) or () if v)
        summary[f"{key}_device"] = device or None
        if found and found == value:
            summary[key] = _party_number(party_type, participants)
    return summary


def _party_number(party_type: str, participants: list[dict]) -> Optional[str]:
    """The phone number (MSISDN) of a participant type, when De or Para is its IMEI."""
    return next(
        (p.get("Identificador_do_participante") for p in participants
         if str(p.get("Tipo_de_dados_do_participante", "")).strip().upper() == "MSISDN"
         and p.get("Tipo_de_participante") == party_type and p.get("Identificador_do_participante")),
        None,
    )
