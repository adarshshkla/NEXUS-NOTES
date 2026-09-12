"""
Video-to-Notes Pipeline v5 — GROQ WHISPER + GEMINI PRO
================================================
Speed:  Groq Whisper large-v3-turbo transcription (best accuracy on
        code-switched Hindi/English speech), Deepgram Nova-2 fallback
Quality: Gemini structuring model (see NOTES_MODEL)
Frames: Duration-based (~1 per 30s + 2 extra, clamped 4-20)
Diagrams: Auto-detected, cropped, placed at relevant positions

Pipeline:
  Phase 1:             Keyframe extraction (entire video, once)
  Phase 1.5:           Full audio extraction (entire video, once — see
                        extract_audio/slice_audio_chunk for why this isn't
                        done per-chunk from the original video anymore)
  Phase 2 (per chunk):  Slice that audio + transcribe (Groq -> Deepgram -> Gemini -> local Whisper)
  Phase 3 (per chunk):  Gemini frame analysis — grounded in that transcript
  Phase 4 (per chunk):  Diagram cropping
  Phase 5 (per chunk):  Gemini structuring (structured JSON output)
  Phase 6:              Markdown assembly + diagram-reference validation

Note on phases 2→3: these used to run in parallel for speed. They're now
sequential on purpose — frame analysis reads the transcript to judge whether
a frame is actually being discussed and to disambiguate what's on it, which
needs the transcript to already exist. Trades a few seconds of latency per
chunk for materially better diagram captions/placement.
"""

import os

# Quiets OpenCV's embedded ffmpeg backend (a separate library from the
# ffmpeg.exe this module shells out to — see _get_ffmpeg_cmd below). Without
# this, a video with any packet-level corruption can print thousands of
# lines like "[h264 @ ...] Invalid NAL unit size" straight to this process's
# stderr during extract_keyframes()'s frame-by-frame decode — harmless on
# their own (that function already tolerates unreadable frames and falls
# back to evenly-spaced sampling if too few come through), but voluminous
# enough that it buried the real pipeline error in one real incident. Must
# be set before cv2 is imported anywhere, hence right at module top.
os.environ.setdefault("OPENCV_FFMPEG_LOGLEVEL", "-8")  # AV_LOG_QUIET
os.environ.setdefault("OPENCV_LOG_LEVEL", "ERROR")

import re
import sys
import json
import base64
import uuid
import asyncio
import contextlib
import subprocess
import shutil
import tempfile
import time
from typing import Optional
from pathlib import Path
from io import BytesIO
from concurrent.futures import ThreadPoolExecutor

from pydantic import BaseModel

_executor = ThreadPoolExecutor(max_workers=8)
from services.gemini_client import get_gemini_client
from services import llm_router
from services import object_storage
# DB-backed (see services/job_store.py) — job state now survives a process
# restart/redeploy and is visible across replicas, not just held in this
# process's RAM. Every existing jobs[...] call site below is unchanged.
from services.job_store import jobs


class FrameAnalysis(BaseModel):
    """One frame's classification. Deliberately flat (no nested crop object,
    no Optional): Gemini's structured-output mode is markedly more reliable
    with primitives than with nullable nested models, and this call is the
    one the whole diagram pipeline hangs off."""
    index: int
    is_diagram: bool
    description: str
    crop_x_pct: float
    crop_y_pct: float
    crop_w_pct: float
    crop_h_pct: float
    keywords: list[str]


class FrameAnalysisBatch(BaseModel):
    frames: list[FrameAnalysis]


class ChunkNotes(BaseModel):
    """Structured-output schema for one chunk's Gemini-Pro structuring call.

    Requesting this via response_schema (instead of freeform text we then
    regex-strip ```markdown fences off of) guarantees valid JSON back —
    no more "the model wrapped it in a fence a different way" parse misses.
    """
    title: str
    markdown: str

def call_gemini_with_retry(client, model: str, contents: list, config, retries=4, initial_delay=2.0):
    """Executes models.generate_content with exponential backoff on transient failures."""
    import time
    from google.genai.errors import APIError
    
    last_error = None
    for attempt in range(retries):
        try:
            return client.models.generate_content(
                model=model,
                contents=contents,
                config=config
            )
        except APIError as e:
            last_error = e
            msg = str(e).lower()
            is_transient = any(x in msg for x in ["503", "500", "504", "429", "unavailable", "rate limit", "exhausted", "overloaded"])
            if not is_transient and hasattr(e, "status") and e.status in (503, 429, 500, 504):
                is_transient = True
                
            if is_transient:
                delay = initial_delay * (2 ** attempt)
                print(f"[Gemini Retry] Attempt {attempt + 1} failed with transient error: {e}. Retrying in {delay}s...")
                time.sleep(delay)
            else:
                raise e
        except Exception as e:
            last_error = e
            msg = str(e).lower()
            is_transient = any(x in msg for x in ["503", "500", "504", "429", "unavailable", "rate limit", "exhausted", "overloaded"])
            if is_transient:
                delay = initial_delay * (2 ** attempt)
                print(f"[Gemini Retry] Attempt {attempt + 1} failed with Exception: {e}. Retrying in {delay}s...")
                time.sleep(delay)
            else:
                raise e
    
    raise last_error

# ── FFmpeg paths ─────────────────────────────────────────────────────
def _get_ffmpeg_cmd(name: str) -> str:
    local = Path(__file__).parent.parent / "bin" / "ffmpeg-8.1-essentials_build" / "bin" / f"{name}.exe"
    return str(local) if local.exists() else name

FFMPEG  = _get_ffmpeg_cmd("ffmpeg")
FFPROBE = _get_ffmpeg_cmd("ffprobe")


_FFMPEG_BANNER_LINE = re.compile(
    r"^\s*(ffmpeg version|built with|configuration:|lib(av|sw)\w+\s+\d+\.)"
)


def _ffmpeg_error_tail(stderr: str, n: int = 500) -> str:
    """ffmpeg always opens with a version/build banner (copyright line, `built
    with ...`, a `configuration:` line that alone runs past 400 chars, then
    one line per bundled library's version) — the actual fatal reason ("No
    such file or directory", "Invalid data found", codec errors, etc.) only
    shows up after all of that. Truncating from the front (the original bug
    here) reliably showed nothing but the banner and hid the real error every
    time; dropping banner/version lines outright (rather than just keeping
    the last N characters, which can still land mid-version-list on a chunk
    with unusually verbose stream info) gets straight to what's actually
    wrong."""
    lines = [l for l in stderr.strip().splitlines() if not _FFMPEG_BANNER_LINE.match(l)]
    return "\n".join(lines).strip()[-n:] or stderr.strip()[-n:]


def _update_job(job_id: str, step: str, progress: int, detail: str = ""):
    if job_id in jobs:
        jobs[job_id].update(step=step, progress=progress, detail=detail)


# ═════════════════════════════════════════════════════════════════════
#  UTILITIES
# ═════════════════════════════════════════════════════════════════════
def get_video_duration(video_path: str) -> float:
    """Get video duration in seconds via ffprobe."""
    try:
        out = subprocess.check_output(
            [FFPROBE, "-v", "error", "-show_entries", "format=duration",
             "-of", "default=noprint_wrappers=1:nokey=1", video_path],
            # check_output only captures stdout; without this, ffprobe's
            # error-level decoder complaints about a damaged file spill
            # straight into the server log by the thousand.
            stderr=subprocess.DEVNULL,
            encoding="utf-8", errors="replace"
        ).strip()
        return float(out)
    except Exception:
        return 300.0


def compute_max_frames(duration_sec: float) -> int:
    """~1 frame per 30s + 2 bonus, clamped [5..120] to avoid missing slides on long videos."""
    return max(5, min(120, int(duration_sec / 30) + 2))


# ═════════════════════════════════════════════════════════════════════
#  STEP 1: Extract Audio → mp3
# ═════════════════════════════════════════════════════════════════════
# Real-world lecture downloads are sometimes bit-rotted or incompletely
# muxed — a corrupted moov/index or scattered bad packets in the video
# stream. -err_detect/-fflags tell the demuxer/decoder to skip past
# corrupt packets instead of aborting the whole extraction; -loglevel
# error silences the (harmless on their own, but voluminous — thousands
# of lines on a genuinely bad file) per-packet warnings like "Invalid NAL
# unit size", so a real fatal error doesn't get lost in that noise. None
# of this can fix a file whose container header itself won't parse (that
# is unrecoverable — see the module-level note on process_video), but it
# does salvage whatever audio is decodable from ordinary mid-stream
# corruption instead of failing the whole job over it.
_FFMPEG_RESILIENCE_FLAGS = ["-err_detect", "ignore_err", "-fflags", "+genpts+igndts+discardcorrupt"]

# ffmpeg aborts the whole run once more than `-max_error_rate` of a stream's
# frames fail to decode (default 2/3), so a lecture download with damaged audio
# killed the job even though the salvageable audio was already written to disk.
#
# Deliberately NOT keyed on the exit code: ffmpeg reports these through a mix
# of documented codes (69) and raw AVERROR values, which on Windows surface as
# huge unsigned ints (a real truncated upload here exited 4294967274, i.e.
# -22/EINVAL). The salvage pass frequently exits non-zero too while still
# producing perfectly good audio. What actually decoded is the only signal
# worth trusting, so every failure path below measures it.

