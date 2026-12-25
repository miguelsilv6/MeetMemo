"""
Renaming speakers: names are applied to the transcript as it is now, leaving
the earlier version (for the edit history) untouched, and the channels of a
call transcribed per channel follow the new names while keeping the label
they were transcribed with.
"""
from services.speaker_service import rename_channel_speakers, rename_speakers


def test_renaming_changes_only_the_speakers_and_not_the_version_before():
    before = [
        {"speaker": "SPEAKER_00", "start": "0.00", "end": "2.00", "text": "Bom dia, fala a Ana."},
        {"speaker": "SPEAKER_01", "start": "2.00", "end": "4.00", "text": "Olá."},
    ]

    once = rename_speakers(before, {"SPEAKER_00": "Ana"})
    twice = rename_speakers(once, {"Ana": "Ana Silva", "SPEAKER_01": "Bruno"})

    assert [(s["speaker"], s["text"]) for s in once] == [
        ("Ana", "Bom dia, fala a Ana."), ("SPEAKER_01", "Olá.")]
    assert [s["speaker"] for s in twice] == ["Ana Silva", "Bruno"]
    assert [s["speaker"] for s in before] == ["SPEAKER_00", "SPEAKER_01"]


def test_channels_show_the_new_names_and_keep_their_label():
    data = {"language_detection": {"channels": [
        {"channel": 0, "speaker": "SPEAKER_00", "language": "pt"},
        {"channel": 1, "speaker": "SPEAKER_01", "language": "ro"},
    ]}}

    assert rename_channel_speakers(data, {"SPEAKER_00": "Ana"}) is True
    assert rename_channel_speakers(data, {"Ana": "Ana Silva", "SPEAKER_01": "SPEAKER_01"})
    channels = data["language_detection"]["channels"]
    assert [(c["speaker"], c.get("display_name")) for c in channels] == [
        ("SPEAKER_00", "Ana Silva"), ("SPEAKER_01", None)]
    # Nothing to rename, or a call not transcribed per channel.
    assert rename_channel_speakers(data, {"Carlos": "Rui"}) is False
    assert rename_channel_speakers({"language_detection": {}}, {"SPEAKER_00": "Ana"}) is False
    assert rename_channel_speakers(None, {"SPEAKER_00": "Ana"}) is False
