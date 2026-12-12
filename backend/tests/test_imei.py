"""IMEIs of a call record: found wherever the file puts them, checked, and looked up offline."""
from services.imei import analyse_imei, devices, luhn_valid

# The Oppo N1's TAC (in the Osmocom database), serial 123456, check digit 9.
IMEI = "356759041234569"


def test_the_check_digit_is_verified():
    assert luhn_valid("490154203237518")  # the GSMA's example IMEI
    assert not luhn_valid("490154203237519")


def test_an_imei_names_its_handset():
    info = analyse_imei(IMEI)
    assert (info["kind"], info["tac"], info["serial"]) == ("imei", "35675904", "123456")
    assert info["check_digit_valid"] is True
    assert (info["brand"], info["model"]) == ("Oppo", "N1")


def test_imeisv_and_unknown_or_bad_values():
    info = analyse_imei("3567590412345601")
    assert (info["kind"], info["software_version"], info["check_digit_valid"]) == (
        "imeisv", "01", None
    )
    unknown = analyse_imei("000000001234560")
    assert unknown["brand"] is None and unknown["model"] is None
    assert analyse_imei("351912052349") is None  # a phone number, not an IMEI
    assert analyse_imei("abc") is None


def test_imeis_are_found_as_attributes_or_typed_participants():
    data = {
        "attributes": {"IMEI_do_alvo": IMEI, "De": "351912052349"},
        "elements": [
            {"tag": "Participantes_do_produto", "attributes": {
                "Tipo_de_dados_do_participante": "IMEI",
                "Identificador_do_participante": "490154203237518"}},
            {"tag": "Participantes_do_produto", "attributes": {
                "Tipo_de_dados_do_participante": "MSISDN",
                "Identificador_do_participante": "351915592482"}},
            {"tag": "Outro", "attributes": {"IMEI": IMEI}},  # the same one again
        ],
    }
    assert [d["imei"] for d in devices(data)] == [IMEI, "490154203237518"]


def test_the_check_digit_is_worked_out_before_the_lookup():
    from services.imei import check_digit
    assert check_digit("49015420323751") == "8"
    # Sent with a 0 in place of its check digit, as networks often do: still the Oppo N1.
    info = analyse_imei("356759041234560")
    assert (info["full_imei"], info["check_digit"], info["given_check_digit"]) == (
        IMEI, "9", "0"
    )
    assert info["check_digit_valid"] is False
    assert (info["brand"], info["model"]) == ("Oppo", "N1")
    short = analyse_imei("35675904123456")  # 14 digits, without one
    assert (short["full_imei"], short["check_digit_valid"]) == (IMEI, None)


def _record(de, para, participants=()):
    return {
        "attributes": {"De": de, "Para": para},
        "summary": {"caller": de, "callee": para},
        "elements": [{"tag": "Participantes_do_produto", "attributes": p} for p in participants],
    }


def test_the_caller_and_callee_imeis():
    from services.imei import summary_with_imeis
    participants = [
        {"Tipo_de_participante": "1", "Tipo_de_dados_do_participante": "MSISDN",
         "Identificador_do_participante": "351912052349"},
        {"Tipo_de_participante": "1", "Tipo_de_dados_do_participante": "IMEI",
         "Identificador_do_participante": "35675904123456"},
        {"Tipo_de_participante": "2", "Tipo_de_dados_do_participante": "MSISDN",
         "Identificador_do_participante": "351915592482"},
    ]
    summary = summary_with_imeis(_record("351912052349", "+351915592482", participants))
    assert summary["caller"] == "351912052349" and summary["caller_imei"] == IMEI
    assert summary["callee"] == "+351915592482" and summary["callee_imei"] is None

    # The IMEI is the Para itself: shown as "Para (IMEI)", not as a number.
    summary = summary_with_imeis(_record("351912052349", "356759041234560"))
    assert (summary["callee"], summary["callee_imei"]) == (None, IMEI)
    assert summary["caller_imei"] is None


def test_an_imei_as_de_gives_way_to_its_number_and_names_the_handset():
    from services.imei import summary_with_imeis
    participants = [
        {"Tipo_de_participante": "1", "Tipo_de_dados_do_participante": "MSISDN",
         "Identificador_do_participante": "351912052349"},
    ]
    summary = summary_with_imeis(_record("356759041234560", "351915592482", participants))
    assert (summary["caller"], summary["caller_imei"]) == ("351912052349", IMEI)
    assert summary["caller_device"] == "Oppo N1" and summary["callee_device"] is None