# Below this fraction of the video's duration actually decoding, the audio is
# noise rather than speech — transcribing it would burn API quota to produce
# nonsense notes, so say so plainly instead.
_MIN_RECOVERABLE_AUDIO_RATIO = 0.10

# Frames per Gemini vision call. Small enough that thinking + JSON for the
# batch stays well inside the output budget, large enough that a long lecture
# doesn't fan out into dozens of requests. Batches run concurrently.
_FRAME_ANALYSIS_BATCH_SIZE = 8

# 15-minute segments processed at once. Independent of each other, so this is
# close to a straight division of wall-clock time; capped so a 59-minute
# lecture doesn't open every segment's API calls simultaneously.
_MAX_CONCURRENT_CHUNKS = 3

# Duplicate detection for keyframes, calibrated rather than guessed. Mean
# absolute per-pixel difference (0-255) between grayscale thumbnails:
#
#   thumbnail   identical   one line of text added
#      64x64      0.0000            0.0059
#     128x128     0.0000            0.0357
#
# 64x64 is unusable: a whole new line of board writing (0.0059) lands
# under the noise floor of video compression between visually identical
# frames (~0.006 measured), so it cannot tell 'nothing happened' from
# 'the lecturer wrote a line'. 128x128 separates them by ~6x.
#
# The threshold sits just above compression noise and far below real
# change, because the two errors are not equal: keeping a duplicate costs
# ~1100 tokens, dropping a real frame silently loses content from the
# notes. Only frames that are essentially pixel-identical are discarded.
# Frames go to the vision model at up to this size. Measured: an image costs
# a FLAT ~1100 input tokens at every resolution tried, 512x288 through
# 2560x1440 — the model normalises server-side, so downscaling buys bandwidth
# and nothing else. Resolution is therefore free, and not free of consequence:
# on a wide lecture-hall shot where the board fills a fraction of the frame,
# transcription lost a coefficient at 640px and was complete from 1024px up.
# The old cap sat exactly on that cliff edge; this leaves headroom for footage
# shot wider or written smaller than a test fixture, at no token cost. Sharper
# frames also mean sharper diagram crops, which is what the structuring model
# reads formulas off.
_FRAME_MAX_W = 1600
_FRAME_MAX_H = 1200
_DUP_THUMB_PX = 128
_DUPLICATE_FRAME_DELTA = 0.012

# ── Model selection ───────────────────────────────────────────────────
# Benchmarked on this pipeline's own tasks against deliberately hard
# lecture frames (faint handwriting behind a lecturer, a dark low-contrast
# slide, a blank board, a title card, a drawn figure):
#
#   frame classification (5 frames, correct/5)   notes structuring (rule checks)
#     gemini-2.5-flash   3/5   10.5s               gemini-2.5-pro     pass  14.5s
#     gemini-3.5-flash   4/5    6.8s               gemini-3.1-pro-pre pass  36.1s
#     gemini-3.1-flash-lite 4/5 3.0s               gemini-3.5-flash   pass  10.0s
#     gemini-3.8-flash   5/5    9.3s               gemini-3.8-flash   pass   7.0s
#
# 2.5-flash — what this used to run — was the *worst* classifier: it called
# both a blank board and a title card teaching content, which is how notes
# end up padded with images of nothing. 3.8-flash was the only model to get
# all five right, and it also matched 2.5-pro on every structuring rule
# (diagram citations, no phantom references, LaTeX, required sections) in
# half the time. Overridable so a model can be swapped without a redeploy.
VISION_MODEL = os.environ.get("GEMINI_VISION_MODEL", "gemini-3.8-flash")
NOTES_MODEL = os.environ.get("GEMINI_NOTES_MODEL", "gemini-3.8-flash")
TRANSCRIBE_MODEL = os.environ.get("GEMINI_TRANSCRIBE_MODEL", "gemini-3.8-flash")

# Dropped packets *compact* the output: 40 minutes of video whose middle third
# won't decode becomes a ~27-minute mp3, which silently misaligns every
# downstream 15-minute chunk boundary and every diagram-to-transcript
# correspondence. aresample fills the undecodable gaps with silence instead,
# so the extracted audio always lines up with the original timeline.
_TIMELINE_ALIGN_FILTER = ["-af", "aresample=async=1:first_pts=0"]


def _fmt_duration(seconds: float) -> str:
    """Human-readable length — "41 minutes" for a lecture, "45s" for a clip.
    Rounding a 20-second file to "0 minutes" makes an error message look
    broken, which undermines the one job that message has."""
    if seconds < 90:
        return f"{seconds:.0f}s"
    return f"{seconds / 60:.0f} minutes"


class AudioTooCorruptedError(RuntimeError):
    """The video's audio track can't be decoded well enough to be worth
    transcribing — distinct from ffmpeg failing to read the file at all."""


def _audio_extract_cmd(video_path: str, output_path: str, *,
                       max_error_rate: Optional[str] = None,
                       align_timeline: bool = True) -> list:
    # -loglevel belongs with the global options, before -i: placed after the
    # input it doesn't suppress the demuxer/decoder chatter emitted while the
    # input is being opened, which on a damaged file is exactly the thousands
    # of lines we're trying not to drown the real error in.
    cmd = [FFMPEG, "-y", "-hide_banner", "-loglevel", "error", *_FFMPEG_RESILIENCE_FLAGS]
    if max_error_rate:
        cmd += ["-max_error_rate", max_error_rate]
    cmd += ["-i", video_path, "-vn"]
    if align_timeline:
        cmd += _TIMELINE_ALIGN_FILTER
    cmd += ["-acodec", "libmp3lame", "-ar", "16000", "-ac", "1", "-b:a", "64k",
            "-threads", "4", output_path]
    return cmd


def _probe_duration(path: str) -> float:
    """Duration in seconds, or 0.0 if it can't be read. Unlike
    get_video_duration this does NOT fall back to a made-up default — callers
    here are measuring how much audio actually survived, so a guess would be
    worse than an honest zero."""
    try:
        out = subprocess.check_output(
            [FFPROBE, "-v", "error", "-show_entries", "format=duration",
             "-of", "default=noprint_wrappers=1:nokey=1", path],
            stderr=subprocess.DEVNULL,
            encoding="utf-8", errors="replace", timeout=60
        ).strip()
        return float(out)
    except Exception:
        return 0.0


def _run_audio_extract(video_path: str, output_path: str, **kwargs):
    return subprocess.run(
        _audio_extract_cmd(video_path, output_path, **kwargs),
        capture_output=True, text=True, timeout=300, encoding="utf-8", errors="replace"
    )


def extract_audio(video_path: str, output_path: str) -> str:
    """Extract the full audio track to a 16 kHz mono mp3.

    Tolerates a partly-corrupt source (common with incompletely downloaded
    lectures): ffmpeg's default behaviour is to abort the entire run once
    two-thirds of the audio frames fail to decode, which threw away the
    perfectly good remainder. Here that case is caught and retried with the
    ceiling lifted so whatever *is* decodable gets salvaged — and if barely
    anything decodes, it raises AudioTooCorruptedError with an explanation a
    user can act on rather than a wall of ffmpeg decoder internals.
    """
    r = _run_audio_extract(video_path, output_path)
    if r.returncode == 0:
        return output_path

    err_out = (r.stderr + "\n" + r.stdout).strip()

    # Measure how much audio genuinely decodes before calling this a failure.
    # Done without the timeline filter on purpose: silence-padding would report
    # the full duration no matter how little really survived.
    print("[audio] Extraction reported an error — measuring how much audio is actually recoverable...")
    probe_path = output_path + ".probe.mp3"
    try:
        _run_audio_extract(video_path, probe_path, max_error_rate="1.0", align_timeline=False)
        recovered = _probe_duration(probe_path)
    finally:
        try: os.unlink(probe_path)
        except Exception: pass

    if recovered <= 0:
        # Nothing decoded at all — a genuine open/read failure, so report
        # ffmpeg's own reason rather than inventing a friendlier one.
        raise RuntimeError(f"ffmpeg audio failed: {_ffmpeg_error_tail(err_out)}")

    expected = get_video_duration(video_path)
    ratio = (recovered / expected) if expected > 0 else 0.0

    if ratio < _MIN_RECOVERABLE_AUDIO_RATIO:
        raise AudioTooCorruptedError(
            f"This video has only {_fmt_duration(recovered)} of usable audio but claims "
            f"to be {_fmt_duration(expected)} long — just {ratio:.0%} of it can be decoded. "
            f"That almost always means the download was interrupted or incomplete: the "
            f"file's header describes the full lecture while most of the media data is "
            f"missing. Re-download the video (letting it finish completely) and upload "
            f"it again."
        )

    print(f"[audio] Salvaging partially-corrupt audio: {recovered:.0f}s of {expected:.0f}s ({ratio:.0%}) decodable.")
    _run_audio_extract(video_path, output_path, max_error_rate="1.0")
    # The salvage pass routinely exits non-zero while still writing good audio,
    # so judge it by its output, not its status code.
    if _probe_duration(output_path) <= 0:
        raise RuntimeError(f"ffmpeg audio failed: {_ffmpeg_error_tail(err_out)}")
    return output_path


