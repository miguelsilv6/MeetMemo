"""Renaming the speakers of a transcript."""


def rename_channel_speakers(transcription_data: dict, mapping: dict[str, str]) -> bool:
    """
    Show renamed speakers on the channels of a call transcribed per channel.

    Each channel's ``speaker`` stays the label it was transcribed with (the
    raw record); its ``display_name`` follows the renames, so SPEAKER_00 ->
    Ana -> Ana Silva works. Returns whether anything changed.
    """
    channels = ((transcription_data or {}).get("language_detection") or {}).get("channels") or []
    changed = False
    for channel in channels:
        current = channel.get("display_name") or channel.get("speaker")
        if current in mapping and mapping[current] != current:
            channel["display_name"] = mapping[current]
            changed = True
    return changed


def rename_speakers(segments: list[dict], mapping: dict[str, str]) -> list[dict]:
    """The transcript's segments with the speakers renamed (the ones given stay as they are)."""
    return [
        {**segment, "speaker": mapping[segment["speaker"]]}
        if segment.get("speaker") in mapping else segment
        for segment in segments
    ]
