"""
analyze_frames_for_diagrams in services/video_notes_service.py.

Regression tests for the bug that made a 41-minute lecture produce notes with
zero images: the whole chunk's frames went to Gemini in ONE call capped at
max_output_tokens=4000, but gemini-2.5-flash spends "thinking" tokens out of
that same budget (~200+ per image). With 30+ frames it ran out, the reply came
back truncated, json.loads failed, a bare `except: pass` returned [], and every
frame silently defaulted to is_diagram=False — indistinguishable in the logs
from a lecture that genuinely contains no diagrams.
"""
import asyncio
import base64
import json

import pytest

import services.video_notes_service as vns


def _frames(n):
    tiny_jpeg = base64.b64encode(b"\xff\xd8\xff\xd9").decode()
    return [{"b64": tiny_jpeg, "width": 320, "height": 240, "time": float(i)} for i in range(n)]


class _Resp:
    def __init__(self, text):
        self.text = text


def _payload(indices, is_diagram=True):
    return json.dumps({"frames": [
        {
            "index": i,
            "is_diagram": is_diagram,
            "description": f"frame {i}",
            "crop_x_pct": 10.0, "crop_y_pct": 5.0,
            "crop_w_pct": 80.0, "crop_h_pct": 85.0,
            "keywords": ["vector"],
        } for i in indices
    ]})


@pytest.fixture
def gemini(monkeypatch):
    """Captures each batch's call and replies with a well-formed batch."""
    calls = []

    monkeypatch.setattr(vns, "get_gemini_client", lambda: object())

    def fake_call(client, model, contents, config, **kwargs):
        # One text part per frame plus the shared prompt.
        n_images = sum(1 for c in contents if not isinstance(c, str))
        calls.append({"n_images": n_images, "config": config, "model": model})
        return _Resp(_payload(range(n_images)))

    monkeypatch.setattr(vns, "call_gemini_with_retry", fake_call)
    return calls


def _run(frames, transcript=""):
    return asyncio.run(vns.analyze_frames_for_diagrams(frames, transcript))


def test_frames_are_batched_rather_than_sent_in_one_oversized_call(gemini):
    _run(_frames(20))
    assert len(gemini) > 1, "20 frames must not go out as a single request"
    assert all(c["n_images"] <= vns._FRAME_ANALYSIS_BATCH_SIZE for c in gemini)


def test_batch_local_indices_map_back_to_global_frame_positions(gemini):
    """Each batch numbers its frames from 0, so without remapping every
    diagram would be attributed to the first few frames of the chunk."""
    n = vns._FRAME_ANALYSIS_BATCH_SIZE * 2 + 3
    result = _run(_frames(n))

    assert len(result) == n
    assert all(f["is_diagram"] for f in result)
    # Timestamps must still line up with the original frames.
    assert [f["time"] for f in result] == [float(i) for i in range(n)]


def test_a_failing_batch_does_not_silently_zero_out_the_others(monkeypatch, capsys):
    """The original bug's real damage was silence. One bad batch must lose
    only its own frames, loudly — not turn the whole lecture into 'no
    diagrams found'."""
    monkeypatch.setattr(vns, "get_gemini_client", lambda: object())

    state = {"n": 0}

    def flaky(client, model, contents, config, **kwargs):
        state["n"] += 1
        if state["n"] == 1:
            raise RuntimeError("Gemini exploded")
        n_images = sum(1 for c in contents if not isinstance(c, str))
        return _Resp(_payload(range(n_images)))

    monkeypatch.setattr(vns, "call_gemini_with_retry", flaky)

    n = vns._FRAME_ANALYSIS_BATCH_SIZE * 3
    result = _run(_frames(n))

    assert len(result) == n
    detected = sum(1 for f in result if f["is_diagram"])
    assert detected > 0, "surviving batches must still contribute their diagrams"
    assert detected == n - vns._FRAME_ANALYSIS_BATCH_SIZE

    out = capsys.readouterr().out
    assert "failed" in out.lower(), "a dropped batch must be reported, not swallowed"


def test_requests_a_token_budget_large_enough_for_thinking(gemini):
    """The precise cause of the original failure — 4000 was not enough once
    per-image thinking tokens were counted."""
    _run(_frames(4))
    assert gemini[0]["config"].max_output_tokens >= 8000


def test_uses_structured_output_so_a_truncated_reply_cannot_parse_to_nothing(gemini):
    _run(_frames(4))
    cfg = gemini[0]["config"]
    assert cfg.response_mime_type == "application/json"
    assert cfg.response_schema is vns.FrameAnalysisBatch


def test_classification_uses_the_configured_vision_model(gemini):
    """Benchmarked on hard lecture frames, the old hardcoded gemini-2.5-flash
    scored 3/5 — it called a blank board and a title card teaching content.
    The model must come from the configurable constant, not a literal."""
    _run(_frames(3))
    assert gemini[0]["model"] == vns.VISION_MODEL
    assert "2.5" not in vns.VISION_MODEL


def test_non_diagram_frames_carry_no_crop(monkeypatch):
    monkeypatch.setattr(vns, "get_gemini_client", lambda: object())

    def all_false(client, model, contents, config, **kwargs):
        n_images = sum(1 for c in contents if not isinstance(c, str))
        return _Resp(_payload(range(n_images), is_diagram=False))

    monkeypatch.setattr(vns, "call_gemini_with_retry", all_false)

    result = _run(_frames(3))
    assert all(f["crop"] is None for f in result)
    assert not any(f["is_diagram"] for f in result)
