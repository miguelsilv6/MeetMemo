"""Renaming an audio changes only the name shown: any text, no extension needed."""
import pytest
from models import RenameJobRequest
from pydantic import ValidationError


def test_any_name_goes_without_an_extension():
    assert RenameJobRequest(file_name="Chamada 2414 (alvo)").file_name == "Chamada 2414 (alvo)"
    assert RenameJobRequest(file_name="  Escuta\n#3 – João  ").file_name == "Escuta #3 – João"


def test_an_empty_name_is_refused():
    with pytest.raises(ValidationError):
        RenameJobRequest(file_name=" \n\t ")
