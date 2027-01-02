"""
Waveform peak extraction utilities.

This module computes a downsampled min/max peak envelope for a time range
of an audio file, used to render the audio player's waveform (mixed or per
channel) and the split-segment scrubber.
"""
import wave
from functools import lru_cache
from io import BytesIO

import numpy as np
from pydub import AudioSegment


def _open_wav(file_path: str) -> wave.Wave_read:
    """The audio as PCM: read from disk or, in another encoding (A-law, ...), decoded."""
    try:
        return wave.open(file_path, "rb")
    except (wave.Error, EOFError):
        # shortcut: decoded whole in memory; stream it from ffmpeg if long ones turn up.
        return wave.open(
            AudioSegment.from_file(file_path).export(BytesIO(), format="wav"), "rb"
        )


def _read_frames(wav: wave.Wave_read, count: int) -> np.ndarray:
    """The next ``count`` frames in [-1, 1], one column per channel."""
    width, channels = wav.getsampwidth(), wav.getnchannels()
    data = wav.readframes(count)
    data = data[:len(data) - len(data) % (width * channels)]
    if width == 1:  # unsigned
        samples = np.frombuffer(data, np.uint8).astype(np.float32) - 128
    elif width == 3:
        padded = np.zeros((len(data) // 3, 4), np.uint8)
        padded[:, 1:] = np.frombuffer(data, np.uint8).reshape(-1, 3)
        samples, width = padded.view("<i4"), 4
    else:
        samples = np.frombuffer(data, f"<i{width}")
    return samples.reshape(-1, channels).astype(np.float32) / (1 << (8 * width - 1))


def _peak(samples: np.ndarray) -> dict:
    return {"min": float(samples.min()), "max": float(samples.max())}


# An audio never changes once stored, and each opening of its page asks for the same
# envelope, which takes reading the whole file.
@lru_cache(maxsize=64)
def compute_waveform(
    file_path: str,
    start: float,
    end: float,
    buckets: int = 100,
    split_channels: bool = False,
) -> dict:
    """
    Compute min/max peak pairs for a time range of an audio file.

    The slice is normalized to [-1, 1] and split into `buckets` equal-width
    chunks, each reduced to its min and max sample value — enough to draw a
    waveform without shipping raw PCM. `peaks` is always the downmixed
    (mono) envelope; with `split_channels`, `channel_peaks` also holds one
    envelope per channel, in channel order (left, right, ...).

    Args:
        file_path: Path to the audio file on disk
        start: Range start in seconds
        end: Range end in seconds
        buckets: Number of peak pairs to produce per envelope
        split_channels: Also compute one envelope per channel

    Returns:
        {"channels": int, "peaks": [...], "channel_peaks": [[...], ...]?}
        where each peak is {"min": float, "max": float} in [-1, 1]. The
        envelopes are empty if the range is empty or invalid.
    """
    with _open_wav(file_path) as wav:
        channels, rate = wav.getnchannels(), wav.getframerate()
        result: dict = {"channels": channels, "peaks": []}
        if split_channels:
            result["channel_peaks"] = [[] for _ in range(channels)]

        first = max(0, int(start * rate))
        count = min(wav.getnframes(), int(end * rate)) - first
        if count <= 0:
            return result

        wav.setpos(first)
        bucket_size = max(1, count // buckets)
        # One bucket at a time: a long recording is never whole in memory.
        for _ in range(min(buckets, count)):
            frames = _read_frames(wav, bucket_size)
            if not len(frames):
                break
            result["peaks"].append(_peak(frames.mean(axis=1)))
            if split_channels:
                for channel in range(channels):
                    result["channel_peaks"][channel].append(_peak(frames[:, channel]))
    return result