def slice_audio_chunk(source_audio_path: str, output_path: str, start_t: float, duration_t: float) -> str:
    """Slices a segment out of an already-extracted mp3 (the one full-length
    file extract_audio() produced) via stream copy.

    process_video() used to call a per-chunk extract_audio_chunk() that
    re-opened the *original video* for every chunk — meaning a video whose
    stream was even mildly corrupted got decoded 3+ times, and a decode
    that failed on chunk 1 usually failed identically on chunks 2 and 3 for
    the same reason. Extracting audio once up front and slicing this clean
    mp3 instead means: one exposure to whatever's wrong with the source
    video instead of one per chunk, no H.264 decoding at all for the slice
    step (immune to any video-stream corruption that extract_audio already
    got past), and it's a stream copy so it's near-instant instead of
    re-encoding from scratch each time.
    """
    r = subprocess.run(
        [FFMPEG, "-y", "-hide_banner", "-ss", str(start_t), "-t", str(duration_t), "-i", source_audio_path,
         "-acodec", "copy", "-loglevel", "error", output_path],
        capture_output=True, text=True, timeout=60, encoding="utf-8", errors="replace"
    )
    if r.returncode != 0:
        err_out = (r.stderr + "\n" + r.stdout).strip()
        raise RuntimeError(f"ffmpeg audio slice failed: {_ffmpeg_error_tail(err_out)}")
    return output_path


# ═════════════════════════════════════════════════════════════════════
#  STEP 2: Extract Keyframes — count scales with video length
# ═════════════════════════════════════════════════════════════════════
@contextlib.contextmanager
def _quiet_native_stderr():
    """Silence writes to the process's stderr *file descriptor* for the
    duration of the block.

    OpenCV decodes frames through its own bundled ffmpeg, which logs from C
    straight to fd 2 — Python-level redirection and the documented
    OPENCV_FFMPEG_LOGLEVEL env var both leave it untouched in this build
    (verified: a damaged file still emitted thousands of "[h264 @ ...]
    Invalid NAL unit size" lines with the var set). Those lines are noise —
    extract_keyframes already tolerates undecodable frames and reports how
    many it got — but they buried a real pipeline error once already.

    Scoped as tightly as possible: this is only wrapped around the decode
    loop, which runs once per job before the concurrent chunk work starts,
    so it isn't swallowing another thread's output.
    """
    try:
        saved = os.dup(2)
    except Exception:
        yield  # No fd to redirect (embedded//frozen host) — just run.
        return
    devnull = os.open(os.devnull, os.O_WRONLY)
    try:
        sys.stderr.flush()
        os.dup2(devnull, 2)
        yield
    finally:
        try:
            sys.stderr.flush()
        except Exception:
            pass
        os.dup2(saved, 2)
        os.close(devnull)
        os.close(saved)


def extract_keyframes(video_path: str, max_frames: int = 0) -> list[dict]:
    """Scene-change + periodic keyframe sampling. See _extract_keyframes_decode.

    Wrapped so OpenCV's C-level ffmpeg decode chatter can't flood the log on a
    damaged video; the frame counts this pipeline actually needs are printed to
    stdout and still come through.
    """
    with _quiet_native_stderr():
        return _extract_keyframes_decode(video_path, max_frames)


