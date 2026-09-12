"""
_ffmpeg_error_tail in services/video_notes_service.py.

Regression test for a real production bug: the "processing error" shown for
a failed video-notes job used to be `stderr[:400]` — but ffmpeg always opens
with a version/build banner, a `configuration:` line that alone runs past
400 characters, and one line per bundled library's version, so every
failure surfaced was just that boilerplate with the actual reason (e.g.
"No such file or directory") cut off before it ever appeared.
"""
import os
import random
import subprocess

import pytest

from services.video_notes_service import (
    FFMPEG,
    AudioTooCorruptedError,
    _ffmpeg_error_tail,
    _probe_duration,
    extract_audio,
    get_video_duration,
    slice_audio_chunk,
)


def _ffmpeg_available() -> bool:
    try:
        return subprocess.run([FFMPEG, "-version"], capture_output=True, timeout=10).returncode == 0
    except Exception:
        return False


# Only the real-ffmpeg integration tests below need this — the pure string-
# manipulation tests above run anywhere with no ffmpeg dependency at all.
needs_ffmpeg = pytest.mark.skipif(not _ffmpeg_available(), reason="ffmpeg binary not available in this environment")

_REAL_FFMPEG_STDERR = """ffmpeg version 8.1-essentials_build-www.gyan.dev Copyright (c) 2000-2026 the FFmpeg developers
  built with gcc 15.2.0 (Rev11, Built by MSYS2 project)
  configuration: --enable-gpl --enable-version3 --enable-static --disable-w32threads --disable-autodetect --enable-cairo --enable-fontconfig --enable-iconv --enable-gnutls --enable-libxml2 --enable-gmp --enable-bzlib --enable-lzma --enable-zlib --enable-libsrt --enable-libssh --enable-libzmq --enable-avisynth --enable-sdl2 --enable-libwebp --enable-libx264 --enable-libx265
  libavutil      60. 26.100 / 60. 26.100
  libavcodec     62. 28.100 / 62. 28.100
  libavformat    62. 12.100 / 62. 12.100
  libavdevice    62.  3.100 / 62.  3.100
  libavfilter    11. 14.100 / 11. 14.100
  libswscale      9.  5.100 /  9.  5.100
  libswresample   6.  3.100 /  6.  3.100
[in#0 @ 000001f39b217600] Error opening input: No such file or directory
Error opening input file some_video.mp4.
Error opening input files: No such file or directory"""


def test_old_bug_the_first_400_chars_is_pure_banner():
    """Documents exactly why the old `stderr[:400]` was useless — it never
    reached the real error at all."""
    assert "Error opening input" not in _REAL_FFMPEG_STDERR[:400]


def test_error_tail_surfaces_the_real_reason():
    result = _ffmpeg_error_tail(_REAL_FFMPEG_STDERR)
    assert "Error opening input: No such file or directory" in result


def test_error_tail_drops_the_banner_and_library_versions():
    result = _ffmpeg_error_tail(_REAL_FFMPEG_STDERR)
    assert "ffmpeg version" not in result
    assert "configuration:" not in result
    assert "libavcodec" not in result


def test_falls_back_to_raw_tail_if_every_line_looks_like_banner():
    """If ffmpeg's stderr is somehow nothing but banner lines (e.g. it
    crashed before printing anything else), still return something useful
    rather than an empty string."""
    banner_only = "\n".join(_REAL_FFMPEG_STDERR.splitlines()[:8])
    assert _ffmpeg_error_tail(banner_only) != ""


# ── Integration tests: real ffmpeg, real files ──────────────────────────
# These exercise the actual fix end-to-end (not just the string-formatting
# helper above) against the real production bug: a video whose moov/index
# atom is corrupted used to make every one of a video's chunks fail
# identically — extract_audio_chunk re-opened the whole (broken) video for
# each chunk — burying the real ffmpeg error under thousands of lines of
# per-packet "[h264 @ ...] Invalid NAL unit size" noise. Fixed by extracting
# audio once (services/video_notes_service.py's process_video no longer
# calls a per-chunk extractor at all) and slicing chunks from that clean
# file instead.

@pytest.fixture
def clean_video(tmp_path):
    path = str(tmp_path / "clean.mp4")
    subprocess.run(
        [FFMPEG, "-y", "-f", "lavfi", "-i", "testsrc=duration=20:size=320x240:rate=15",
         "-f", "lavfi", "-i", "sine=frequency=440:duration=20",
         "-c:v", "libx264", "-c:a", "aac", "-shortest", "-loglevel", "error", path],
        capture_output=True, timeout=60,
    )
    return path


@pytest.fixture
def moov_corrupted_video(clean_video):
    """A video whose container index is corrupted but whose header is
    otherwise well-formed enough to locate — the actual failure mode
    reproduced from the real incident, not just scattered bit-rot (which
    the resilience flags on extract_audio already tolerate fine)."""
    with open(clean_video, "rb") as f:
        data = bytearray(f.read())

    # Walk top-level boxes to find moov's byte range instead of hardcoding
    # an offset — robust to whatever exact size this ffmpeg build produces.
    i = 0
    moov_start = moov_size = None
    while i < len(data) - 8:
        size = int.from_bytes(data[i:i + 4], "big")
        box = data[i + 4:i + 8]
        if box == b"moov":
            moov_start, moov_size = i, size
            break
        if size < 8:
            break
        i += size
    assert moov_start is not None, "test fixture video has no moov box to corrupt"

    rng = random.Random(7)
    for _ in range(150):
        idx = rng.randint(moov_start + 8, moov_start + moov_size - 1)
        data[idx] = rng.randint(0, 255)

    corrupted_path = clean_video.replace("clean.mp4", "moov_corrupt.mp4")
    with open(corrupted_path, "wb") as f:
        f.write(data)
    return corrupted_path


