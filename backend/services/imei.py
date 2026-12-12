"""
The handsets a call record names: each IMEI found in it, checked (length and
Luhn check digit) and its handset (brand and model, by the TAC: the first 8
digits, the model's type allocation code) looked up at imeicheck.com's free
TAC API when IMEI_LOOKUP_API_KEY is set. The IMEI is then sent there; the
answer is kept with the record, as the API's terms ask. Without the key no
IMEI leaves the server and the handset stays unknown.
"""
import logging
import re
from datetime import datetime, timezone
from typing import Optional

import httpx

logger = logging.getLogger(__name__)

# 14 digits: IMEI without its check digit; 15: IMEI; 16: IMEISV (software version).
_LENGTHS = {14: "imei_no_check_digit", 15: "imei", 16: "imeisv"}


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
    0 there); then the handset is taken from the record's online lookups
    (``online``, by full IMEI, see add_online_lookups).
    """
    digits = _digits(value)
    if not digits.isdigit() or len(digits) not in _LENGTHS:
        return None
    body = digits[:14]
    computed = check_digit(body)
    given = digits[14] if len(digits) == 15 else None
    tac = digits[:8]
    handset = (online or {}).get(body + computed) or {}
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
        "brand": handset.get("brand") or None,
        "model": handset.get("model") or None,
        # The marketing name, when it is not the model already.
        "other_names": (handset.get("name") or None)
        if handset.get("name") != handset.get("model") else None,
        "source": ONLINE_SOURCE if handset.get("brand") else None,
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
        found += [part for part in _parts(attributes.get(name)) if _is_imei(part)]
    return found


def _parts(value: Optional[str]) -> list[str]:
    """
    The identities a De or Para holds: one, or several joined by ';' or ','
    ("35854732960508;351911161047": the IMEI and the number).
    """
    return [part.strip() for part in re.split(r"[;,|]", value or "") if part.strip()]


def _is_imei(value: str) -> bool:
    # shortcut: 14 to 16 digits read as an IMEI (phone numbers seen have 12);
    # if a 15-digit phone number turns up, check its participant's type instead.
    digits = _digits(value)
    return digits.isdigit() and 14 <= len(digits) <= 16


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
    Look up online the record's IMEIs that were not looked up yet, keeping each answer in data["online_handsets"]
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
        if not info or info["full_imei"] in online:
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
    parts = _parts(value)
    own_imei = next((part for part in parts if _is_imei(part)), None)
    if own_imei:
        return own_imei
    number = _phone_digits(parts[0] if parts else None)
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
    among the participants). When De or Para is the IMEI, or holds it next to
    the number ("IMEI;number"), the IMEI is not shown as a number: the number
    is, or else the MSISDN of that participant type, if the file has one.
    The handset's brand and model, when looked up online, are in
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
        parts = _parts(value)
        if any(_is_imei(part) for part in parts):
            numbers = [part for part in parts if not _is_imei(part)]
            summary[key] = ";".join(numbers) or _party_number(party_type, participants)
    return summary


def _party_number(party_type: str, participants: list[dict]) -> Optional[str]:
    """The phone number (MSISDN) of a participant type, when De or Para is its IMEI."""
    return next(
        (p.get("Identificador_do_participante") for p in participants
         if str(p.get("Tipo_de_dados_do_participante", "")).strip().upper() == "MSISDN"
         and p.get("Tipo_de_participante") == party_type and p.get("Identificador_do_participante")),
        None,
    )
