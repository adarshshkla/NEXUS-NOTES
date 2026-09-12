"""
Duplicate-keyframe removal in services/video_notes_service.py.

Every keyframe kept costs ~1100 input tokens at the vision model (measured,
and flat regardless of image resolution — shrinking the JPEG saves bandwidth
but not one token). The periodic backstop in extract_keyframes fires on a
timer, so a lecturer talking over an unchanged board produces a run of frames
carrying no new information at ~1100 tokens each.

The risk being guarded against is the opposite error: the backstop exists so
that a board being filled in gradually still gets resampled, and a threshold
set too loosely would silently drop that writing from the notes. These tests
pin both directions.
"""
import io
import subprocess

import numpy as np
import pytest
from PIL import Image, ImageDraw

import services.video_notes_service as vns


def _ffmpeg_available() -> bool:
    try:
        return subprocess.run([vns.FFMPEG, "-version"], capture_output=True, timeout=10).returncode == 0
    except Exception:
        return False


needs_ffmpeg = pytest.mark.skipif(not _ffmpeg_available(), reason="ffmpeg not available")


def _board(lines, path=None, jitter=0):
    img = Image.new("RGB", (960, 540), "white")
    d = ImageDraw.Draw(img)
    y = 80
    for ln in lines:
        d.text((70 + jitter, y), ln, fill="black")
        y += 70
    if path:
        img.save(path)
    return img


def _gray_thumb(img):
    import cv2
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=85)
    arr = cv2.imdecode(np.frombuffer(buf.getvalue(), np.uint8), cv2.IMREAD_COLOR)
    gray = cv2.cvtColor(arr, cv2.COLOR_BGR2GRAY)
    return cv2.resize(gray, (vns._DUP_THUMB_PX, vns._DUP_THUMB_PX))


def _delta(a, b):
    import cv2
    return float(cv2.absdiff(_gray_thumb(a), _gray_thumb(b)).mean())


BASE = ["NEWTONS LAWS", "1. Inertia"]
PLUS_A_LINE = BASE + ["2. F = ma"]


def test_identical_boards_fall_below_the_duplicate_threshold():
    assert _delta(_board(BASE), _board(BASE)) < vns._DUPLICATE_FRAME_DELTA


def test_one_added_line_of_writing_stays_above_the_threshold():
    """The failure this prevents: a threshold tuned on 'looks about right'
    rather than measurement. At 64x64 a whole new line scored 0.0059, under
    the ~0.006 noise floor of video compression between identical frames —
    board writing would have been discarded as a duplicate."""
    delta = _delta(_board(BASE), _board(PLUS_A_LINE))
    assert delta > vns._DUPLICATE_FRAME_DELTA
    # Not marginally above it, either — real change must clear it decisively.
    assert delta > vns._DUPLICATE_FRAME_DELTA * 2


def test_thumbnail_is_large_enough_to_see_a_line_of_text():
    assert vns._DUP_THUMB_PX >= 128


@needs_ffmpeg
def test_static_stretch_collapses_but_every_writing_event_survives(tmp_path):
    frames_dir = tmp_path / "f"
    frames_dir.mkdir()

    idx = 0
    lines = list(BASE)
    for _ in range(12):                      # 36s of a completely static board
        _board(lines, str(frames_dir / f"d{idx:03d}.png")); idx += 1
    for extra in ["2. F = ma", "3. Action-Reaction"]:
        lines.append(extra)
        for _ in range(3):                   # each new line held for ~9s
            _board(lines, str(frames_dir / f"d{idx:03d}.png")); idx += 1

    video = str(tmp_path / "lecture.mp4")
    subprocess.run(
        [vns.FFMPEG, "-y", "-hide_banner", "-loglevel", "error",
         "-framerate", "1/3", "-i", str(frames_dir / "d%03d.png"),
         "-f", "lavfi", "-i", "sine=frequency=440:duration=54",
         "-c:v", "libx264", "-pix_fmt", "yuv420p", "-r", "15",
         "-c:a", "aac", "-shortest", video],
        capture_output=True, timeout=120,
    )

    kept = vns.extract_keyframes(video, 40)
    times = [f["time"] for f in kept]

    # The 36s static opening must not be sampled over and over...
    assert sum(1 for t in times if t < 36) <= 2, f"static stretch not collapsed: {times}"
    # ...but both moments new writing appeared must be represented.
    assert any(36 <= t < 45 for t in times), f"first writing event lost: {times}"
    assert any(t >= 45 for t in times), f"second writing event lost: {times}"


@needs_ffmpeg
def test_distinct_boards_are_all_kept(tmp_path):
    """Dedup must not eat a lecture that genuinely changes slides."""
    frames_dir = tmp_path / "f"
    frames_dir.mkdir()
    boards = [
        ["CROSS PRODUCT", "a x b = |a||b| sin(t)"],
        ["DOT PRODUCT", "a . b = |a||b| cos(t)"],
        ["AREA", "A = |a x b|"],
        ["TORQUE", "tau = r x F"],
    ]
    for i, b in enumerate(boards):
        _board(b, str(frames_dir / f"f{i:03d}.png"))

    video = str(tmp_path / "varied.mp4")
    subprocess.run(
        [vns.FFMPEG, "-y", "-hide_banner", "-loglevel", "error",
         "-framerate", "1/4", "-i", str(frames_dir / "f%03d.png"),
         "-f", "lavfi", "-i", "sine=frequency=440:duration=16",
         "-c:v", "libx264", "-pix_fmt", "yuv420p", "-r", "15",
         "-c:a", "aac", "-shortest", video],
        capture_output=True, timeout=120,
    )

    kept = vns.extract_keyframes(video, 12)
    assert len(kept) >= len(boards), f"distinct boards were discarded: {[f['time'] for f in kept]}"


@needs_ffmpeg
def test_dedup_does_not_trigger_the_even_sampling_fallback(tmp_path):
    """The fallback re-samples evenly when too few frames were captured. It
    must not fire just because duplicates were removed — that would pay
    ~1100 tokens each to send the very frames dedup discarded."""
    frames_dir = tmp_path / "f"
    frames_dir.mkdir()
    for i in range(10):
        _board(BASE, str(frames_dir / f"s{i:03d}.png"))

    video = str(tmp_path / "static.mp4")
    subprocess.run(
        [vns.FFMPEG, "-y", "-hide_banner", "-loglevel", "error",
         "-framerate", "1/3", "-i", str(frames_dir / "s%03d.png"),
         "-f", "lavfi", "-i", "sine=frequency=440:duration=30",
         "-c:v", "libx264", "-pix_fmt", "yuv420p", "-r", "15",
         "-c:a", "aac", "-shortest", video],
        capture_output=True, timeout=120,
    )

    kept = vns.extract_keyframes(video, 40)
    # One unchanging board is one frame's worth of information.
    assert len(kept) <= 3, f"a wholly static video produced {len(kept)} frames"
