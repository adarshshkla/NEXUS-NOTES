"""
_ffmpeg_error_tail in services/video_notes_service.py.

Regression test for a real production bug: the "processing error" shown for
a failed video-notes job used to be `stderr[:400]` — but ffmpeg always opens
with a version/build banner, a `configuration:` line that alone runs past
400 characters, and one line per bundled library's version, so every
failure surfaced was just that boilerplate with the actual reason (e.g.
"No such file or directory") cut off before it ever appeared.
"""
from services.video_notes_service import _ffmpeg_error_tail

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
