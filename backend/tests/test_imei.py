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