@needs_ffmpeg
def test_extract_then_slice_produces_correct_chunks(clean_video, tmp_path):
    """The new architecture: one extract_audio() call, then slice_audio_chunk()
    per segment — the happy path process_video() now takes."""
    full_audio = extract_audio(clean_video, str(tmp_path / "full.mp3"))
    assert os.path.getsize(full_audio) > 0

    chunk0 = slice_audio_chunk(full_audio, str(tmp_path / "c0.mp3"), 0, 10)
    chunk1 = slice_audio_chunk(full_audio, str(tmp_path / "c1.mp3"), 10, 10)
    assert os.path.getsize(chunk0) > 0
    assert os.path.getsize(chunk1) > 0


def _corrupt_mdat(source_path: str, out_path: str, *, every_nth_byte: int, seed: int) -> str:
    """Corrupt the media payload (mdat) while leaving the container header
    intact — the file still opens and reports its duration, but its packets
    decode to garbage. `every_nth_byte` controls severity."""
    with open(source_path, "rb") as f:
        data = bytearray(f.read())

    i = 0
    mdat_start = mdat_size = None
    while i < len(data) - 8:
        size = int.from_bytes(data[i:i + 4], "big")
        if data[i + 4:i + 8] == b"mdat":
            mdat_start, mdat_size = i, size
            break
        if size < 8:
            break
        i += size
    assert mdat_start is not None, "test fixture video has no mdat box to corrupt"

    rng = random.Random(seed)
    for idx in range(mdat_start + 8, mdat_start + mdat_size, every_nth_byte):
        data[idx] = rng.randint(0, 255)

    with open(out_path, "wb") as f:
        f.write(data)
    return out_path


@pytest.fixture
def severely_corrupted_audio_video(clean_video):
    """Nearly every audio frame undecodable — ffmpeg's own decode-error-rate
    ceiling (default 2/3) trips on this, which is exactly what aborted a real
    user's 41-minute lecture mid-pipeline."""
    return _corrupt_mdat(clean_video, clean_video.replace("clean.mp4", "aac_severe.mp4"),
                         every_nth_byte=12, seed=5)


@pytest.fixture
def mildly_corrupted_audio_video(clean_video):
    """Scattered bad packets — the common, genuinely recoverable case."""
    return _corrupt_mdat(clean_video, clean_video.replace("clean.mp4", "aac_mild.mp4"),
                         every_nth_byte=600, seed=11)


@needs_ffmpeg
def test_partially_corrupt_audio_is_salvaged_instead_of_failing_the_job(mildly_corrupted_audio_video, tmp_path):
    """ffmpeg aborts the entire run once >2/3 of frames fail to decode, which
    threw away the good remainder. Ordinary scattered corruption must still
    produce usable audio."""
    out = extract_audio(mildly_corrupted_audio_video, str(tmp_path / "salvaged.mp3"))
    assert _probe_duration(out) > 0


@needs_ffmpeg
def test_salvaged_audio_keeps_the_original_timeline(mildly_corrupted_audio_video, tmp_path):
    """Dropped packets compact the output, which would silently shift every
    downstream 15-minute chunk boundary and misalign diagrams against the
    transcript. Undecodable gaps must be silence-filled, not removed."""
    source_duration = get_video_duration(mildly_corrupted_audio_video)
    out = extract_audio(mildly_corrupted_audio_video, str(tmp_path / "aligned.mp3"))
    assert _probe_duration(out) == pytest.approx(source_duration, abs=1.0)


@needs_ffmpeg
def test_unrecoverable_audio_raises_an_actionable_error(severely_corrupted_audio_video, tmp_path):
    """When almost nothing decodes, transcribing it would burn API quota to
    produce nonsense. Say what's wrong and what to do instead."""
    with pytest.raises(AudioTooCorruptedError) as exc_info:
        extract_audio(severely_corrupted_audio_video, str(tmp_path / "doomed.mp3"))

    message = str(exc_info.value)
    # Assert on what the message must accomplish, not its exact phrasing:
    # quantify the damage, and say what to do about it.
    assert "%" in message
    assert "decoded" in message
    assert "Re-download" in message
    # A short fixture must not render as "0 minutes long" — that reads like
    # the error itself is broken.
    assert "0 minutes" not in message


@needs_ffmpeg
def test_moov_corruption_fails_once_with_a_clear_error_not_thousands_of_lines(moov_corrupted_video):
    """This is the actual bug from the real incident: a corrupted container
    index used to make process_video() re-attempt the same doomed decode
    for every chunk (each retried up to 3x), burying the real error. Now
    there's exactly one extraction attempt for the whole video, and its
    error is short and states the real reason."""
    with pytest.raises(RuntimeError) as exc_info:
        extract_audio(moov_corrupted_video, moov_corrupted_video + ".mp3")

    message = str(exc_info.value)
    # The real, useful reason must be in there...
    assert "header" in message.lower() or "invalid data" in message.lower()
    # ...and it must actually be short — not a wall of repeated per-packet
    # warnings (the -loglevel error flag's whole job).
    assert message.count("\n") < 15