def _extract_keyframes_decode(video_path: str, max_frames: int = 0) -> list[dict]:
    """Scene-change detection PLUS a periodic backstop. Returns [{'b64','width','height','time'}].

    Scene-cut detection alone misses a lecturer incrementally writing on a
    static whiteboard for a couple of minutes — the frame changes gradually
    rather than in one histogram-crossing jump, so it can go completely
    unsampled between hard cuts. The periodic backstop forces a capture at
    least every `max_interval` seconds regardless of whether anything
    "cut," so slow/incremental board-writing still gets refreshed on a
    schedule. Scene cuts still give fast, opportunistic captures for actual
    slide changes; this only fills the gaps between them.
    """
    import cv2

    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        return []

    fps          = cap.get(cv2.CAP_PROP_FPS) or 30
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    duration     = total_frames / fps

    if max_frames <= 0:
        max_frames = compute_max_frames(duration)

    print(f"[keyframes] {duration:.0f}s video -> up to {max_frames} frames")

    results      = []
    prev_hist    = None
    last_kept_thumb = None
    skipped_duplicates = 0
    min_interval = max(2.0, duration / (max_frames * 2))
    # Never tighter than min_interval, and matches the ~1-frame-per-N-seconds
    # pacing max_frames already assumes, capped at 45s so a long static
    # stretch still gets refreshed a handful of times rather than once.
    target_interval = duration / max(max_frames, 1)
    max_interval = max(min_interval, min(45.0, target_interval))
    last_kf_time = -min_interval
    check_every  = max(1, int(fps * 0.5))
    idx          = 0

    while True:
        if not cap.grab():
            break
        t = idx / fps
        idx += 1
        if idx % check_every != 0:
            continue

        ok, frame = cap.retrieve()
        if not ok:
            continue

        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        hist = cv2.calcHist([gray], [0], None, [64], [0, 256])
        cv2.normalize(hist, hist)

        is_scene_cut = False
        if prev_hist is not None:
            diff = cv2.compareHist(prev_hist, hist, cv2.HISTCMP_BHATTACHARYYA)
            is_scene_cut = diff > 0.25 and (t - last_kf_time) >= min_interval

        is_periodic_due = (t - last_kf_time) >= max_interval

        if is_scene_cut or is_periodic_due:
            # Every frame kept here costs ~1100 input tokens at the vision
            # model (measured, and flat regardless of resolution — shrinking
            # the JPEG saves bandwidth but not a single token). The periodic
            # backstop above fires on a timer, so a lecturer talking over an
            # unchanged board for ten minutes yields a string of frames that
            # are byte-for-byte uninteresting. Drop the ones that are
            # *visually identical* to the last frame we kept.
            #
            # The threshold is deliberately strict: the backstop exists so
            # that slow incremental board-writing still gets resampled, and
            # adding a few strokes moves this metric well clear of the cut-off.
            # This only removes frames where genuinely nothing changed.
            thumb = cv2.resize(gray, (_DUP_THUMB_PX, _DUP_THUMB_PX))
            if last_kept_thumb is not None:
                delta = float(cv2.absdiff(thumb, last_kept_thumb).mean())
                if delta < _DUPLICATE_FRAME_DELTA:
                    skipped_duplicates += 1
                    last_kf_time = t   # don't let the backstop retry instantly
                    prev_hist = hist.copy()
                    continue

            h, w  = frame.shape[:2]
            scale = min(_FRAME_MAX_W / w, _FRAME_MAX_H / h, 1.0)
            resized = cv2.resize(frame, (int(w * scale), int(h * scale)))
            _, buf  = cv2.imencode('.jpg', resized, [cv2.IMWRITE_JPEG_QUALITY, 85])
            results.append({
                'b64': base64.b64encode(buf).decode(),
                'width': int(w * scale), 'height': int(h * scale),
                'time': round(t, 1),
            })
            last_kept_thumb = thumb
            last_kf_time = t
            if len(results) >= max_frames:
                break
        prev_hist = hist.copy()

    cap.release()

    # Fallback: evenly-spaced if too few scene changes.
    #
    # Skipped only when duplicates were removed above. This fallback exists
    # for a video whose frames never differed enough to trigger a capture;
    # if the loop DID capture and we then discarded frames for being
    # pixel-identical, a small count is the correct answer, and re-sampling
    # evenly would just pay ~1100 tokens each to send those same duplicates
    # back. A lecture held on one slide legitimately yields one frame.
    if len(results) < 4 and skipped_duplicates == 0:
        cap   = cv2.VideoCapture(video_path)
        count = min(max_frames, 8)
        step  = max(1, total_frames // count)
        results = []
        for i in range(0, total_frames, step):
            cap.set(cv2.CAP_PROP_POS_FRAMES, i)
            ok, frame = cap.read()
            if ok:
                h, w  = frame.shape[:2]
                scale = min(_FRAME_MAX_W / w, _FRAME_MAX_H / h, 1.0)
                resized = cv2.resize(frame, (int(w * scale), int(h * scale)))
                _, buf  = cv2.imencode('.jpg', resized, [cv2.IMWRITE_JPEG_QUALITY, 85])
                results.append({
                    'b64': base64.b64encode(buf).decode(),
                    'width': int(w * scale), 'height': int(h * scale),
                    'time': round(i / fps, 1),
                })
                if len(results) >= count:
                    break
        cap.release()

    if skipped_duplicates:
        print(f"[keyframes] Skipped {skipped_duplicates} visually identical frames "
              f"(~{skipped_duplicates * 1100:,} vision tokens saved).")
    print(f"[keyframes] Got {len(results)} frames")
    return results


# ═════════════════════════════════════════════════════════════════════
#  STEP 3: Groq Whisper Transcription (BLAZING FAST)
# ═════════════════════════════════════════════════════════════════════
async def transcribe_with_gemini(audio_path: str) -> str:
    """Transcription using Gemini as a fallback (see TRANSCRIBE_MODEL)."""
    print(f"[transcribe] Preparing Gemini client for fallback transcription...")
    try:
        client = get_gemini_client()
    except Exception as e:
        print(f"[transcribe] Failed to obtain Gemini client: {e}")
        raise e

    print(f"[transcribe] Uploading {audio_path} to Gemini Files API...")
    audio_file = await asyncio.get_event_loop().run_in_executor(
        _executor,
        lambda: client.files.upload(file=Path(audio_path))
    )

    try:
        # Wait for file to become active
        for _ in range(30):
            file_ref = client.files.get(name=audio_file.name)
            if file_ref.state.name == "ACTIVE":
                break
            elif file_ref.state.name == "FAILED":
                raise Exception("Gemini audio file processing failed.")
            print("[transcribe] Waiting for audio file processing...")
            await asyncio.sleep(1.0)

        print(f"[transcribe] Sending transcription prompt to {TRANSCRIBE_MODEL}...")
        def _call():
            return client.models.generate_content(
                model=TRANSCRIBE_MODEL,
                contents=[
                    audio_file,
                    "Transcribe this audio file accurately. Keep all spoken words, technical terms, and equations. Do not summarize; output the exact transcription."
                ]
            )
        response = await asyncio.get_event_loop().run_in_executor(_executor, _call)
        return response.text.strip() if response.text else ""
    finally:
        # Clean up file
        try:
            await asyncio.get_event_loop().run_in_executor(
                _executor,
                lambda: client.files.delete(name=audio_file.name)
            )
            print("[transcribe] Cleaned up temporary audio file from Gemini storage.")
        except Exception as e:
            print(f"[transcribe] Warning: Failed to delete temporary audio file {audio_file.name}: {e}")


def _is_transient_transcribe_error(e: Exception) -> bool:
    """True for network blips / server-side overload — worth retrying the
    same backend. False for auth/bad-request errors, where retrying is
    pointless and we should fall back immediately instead."""
    status = getattr(e, "status_code", None) or getattr(e, "status", None)
    if status in (408, 409, 429, 500, 502, 503, 504):
        return True
    msg = str(e).lower()
    return any(x in msg for x in [
        "429", "500", "502", "503", "504", "timeout", "timed out",
        "connection", "unavailable", "overloaded", "rate limit", "temporarily",
    ])


def _transcribe_with_deepgram_sync(audio_path: str, api_key: str) -> str:
    import mimetypes
    import requests

    content_type, _ = mimetypes.guess_type(audio_path)
    headers = {"Authorization": f"Token {api_key}"}
    # Only set it for a type Python is confident is audio (e.g. audio/mpeg for
    # the .mp3 chunks this pipeline produces). .webm — voice notes' format —
    # guesses as video/webm even for audio-only content, which would mislabel
    # it to Deepgram; omitting the header there lets Deepgram auto-detect,
    # matching how this call already worked before this Content-Type existed.
    if content_type and content_type.startswith("audio/"):
        headers["Content-Type"] = content_type

    with open(audio_path, "rb") as f:
        resp = requests.post(
            "https://api.deepgram.com/v1/listen?model=nova-2&smart_format=true",
            headers=headers,
            data=f,
            timeout=30,
        )
    resp.raise_for_status()
    result = resp.json()
    text = (
        result.get("results", {})
        .get("channels", [{}])[0]
        .get("alternatives", [{}])[0]
        .get("transcript", "")
    )
    if not text.strip():
        raise RuntimeError("Deepgram returned an empty transcript.")
    return text.strip()


async def _transcribe_with_deepgram_once(audio_path: str, api_key: str) -> str:
    """Deepgram's pre-recorded Nova-2 model — currently the fastest and most
    accurate of the providers wired in here, and the one with the largest
    free-tier credit. Kept as a plain HTTP call (via `requests`, already a
    dependency) rather than pulling in Deepgram's SDK for one endpoint."""
    loop = asyncio.get_event_loop()
    return await loop.run_in_executor(_executor, _transcribe_with_deepgram_sync, audio_path, api_key)


async def _transcribe_with_groq_once(audio_path: str, duration: float, groq_key: str) -> str:
    """Single attempt, no retry/fallback logic — that lives in the caller."""
    from groq import Groq

    client = Groq(api_key=groq_key)
    MAX_BYTES = 24 * 1024 * 1024

    def _transcribe_one(path: str) -> str:
        with open(path, "rb") as f:
            resp = client.audio.transcriptions.create(
                file=(os.path.basename(path), f.read()),
                model="whisper-large-v3-turbo",
                # No `language` pinned — let Whisper auto-detect. Forcing "en"
                # mistranscribes any lecture that code-switches (e.g. Hindi/
                # English), which is common and not something we should assume
                # away just because the notes get explained in English.
                response_format="text",
            )
        return resp.strip() if isinstance(resp, str) else resp.text.strip()

    loop = asyncio.get_event_loop()
    file_size = os.path.getsize(audio_path)

    if file_size <= MAX_BYTES:
        res = await loop.run_in_executor(_executor, _transcribe_one, audio_path)
        if not res.strip():
            raise RuntimeError("Groq transcription returned empty text.")
        return res

    # Split large audio into 20-min chunks
    chunk_dur = 1200
    chunks = []
    for start in range(0, int(duration) + 1, chunk_dur):
        cp = audio_path.replace('.mp3', f'_c{start}.mp3')
        subprocess.run(
            [FFMPEG, "-y", "-ss", str(start), "-t", str(chunk_dur),
             "-i", audio_path, "-acodec", "copy", cp],
            capture_output=True, timeout=60
        )
        if os.path.exists(cp) and os.path.getsize(cp) > 500:
            chunks.append(cp)

    from concurrent.futures import ThreadPoolExecutor as TPE
    results = []
    with TPE(max_workers=4) as pool:
        futs = {pool.submit(_transcribe_one, c): i for i, c in enumerate(chunks)}
        for fut in futs:
            results.append((futs[fut], fut.result()))

    for c in chunks:
        try: os.unlink(c)
        except: pass

    results.sort()
    combined = " ".join(t for _, t in results if t).strip()
    if not combined:
        raise RuntimeError("Groq chunked transcription returned empty text.")
    return combined


_local_whisper_model = None


def _get_local_whisper_model():
    """Lazily loads a local faster-whisper model once per process and reuses
    it. Only touched when both Groq and Gemini have failed — this is the
    zero-cost, zero-rate-limit, zero-external-dependency last resort."""
    global _local_whisper_model
    if _local_whisper_model is None:
        from faster_whisper import WhisperModel
        model_size = os.environ.get("LOCAL_WHISPER_MODEL", "small")
        compute_type = os.environ.get("LOCAL_WHISPER_COMPUTE", "int8")
        print(f"[transcribe] Loading local faster-whisper model '{model_size}' ({compute_type})...")
        _local_whisper_model = WhisperModel(model_size, compute_type=compute_type)
    return _local_whisper_model


def _transcribe_with_local_whisper_sync(audio_path: str) -> str:
    model = _get_local_whisper_model()
    segments, _info = model.transcribe(audio_path, beam_size=5)
    return " ".join(seg.text.strip() for seg in segments).strip()


async def transcribe_with_local_whisper(audio_path: str) -> str:
    """Runs Whisper locally on this machine's CPU/GPU — no API key, no
    quota, no network dependency. Slower than Groq's hardware-accelerated
    inference, so it's only used as the final fallback after Groq and
    Gemini have both failed, not as a first choice."""
    loop = asyncio.get_event_loop()
    return await loop.run_in_executor(_executor, _transcribe_with_local_whisper_sync, audio_path)


async def transcribe_audio(audio_path: str, duration: float = 0, retries: int = 2) -> str:
    """Groq whisper-large-v3-turbo (retried on transient errors) → Deepgram
    Nova-2 → Gemini → local faster-whisper, in that order. Each
    stage is only reached if every earlier one failed or wasn't configured.

    Groq goes first for accuracy: it's running actual Whisper large-v3,
    which handles the code-switched Hindi/English speech typical of an
    Indian lecture meaningfully better than Deepgram's Nova-2 — Nova-2 is
    tuned mainly for single-language audio and tends to mangle intra-
    sentence language switching rather than erroring on it, which is a
    silent accuracy loss rather than a loud failure. Deepgram is still
    wired in right after it as the resilient fallback (it's generally
    faster and was up during a real Groq outage this chain exists to
    survive) — this order picks accuracy for the common case while still
    keeping the redundancy for the rare one."""
    groq_key = os.environ.get("GROQ_API_KEY")
    groq_configured = groq_key and groq_key.strip() and groq_key.strip() != "your_key_here"

    if groq_configured:
        last_groq_err = None
        for attempt in range(retries + 1):
            try:
                return await _transcribe_with_groq_once(audio_path, duration, groq_key)
            except Exception as e:
                last_groq_err = e
                if _is_transient_transcribe_error(e) and attempt < retries:
                    delay = 2.0 * (2 ** attempt)
                    print(f"[transcribe] Groq attempt {attempt + 1} failed (transient): {e}. Retrying in {delay}s...")
                    await asyncio.sleep(delay)
                    continue
                break
        print(f"[transcribe] Groq transcription failed: {last_groq_err}. Falling back to Deepgram...")
    else:
        print("[transcribe] Groq API key is missing. Falling back to Deepgram...")

    deepgram_key = os.environ.get("DEEPGRAM_API_KEY")
    deepgram_configured = deepgram_key and deepgram_key.strip() and not deepgram_key.strip().startswith("your_")

    if deepgram_configured:
        try:
            return await _transcribe_with_deepgram_once(audio_path, deepgram_key)
        except Exception as e:
            print(f"[transcribe] Deepgram failed: {e}. Falling back to Gemini...")
    else:
        print("[transcribe] Deepgram API key is missing. Using Gemini fallback directly...")

    try:
        return await transcribe_with_gemini(audio_path)
    except Exception as e:
        print(f"[transcribe] Gemini fallback also failed: {e}. Falling back to local Whisper...")

    try:
        return await transcribe_with_local_whisper(audio_path)
    except Exception as e:
        raise RuntimeError(f"All transcription backends (Groq, Deepgram, Gemini, local Whisper) failed. Last error: {e}") from e



# ═════════════════════════════════════════════════════════════════════
#  STEP 4: Gemini Vision — Detect & describe diagrams in frames
# ═════════════════════════════════════════════════════════════════════
async def analyze_frames_for_diagrams(frames: list[dict], transcript: str = "") -> list[dict]:
    """One Gemini call to classify all frames + get crop regions.

    `transcript` is the audio transcript for this same time segment. Passing
    it lets the model judge whether a frame is actually being discussed right
    now (vs. a stray shot of an old whiteboard) and disambiguate what a vague
    diagram is showing using what the lecturer is saying about it.
    """
    from google import genai
    from google.genai import types

    client = get_gemini_client()

    transcript_block = (
        f"AUDIO TRANSCRIPT for this segment (use it to judge which frames are\n"
        f"actively being discussed, and to disambiguate what a diagram shows):\n"
        f'"""{transcript.strip()}"""\n\n'
        if transcript and transcript.strip()
        else "(No transcript available for this segment.)\n\n"
    )

    prompt = f"""{transcript_block}You are analysing frames from a lecture video. For EACH frame you are given:

1. `is_diagram` — true if the frame shows ANY teaching content worth keeping: a diagram, figure, graph, chart, table, equation, formula, worked solution, or handwriting/printed text on a board or slide. Be INCLUSIVE — a partially-written board, a slide of text, or a worked example all count as true. Only mark false for frames with no teaching content at all: the lecturer talking against a blank wall, an empty board, a title/transition card, or a webcam-only shot.
2. `description` — 1-2 sentences saying what it actually SHOWS, using the transcript to name the concept rather than describing appearance. Write "Derivation of the cross product magnitude |a×b| = |a||b|sinθ", not "handwriting on a whiteboard".
3. The crop rectangle around just the teaching content, as percentages of the frame. Exclude the lecturer, empty margins and background. If the content fills the frame use 0/0/100/100. For a false frame use 0/0/100/100.
4. `keywords` — a few key terms visible or discussed in this frame.

Judge each frame independently and return one entry per frame, in order."""

    def _analyze_batch(batch: list[dict], offset: int) -> list[dict]:
        contents = [prompt]
        for i, f in enumerate(batch):
            contents.append(f"\n[Frame {i} at {f['time']}s]")
            contents.append(types.Part.from_bytes(
                data=base64.b64decode(f['b64']), mime_type="image/jpeg"
            ))
        resp = call_gemini_with_retry(
            client=client,
            model=VISION_MODEL,
            contents=contents,
            config=types.GenerateContentConfig(
                temperature=0.0,
                # Generous ceiling: 2.5-flash spends "thinking" tokens out of
                # this same budget (~200+ per image), and when it ran out the
                # reply came back truncated, JSON parsing failed, and every
                # frame silently fell back to is_diagram=False — an entire
                # lecture's diagrams vanished with nothing in the logs.
                max_output_tokens=16000,
                response_mime_type="application/json",
                response_schema=FrameAnalysisBatch,
            )
        )
        data = json.loads(resp.text)
        out = []
        for item in data.get("frames", []):
            local = item.get("index", 0)
            if not 0 <= local < len(batch):
                continue
            item["index"] = offset + local
            out.append(item)
        return out

    loop = asyncio.get_event_loop()

    # Batched, not one giant call: a 15-minute chunk can carry 30+ frames,
    # which overflowed the old single request. Smaller batches also run
    # concurrently, so more frames no longer means proportionally more wait.
    batches = [(i, frames[i:i + _FRAME_ANALYSIS_BATCH_SIZE])
               for i in range(0, len(frames), _FRAME_ANALYSIS_BATCH_SIZE)]

    results = await asyncio.gather(*[
        loop.run_in_executor(_executor, _analyze_batch, batch, offset)
        for offset, batch in batches
    ], return_exceptions=True)

    amap = {}
    failed_batches = 0
    for (offset, batch), res in zip(batches, results):
        if isinstance(res, Exception):
            # Never silently degrade to "no diagrams" — that is
            # indistinguishable from a lecture that genuinely has none.
            failed_batches += 1
            print(f"[frames] Analysis failed for frames {offset}-{offset + len(batch) - 1}: {res}")
            continue
        for item in res:
            amap[item["index"]] = item

    if failed_batches:
        print(f"[frames] WARNING: {failed_batches}/{len(batches)} frame batches failed — "
              f"diagrams from those frames will be missing.")

    enriched = []
    for i, f in enumerate(frames):
        info = amap.get(i, {})
        is_diagram = bool(info.get("is_diagram", False))
        crop = None
        if is_diagram:
            crop = {
                "x_pct": info.get("crop_x_pct", 0.0),
                "y_pct": info.get("crop_y_pct", 0.0),
                "w_pct": info.get("crop_w_pct", 100.0),
                "h_pct": info.get("crop_h_pct", 100.0),
            }
        enriched.append({
            **f,
            'is_diagram':  is_diagram,
            'description': info.get('description', ''),
            'crop':        crop,
            'keywords':    info.get('keywords', []),
        })

    print(f"[frames] {sum(1 for e in enriched if e['is_diagram'])}/{len(frames)} frames classified as teaching content.")
    return enriched


# ═════════════════════════════════════════════════════════════════════
#  STEP 5: Crop diagram region from frame
# ═════════════════════════════════════════════════════════════════════
def crop_diagram(frame: dict) -> str:
    """Crop diagram area using percent coords. Returns b64."""
    if not frame.get('is_diagram') or not frame.get('crop'):
        return frame.get('b64', '')
    try:
        from PIL import Image
        c = frame['crop']
        img = Image.open(BytesIO(base64.b64decode(frame['b64'])))
        W, H = img.size
        x = max(0, int(c['x_pct'] / 100 * W))
        y = max(0, int(c['y_pct'] / 100 * H))
        w = max(50, int(c['w_pct'] / 100 * W))
        h = max(50, int(c['h_pct'] / 100 * H))
        w = min(w, W - x); h = min(h, H - y)
        cropped = img.crop((x, y, x + w, y + h))
        pad = 10
        padded = Image.new("RGB", (w + 2*pad, h + 2*pad), (255, 255, 255))
        padded.paste(cropped, (pad, pad))
        w_pad, h_pad = padded.size
        frame['crop_width'] = w_pad
        frame['crop_height'] = h_pad
        buf = BytesIO()
        padded.save(buf, format='JPEG', quality=90)
        return base64.b64encode(buf.getvalue()).decode()
    except Exception:
        return frame.get('b64', '')


_tesseract_configured = False
_ocr_warning_shown = False


def ocr_diagram_text(cropped_b64: str) -> str:
    """Runs Tesseract OCR on a cropped diagram image and returns whatever
    text it can read — exact characters, not a paraphrase, so formulas and
    labels the vision model might otherwise guess at get a ground-truth
    source to check against. Best-effort: any failure (Tesseract not
    installed, illegible handwriting) just returns an empty string and
    never breaks the pipeline — the vision-model description alone is
    still there as a fallback.
    """
    global _tesseract_configured
    if not cropped_b64:
        return ""
    try:
        import pytesseract
        from PIL import Image

        if not _tesseract_configured:
            # Windows dev convenience: pytesseract only finds `tesseract`
            # via PATH, which the UB-Mannheim installer doesn't always add.
            # The Linux/Docker deploy installs tesseract-ocr via apt, which
            # does put it on PATH, so this branch is a no-op there.
            if os.name == "nt" and not shutil.which("tesseract"):
                default_win_path = r"C:\Program Files\Tesseract-OCR\tesseract.exe"
                if os.path.exists(default_win_path):
                    pytesseract.pytesseract.tesseract_cmd = default_win_path
            _tesseract_configured = True

        img = Image.open(BytesIO(base64.b64decode(cropped_b64)))
        text = pytesseract.image_to_string(img)
        return text.strip()
    except Exception as e:
        # Once per process, not once per diagram: a lecture with 30 boards
        # otherwise prints 30 identical lines, which is how a genuinely
        # missing dependency reads as background noise instead of a finding.
        global _ocr_warning_shown
        if not _ocr_warning_shown:
            _ocr_warning_shown = True
            hint = ""
            if "not installed" in str(e) or "not in your PATH" in str(e):
                hint = (" Notes will still generate, but formulas fall back to the vision "
                        "model's reading with no ground truth to check against. Install it: "
                        "Windows -> https://github.com/UB-Mannheim/tesseract/wiki, "
                        "Linux/Docker -> apt-get install tesseract-ocr (the image already does).")
            print(f"[ocr] Unavailable — diagram text extraction is OFF for this run: {e}{hint}")
        return ""


# ═════════════════════════════════════════════════════════════════════
#  STEP 6: Gemini Structuring (PREMIUM QUALITY MARKDOWN)
# ═════════════════════════════════════════════════════════════════════
async def structure_notes_pro(
    transcript: str, enriched_frames: list[dict],
    subject: str, topic: str, language: str = "English"
) -> dict:
    """Returns {'title': str, 'markdown': str}.

    Routed through llm_router, so the notes survive one provider being down
    (see NOTES_PROVIDER_CHAIN) rather than failing the chunk outright.
    """
    frame_ctx = "\n".join([
        f"Frame {i} ({f['time']}s): {f['description'] or 'No diagram'} {'[HAS DIAGRAM]' if f['is_diagram'] else ''}"
        + (f"\n  OCR text (ground truth — exact characters read off the image; "
           f"trust this over the description for precise wording/formulas): {f['ocr_text']}"
           if f.get('ocr_text') else "")
        for i, f in enumerate(enriched_frames)
    ])

    prompt = f"""You are an ELITE Indian exam topper creating a WORLD-CLASS structured study guide in Markdown.

SUBJECT: {subject} | TOPIC: {topic}
LANGUAGE: Explain concepts in {language}. (Keep technical terms, formulas, and labels in English)

DIAGRAM FRAMES AVAILABLE:
{frame_ctx}

TRANSCRIPT:
{transcript}

══════════════════════════════════════════════════
Write notes a topper would actually revise from the night before the exam.
══════════════════════════════════════════════════

STRUCTURE — follow this architecture, using only the parts the transcript
actually supports. Never invent content to fill a heading; drop headings
that have nothing real behind them.

## <Concept name>
> **Definition.** One precise sentence. Bold the term being defined.

**Key formula**
$$<formula>$$
- What each symbol means, one line each
- Conditions / when it applies

**How it works** — the reasoning in 2-5 tight bullets, in the order the
lecturer builds it. Show the derivation steps when one is given.

**Worked example** — if the lecturer solves one, reproduce it as
numbered steps ending in the boxed result. Keep their numbers.

**Watch out** — the mistakes, edge cases and sign/direction traps the
lecturer flags. Only real ones from the transcript.

RULES
1. Markdown. Headings (##, ###), bullets, **bold** for every key term,
   blockquotes for definitions, and tables whenever two or more things are
   compared (scalar vs vector, cases of a formula, etc).
2. EVERY formula, symbol and variable in LaTeX: $$...$$ for display,
   $...$ inline. Write $\\vec{{a}} \\times \\vec{{b}}$, never "a x b".
3. For EVERY [HAS DIAGRAM] frame you MUST insert `![diagram](frame_index)`
   — e.g. `![diagram](2)` — placed immediately AFTER the paragraph that
   explains it, never in a heading or list item.
4. Cover everything taught in the transcript, in the order it was taught.
   Skip pure filler: greetings, "can you hear me", admin, digressions.
5. Be dense and specific. No "this is an important concept" padding — state
   the concept. Prefer a formula or a number over a sentence about it.
6. End with `## Quick Revision` — 3-6 one-line takeaways, the formulas that
   must be memorised, and (only if the lecturer set any) practice questions.
7. Explanations in {language}; keep technical terms, formulas and labels in
   English.
8. Return a short, specific "title" naming what this segment actually
   covers — "Cross Product & Area of a Parallelogram", not "{subject}".
9. When reading text/formulas/labels off a diagram image below, transcribe
   them EXACTLY as shown — these are tightly cropped close-ups, so treat
   what's legible in them as ground truth over any paraphrase you'd guess."""

    # The tightly-cropped diagram images (not the full raw frames, which also
    # carry the lecturer and background) — a cleaner, zoomed-in image gets
    # more accurate formula/label readings. Only providers that accept images
    # receive these; a text-only fallback still has the OCR text and frame
    # descriptions embedded in the prompt above.
    diagram_images = []
    for f in enriched_frames:
        if not f.get('is_diagram'):
            continue
        img_b64 = f.get('cropped_b64') or f.get('b64', '')
        if img_b64:
            diagram_images.append(base64.b64decode(img_b64))

    def _structure():
        data, provider = llm_router.generate_json(
            prompt, diagram_images,
            max_tokens=16000, temperature=0.2,
            response_schema=ChunkNotes,
        )
        markdown = data.get("markdown", "")
        if not markdown:
            raise RuntimeError(f"{provider} returned no markdown for this chunk")
        return {"title": data.get("title") or topic, "markdown": markdown}

    return await asyncio.get_event_loop().run_in_executor(_executor, _structure)


# ═════════════════════════════════════════════════════════════════════
#  MAIN PIPELINE
# ═════════════════════════════════════════════════════════════════════
async def process_video(
    job_id: str, video_path: str,
    subject: str = "General", topic: str = "Lecture Notes",
    language: str = "English"
):
    import math
    with tempfile.TemporaryDirectory(prefix="nexusnotes_") as tmp_dir:
        work_dir = Path(tmp_dir)
        t0 = time.time()

        try:
            # ── Get duration first ────────────────────────────────────
            duration = get_video_duration(video_path)
            max_kf   = compute_max_frames(duration)
            print(f"[pipeline] Video: {duration:.0f}s, will extract ~{max_kf} frames")

            # ── Phase 1: Keyframe extraction (entire video) ───────────
            _update_job(job_id, "extracting_audio", 5, "🚀 Analyzing video frames...")
            loop = asyncio.get_event_loop()
            
            # Extract keyframes for the entire video at once
            all_raw_frames = await loop.run_in_executor(_executor, extract_keyframes, video_path, max_kf)
            _update_job(job_id, "extracting_frames", 15,
                        f"✅ {len(all_raw_frames)} frames extracted from {duration:.0f}s video")

            # ── Phase 1.5: Extract the full audio track ONCE ──────────
            # Chunks used to each re-open the original video and decode past
            # the same (possibly imperfect) video stream to reach the audio
            # — meaning a video whose H.264 stream had any corruption paid
            # for that corruption's risk on every single chunk, and a
            # decode failure on chunk 1 reliably repeated on chunks 2 and 3
            # for the identical reason. One extraction, resiliently (see
            # extract_audio's flags), then chunks slice this clean mp3 —
            # cheaper, faster, and each chunk no longer touches the video's
            # video stream at all.
            full_audio_path = str(work_dir / "full_audio.mp3")
            await loop.run_in_executor(_executor, extract_audio, video_path, full_audio_path)

            # ── Divide processing into 15-minute segments ─────────────
            chunk_dur = 900.0  # 15 minutes
            num_chunks = int(math.ceil(duration / chunk_dur))
            if num_chunks == 0:
                num_chunks = 1

            chunk_markdowns = []
            all_enriched_frames = []
            global_frame_offset = 0
            all_transcripts = []
            final_title = topic
            successful_chunks = 0

            MAX_CHUNK_RETRIES = 2

            async def _run_one_chunk(c_idx: int, start_t: float, end_t: float, cur_duration: float):
                """Does the actual transcribe→analyze→crop→structure work for
                one chunk. Raises on failure; the caller decides whether to
                retry. Kept side-effect-free w.r.t. the outer accumulator
                lists so a failed attempt can be retried cleanly."""
                detail_msg = f"⚡ Processing chunk {c_idx+1}/{num_chunks} ({start_t:.0f}s - {end_t:.0f}s)..."
                print(f"[pipeline] Processing chunk {c_idx+1}/{num_chunks} ({start_t:.0f}s - {end_t:.0f}s)...")
                _update_job(job_id, "transcribing", int(20 + (c_idx / num_chunks) * 60), detail_msg)

                chunk_raw_frames = [f for f in all_raw_frames if start_t <= f['time'] < end_t]

                audio_chunk_path = str(work_dir / f"audio_chunk_{c_idx}.mp3")
                await loop.run_in_executor(_executor, slice_audio_chunk, full_audio_path, audio_chunk_path, start_t, cur_duration)

                # Transcribe FIRST — frame analysis is grounded in the transcript
                # (see module docstring), so it can no longer run concurrently
                # with transcription the way it used to.
                transcript_text = await transcribe_audio(audio_chunk_path, cur_duration)

                try: os.unlink(audio_chunk_path)
                except: pass

                _update_job(job_id, "analyzing_visuals", int(20 + (c_idx / num_chunks) * 60) + 5,
                            f"👁️ Cross-referencing {len(chunk_raw_frames)} frames with transcript...")
                chunk_enriched_frames = await analyze_frames_for_diagrams(chunk_raw_frames, transcript_text)

                n_chunk_diagrams = sum(1 for f in chunk_enriched_frames if f.get('is_diagram'))
                print(f"[pipeline] Chunk {c_idx+1}: {n_chunk_diagrams} diagrams found. Cropping + OCR...")

                def _crop_chunk():
                    for f in chunk_enriched_frames:
                        f['cropped_b64'] = crop_diagram(f)
                        if f.get('is_diagram'):
                            f['ocr_text'] = ocr_diagram_text(f['cropped_b64'])
                await loop.run_in_executor(_executor, _crop_chunk)

                print(f"[pipeline] Structuring notes for chunk {c_idx+1}...")
                chunk_notes = await structure_notes_pro(
                    transcript_text or "(No audio transcription available for this section)",
                    chunk_enriched_frames, subject, topic, language
                )
                return transcript_text, chunk_enriched_frames, chunk_notes

            # Chunks are independent of one another — chunk 2's transcript
            # never informs chunk 1's — so they run concurrently instead of
            # one 15-minute segment at a time. (Within a chunk the phases stay
            # sequential; frame analysis still needs that chunk's transcript.)
            # Bounded so a long lecture doesn't fire every segment at the API
            # simultaneously and collect rate-limit errors for its trouble.
            sem = asyncio.Semaphore(_MAX_CONCURRENT_CHUNKS)
            done_count = 0

            async def _chunk_with_retries(c_idx: int, start_t: float, end_t: float, cur_duration: float):
                nonlocal done_count
                last_err = None
                async with sem:
                    for attempt in range(MAX_CHUNK_RETRIES + 1):
                        try:
                            result = await _run_one_chunk(c_idx, start_t, end_t, cur_duration)
                            done_count += 1
                            _update_job(job_id, "transcribing",
                                        int(20 + (done_count / num_chunks) * 60),
                                        f"✅ Finished segment {done_count}/{num_chunks}...")
                            return result, None
                        except Exception as e:
                            last_err = e
                            if attempt < MAX_CHUNK_RETRIES:
                                delay = 3.0 * (2 ** attempt)
                                print(f"[pipeline] Chunk {c_idx+1} attempt {attempt + 1} failed: {e}. Retrying in {delay}s...")
                                await asyncio.sleep(delay)
                    print(f"[pipeline] Chunk {c_idx+1} failed after {MAX_CHUNK_RETRIES + 1} attempts: {last_err}")
                    done_count += 1
                    return None, last_err

            specs = []
            for c_idx in range(num_chunks):
                start_t = c_idx * chunk_dur
                end_t = min(start_t + chunk_dur, duration)
                if end_t - start_t <= 0:
                    continue
                specs.append((c_idx, start_t, end_t, end_t - start_t))

            chunk_outcomes = await asyncio.gather(*[
                _chunk_with_retries(*spec) for spec in specs
            ])

            # Assembled strictly in timeline order regardless of which chunk
            # finished first — global_frame_offset only means anything if the
            # frames are appended in the same order as the markdown.
            last_chunk_err = None
            for (c_idx, start_t, end_t, _), (chunk_result, err) in zip(specs, chunk_outcomes):
                if chunk_result is None:
                    # Don't let one bad chunk discard every chunk already
                    # completed — note the gap in the notes and keep going.
                    last_chunk_err = err or last_chunk_err
                    chunk_markdowns.append(
                        f"\n\n> ⚠️ **Note:** the segment from {start_t:.0f}s–{end_t:.0f}s could not be "
                        f"processed and was skipped ({err}). The rest of the lecture continues below."
                    )
                    continue

                transcript_text, chunk_enriched_frames, chunk_notes = chunk_result

                if transcript_text.strip():
                    all_transcripts.append(transcript_text)

                chunk_md = chunk_notes.get("markdown", "")
                if c_idx == 0 and chunk_notes.get("title"):
                    final_title = chunk_notes["title"]

                # Adjust the locally referenced frame indices in the generated markdown chunk to align globally
                chunk_md_adjusted = re.sub(
                    r'!\[diagram\]\((\d+)\)',
                    lambda m: f'![diagram]({global_frame_offset + int(m.group(1))})',
                    chunk_md
                )
                chunk_markdowns.append(chunk_md_adjusted)

                # Append to global lists and update offset
                all_enriched_frames.extend(chunk_enriched_frames)
                global_frame_offset += len(chunk_enriched_frames)
                successful_chunks += 1

            if successful_chunks == 0:
                raise RuntimeError(
                    f"All {num_chunks} chunk(s) failed to process — nothing to show. "
                    f"Last error: {last_chunk_err}"
                )

            # ── Phase 6: Assembly ──────────────────────────────────────
            _update_job(job_id, "rendering", 90, "🎨 Formatting Topper Flow...")

            # Diagram images — uploaded to object storage when configured
            # (services/object_storage.py), falling back to inline base64
            # data URIs when it isn't (the original behavior, zero setup
            # needed for local dev).
            diagram_images = {}

            def _assemble_diagram_images():
                for i, f in enumerate(all_enriched_frames):
                    if not f.get('is_diagram'):
                        continue
                    b64 = f.get('cropped_b64') or f.get('b64', '')
                    if not b64:
                        continue
                    uploaded_url = object_storage.upload_diagram_image(job_id, i, base64.b64decode(b64))
                    diagram_images[str(i)] = uploaded_url or f"data:image/jpeg;base64,{b64}"

            await loop.run_in_executor(_executor, _assemble_diagram_images)

            # Join markdown of all chunks
            full_markdown = "\n\n".join(chunk_markdowns)
            # Drop any ![diagram](n) the model hallucinated for a frame we
            # don't actually have an image for, so the frontend never
            # silently renders a broken/blank image slot.
            full_markdown = re.sub(
                r'!\[diagram\]\((\d+)\)',
                lambda m: m.group(0) if m.group(1) in diagram_images else '',
                full_markdown
            )
            full_transcript = " ".join(all_transcripts)

            canvas = {
                "title": final_title,
                "markdownContent": full_markdown,
                "diagramImages": diagram_images,
                "lines": [],
                "stickies": [],
                "images": []
            }

            elapsed = round(time.time() - t0, 1)
            jobs[job_id]["status"]     = "completed"
            jobs[job_id]["result"]     = canvas
            jobs[job_id]["transcript"] = full_transcript
            _update_job(job_id, "done", 100,
                        f"✅ Done in {elapsed}s — Topper Flow generated!")

        except Exception as e:
            import traceback; traceback.print_exc()
            jobs[job_id]["status"] = "error"
            jobs[job_id]["error"]  = str(e)
            _update_job(job_id, "error", 0, str(e))


# ═════════════════════════════════════════════════════════════════════
#  CANVAS BUILDER — Page-Aware Section Block Layout
#  • A4_WIDTH=800 / A4_HEIGHT=1131 / PAGE_GAP=40
#  • Each section block is measured, then placed—bumped to next page if needed
#  • Images cropped from video frames are embedded inline inside each block
# ═════════════════════════════════════════════════════════════════════

A4_W    = 800
A4_H    = 1131
PG_GAP  = 40
PG_SLOT = A4_H + PG_GAP   # 1171 px per page slot

MARGIN_X  = 40    # left margin inside page
MARGIN_Y  = 36    # top/bottom margin inside page
COL_W     = A4_W - MARGIN_X * 2   # 720 px

INNER_PAD = 20    # padding inside section bg
INNER_GAP = 40    # gap between inner cards (high value prevents overlap)
OUTER_GAP = 60    # gap between section blocks
HEADER_H  = 40    # colored section header bar height

SECTION_THEMES = [
    ("#6366f1", "#eef2ff"),   # Indigo
    ("#0ea5e9", "#f0f9ff"),   # Sky
    ("#10b981", "#f0fdf4"),   # Emerald
    ("#f59e0b", "#fffbeb"),   # Amber
    ("#8b5cf6", "#faf5ff"),   # Violet
    ("#ef4444", "#fef2f2"),   # Red
    ("#ec4899", "#fdf2f8"),   # Pink
    ("#14b8a6", "#f0fdfa"),   # Teal
]


def _page_top(page_idx: int) -> int:
    return page_idx * PG_SLOT + MARGIN_Y


def _page_bottom(page_idx: int) -> int:
    return page_idx * PG_SLOT + A4_H - MARGIN_Y


def build_canvas(structured: dict, frames: list[dict]) -> dict:
    stickies    = []
    n           = 0
    placed_idxs = set()

    def nid():
        nonlocal n; n += 1
        return f"vn_{n}_{uuid.uuid4().hex[:6]}"

    page        = 0
    y           = _page_top(0)    # current vertical cursor (stage coords)
    x           = MARGIN_X

    def next_page():
        nonlocal page, y
        page += 1
        y = _page_top(page)

    def ensure_space(needed: int):
        """If `needed` px won't fit on current page, move to next."""
        if y + needed > _page_bottom(page):
            next_page()

    # ── Helpers to emit individual inner-card stickies ─────────────────────
    def _emit_inner_card(kind: str, h: int, data: dict, cy: int, ix: int, iw: int):
        """Emit one inner card at (ix, cy). Returns list of stickies appended."""
        created = []
        if kind == "diagram_image":
            b64 = data["b64"]
            cap = data.get("caption", "")
            dw  = data.get("dw", iw)
            dh  = data.get("dh", 280)
            created.append({
                "id": nid(), "x": ix + max(0, (iw - dw) // 2), "y": cy,
                "width": dw, "height": dh,
                "text": "", "color": "transparent",
                "blockType": "diagram_image",
                "dataURL": f"data:image/jpeg;base64,{b64}",
            })
            if cap:
                created.append({
                    "id": nid(), "x": ix, "y": cy + dh + 4,
                    "width": iw, "height": 28,
                    "text": f"🖼️ _{cap}_",
                    "color": "#fef9c3", "blockType": "text",
                })
        elif kind == "formula":
            created.append({
                "id": nid(), "x": ix, "y": cy, "width": iw, "height": h,
                "text": data["text"],
                "color": "#fce7f3" if data.get("exam") else "#e0e7ff",
                "blockType": "formula",
                "isExamImportant": bool(data.get("exam")),
            })
        elif kind == "definition":
            created.append({
                "id": nid(), "x": ix, "y": cy, "width": iw, "height": h,
                "text": data["text"],
                "color": "#dbeafe", "blockType": "quote",
                "isExamImportant": bool(data.get("exam")),
            })
        elif kind == "code":
            created.append({
                "id": nid(), "x": ix, "y": cy, "width": iw, "height": h,
                "text": data["text"],
                "color": "#0f172a", "blockType": "code",
            })
        else:  # text, key_points, summary, margin_note
            COLOR_MAP = {
                "key_points":  "#fef9c3",
                "summary":     "#dcfce7",
                "margin_note": "#fff7ed",
            }
            bg = "#fef3c7" if data.get("imp") else COLOR_MAP.get(kind, "#f8fafc")
            created.append({
                "id": nid(), "x": ix, "y": cy, "width": iw, "height": h,
                "text": data["text"],
                "color": bg, "blockType": "text",
            })
        stickies.extend(created)

    # ── Measure a section's inner cards ────────────────────────────────────
    def _measure_block(block: list[dict]) -> list[tuple]:
        """Return list of (kind, height, data) for all non-heading items."""
        
        def _calc_text_h(txt: str, chars_per_line=60, line_h=28, pad=40) -> int:
            if not txt: return pad
            lines = txt.split('\n')
            total_lines = sum(max(1, (len(ln) + chars_per_line - 1) // chars_per_line) for ln in lines)
            return total_lines * line_h + pad

        cards = []
        for sec in block:
            t = sec.get("type", "text")
            if t == "heading":
                continue
            elif t == "text":
                txt = sec.get("text", "")
                h   = _calc_text_h(txt, chars_per_line=80, line_h=24, pad=20)
                cards.append(("text", h, {"text": txt, "imp": sec.get("isImportant", False)}))
            elif t == "formula":
                lbl = sec.get("label", "")
                ltx = sec.get("latex", "")
                drv = sec.get("derivation", "")
                exam = sec.get("isExamImportant", False)
                md   = f"📐 **{lbl}**\n$$  {ltx}  $$"
                if drv: md += f"\n↳ _{drv}_"
                h = _calc_text_h(md, chars_per_line=55, line_h=26, pad=40)
                cards.append(("formula", h, {"text": md, "exam": exam}))
            elif t == "definition":
                trm  = sec.get("term", "")
                defn = sec.get("definition", "")
                exam = sec.get("isExamImportant", False)
                h = _calc_text_h(f"📖 **{trm}**\n{defn}", chars_per_line=75, line_h=24, pad=24)
                cards.append(("definition", h, {"text": f"📖 **{trm}**\n{defn}", "exam": exam}))
            elif t == "diagram_ref":
                fi  = sec.get("frame_index")
                cap = sec.get("caption", "")
                if fi is not None and 0 <= fi < len(frames):
                    f = frames[fi]
                    b64 = f.get('cropped_b64') or f.get('b64', '')
                    if b64:
                        placed_idxs.add(fi)
                        ow = f.get('crop_width') or f.get('width', 800)
                        oh = f.get('crop_height') or f.get('height', 600)
                        dw = COL_W - INNER_PAD * 2
                        dh = min(int(dw * oh / max(ow, 1)), 440)
                        total_h = dh + (32 if cap else 8)
                        cards.append(("diagram_image", total_h,
                                      {"b64": b64, "caption": cap, "dw": dw, "dh": dh}))
            elif t == "step_list":
                steps = sec.get("steps", [])
                txt   = f"📋 **{sec.get('title', 'Steps')}**\n\n" + "\n".join(f"{i+1}. {s}" for i, s in enumerate(steps))
                h = _calc_text_h(txt, chars_per_line=75, pad=24)
                cards.append(("text", h, {"text": txt}))
            elif t == "comparison_table":
                hdrs = sec.get("headers", [])
                rows = sec.get("rows", [])
                txt  = f"📊 **{sec.get('title', 'Table')}**\n\n"
                if hdrs:
                    txt += "| " + " | ".join(hdrs) + " |\n"
                    txt += "| " + " | ".join(["---"] * len(hdrs)) + " |\n"
                for r in rows:
                    txt += "| " + " | ".join(str(c) for c in r) + " |\n"
                h = _calc_text_h(txt, chars_per_line=70, line_h=26, pad=30)
                cards.append(("text", h, {"text": txt}))
            elif t == "flowchart":
                nodes = sec.get("nodes", [])
                conn  = sec.get("connections", "")
                txt   = f"🔄 **{sec.get('title', 'Process')}**\n\n" + (conn or " → ".join(nodes))
                h = _calc_text_h(txt)
                cards.append(("code", h, {"text": txt}))
            elif t == "key_points":
                pts = sec.get("points", [])
                txt = "🔑 **Key Points**\n\n" + "\n".join(f"• {p}" for p in pts)
                h = _calc_text_h(txt, pad=24)
                cards.append(("key_points", h, {"text": txt}))
            elif t == "summary":
                pts = sec.get("points", [])
                txt = "📝 **Summary**\n\n" + "\n".join(f"✅ {p}" for p in pts)
                h = _calc_text_h(txt, pad=24)
                cards.append(("summary", h, {"text": txt}))
            elif t == "margin_note":
                txt = sec.get("text", "")
                emo = sec.get("emoji", "💡")
                h = _calc_text_h(f"{emo} {txt}", chars_per_line=65, pad=20)
                cards.append(("margin_note", h, {"text": f"{emo} {txt}"}))
        return cards

    def _block_height(inner_cards: list[tuple]) -> int:
        if not inner_cards:
            return HEADER_H + INNER_PAD * 2
        return HEADER_H + INNER_PAD + sum(c[1] for c in inner_cards) + INNER_GAP * (len(inner_cards) - 1) + INNER_PAD

    # ── Title card ─────────────────────────────────────────────────────────
    title = structured.get("title", "Lecture Notes")
    ensure_space(76)
    stickies.append({
        "id": nid(), "x": x, "y": y, "width": COL_W, "height": 72,
        "text": title,
        "color": "#1e1b4b", "blockType": "section_header", "headerColor": "#1e1b4b",
    })
    y += 72 + OUTER_GAP

    # ── Group into topic blocks ────────────────────────────────────────────
    blocks: list[list[dict]] = []
    cur: list[dict] = []
    for sec in structured.get("sections", []):
        if sec.get("type") == "heading" and sec.get("level", 2) <= 2:
            if cur: blocks.append(cur)
            cur = [sec]
        else:
            cur.append(sec)
    if cur: blocks.append(cur)

    # If no heading groups (flat list), treat all as one block
    if not blocks and structured.get("sections"):
        blocks = [structured["sections"]]

    # ── Render each section block ──────────────────────────────────────────
    for bi, block in enumerate(blocks):
        hdr_color, bg_color = SECTION_THEMES[bi % len(SECTION_THEMES)]

        heading_sec  = block[0] if block and block[0].get("type") == "heading" else None
        heading_text = heading_sec.get("text", "Section") if heading_sec else "Notes"

        inner_cards  = _measure_block(block)
        block_h      = _block_height(inner_cards)
        page_avail   = _page_bottom(page) - y    # space left on current page

        # If block doesn't fit at all, go to next page
        # If block fits entirely, keep on current page
        # If block is taller than a full page, we keep it anyway (content scrolls)
        if page_avail < HEADER_H + INNER_PAD + 60 and block_h > page_avail:
            next_page()

        block_y = y   # top of this section block

        # Background card (rendered first = bottom z-order)
        stickies.append({
            "id": nid(), "x": x, "y": block_y,
            "width": COL_W, "height": block_h,
            "text": "", "color": bg_color, "blockType": "section_bg",
        })

        # Header bar
        stickies.append({
            "id": nid(), "x": x, "y": block_y,
            "width": COL_W, "height": HEADER_H,
            "text": heading_text,
            "color": hdr_color, "blockType": "section_header", "headerColor": hdr_color,
        })

        # Inner cards
        cy = block_y + HEADER_H + INNER_PAD
        ix = x + INNER_PAD
        iw = COL_W - INNER_PAD * 2

        for kind, h, data in inner_cards:
            _emit_inner_card(kind, h, data, cy, ix, iw)
            cy += h + INNER_GAP

        y = block_y + block_h + OUTER_GAP

    # ── Unplaced diagram frames ────────────────────────────────────────────
    unplaced = [(i, f) for i, f in enumerate(frames)
                if f.get('is_diagram') and i not in placed_idxs]
    if unplaced:
        ensure_space(HEADER_H + INNER_PAD)
        stickies.append({
            "id": nid(), "x": x, "y": y, "width": COL_W, "height": HEADER_H,
            "text": "📸 Additional Diagrams",
            "color": "#6366f1", "blockType": "section_header", "headerColor": "#6366f1",
        })
        y += HEADER_H + INNER_PAD

        for i, f in unplaced:
            b64 = f.get('cropped_b64') or f.get('b64', '')
            if not b64: continue
            ow = f.get('crop_width') or f.get('width', 800)
            oh = f.get('crop_height') or f.get('height', 600)
            dw = COL_W - INNER_PAD * 2
            dh = min(int(dw * oh / max(ow, 1)), 440)
            cap = f.get('description', '')
            total_h = dh + (32 if cap else 8)
            ensure_space(total_h + INNER_GAP)
            _emit_inner_card("diagram_image", total_h,
                             {"b64": b64, "caption": cap, "dw": dw, "dh": dh},
                             y, x + INNER_PAD, COL_W - INNER_PAD * 2)
            y += total_h + INNER_GAP

    return {
        "title": title,
        "stickies": stickies,
        "images": [],
        "total_sections": len(structured.get("sections", [])),
    }

