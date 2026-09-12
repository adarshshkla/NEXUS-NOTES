"""
The Groq -> Deepgram -> Gemini -> local faster-whisper transcription chain
in services/video_notes_service.py. Every backend is mocked; what's under
test is the ordering, the retry-only-on-transient-errors rule, and that
each stage is only reached when every earlier one failed.

Groq goes first (not Deepgram) for accuracy on code-switched Hindi/English
lecture speech — see transcribe_audio's docstring for the full rationale.
"""
import asyncio
import pytest

import services.video_notes_service as vns


class _GroqAuthError(Exception):
    status_code = 401


class _GroqOverloaded(Exception):
    status_code = 503


@pytest.fixture
def calls(monkeypatch):
    log = []

    async def no_sleep(_):
        return None

    monkeypatch.setattr(vns.asyncio, "sleep", no_sleep)
    monkeypatch.setenv("GROQ_API_KEY", "gsk_test")
    # Deepgram is the fallback now — off by default in these tests so the
    # existing Groq/Gemini/local-whisper ordering tests don't all need to
    # additionally mock it. Tests that care about Deepgram set its key
    # explicitly and mock _transcribe_with_deepgram_once themselves.
    monkeypatch.delenv("DEEPGRAM_API_KEY", raising=False)
    return log


def _run(coro):
    return asyncio.run(coro)


def test_groq_success_short_circuits_the_chain(monkeypatch, calls):
    async def groq(path, duration, key):
        calls.append("groq")
        return "from groq"

    async def deepgram(path, key):
        calls.append("deepgram")
        return "from deepgram"

    monkeypatch.setattr(vns, "_transcribe_with_groq_once", groq)
    monkeypatch.setattr(vns, "_transcribe_with_deepgram_once", deepgram)

    assert _run(vns.transcribe_audio("a.mp3")) == "from groq"
    assert calls == ["groq"]


def test_auth_error_is_not_retried(monkeypatch, calls):
    """A bad key won't fix itself — retrying just burns time before the
    fallback. Exactly one Groq attempt, then straight to Deepgram."""
    async def groq(path, duration, key):
        calls.append("groq")
        raise _GroqAuthError("Invalid API Key")

    async def deepgram(path, key):
        calls.append("deepgram")
        return "from deepgram"

    monkeypatch.setenv("DEEPGRAM_API_KEY", "dg_test")
    monkeypatch.setattr(vns, "_transcribe_with_groq_once", groq)
    monkeypatch.setattr(vns, "_transcribe_with_deepgram_once", deepgram)

    assert _run(vns.transcribe_audio("a.mp3")) == "from deepgram"
    assert calls == ["groq", "deepgram"]


def test_transient_error_is_retried_then_succeeds(monkeypatch, calls):
    attempts = {"n": 0}

    async def groq(path, duration, key):
        calls.append("groq")
        attempts["n"] += 1
        if attempts["n"] < 3:
            raise _GroqOverloaded("503 overloaded")
        return "from groq on attempt 3"

    monkeypatch.setattr(vns, "_transcribe_with_groq_once", groq)

    assert _run(vns.transcribe_audio("a.mp3", retries=2)) == "from groq on attempt 3"
    assert calls == ["groq", "groq", "groq"]


def test_deepgram_failure_falls_back_to_gemini(monkeypatch, calls):
    async def groq(path, duration, key):
        calls.append("groq")
        raise _GroqAuthError("Invalid API Key")

    async def deepgram(path, key):
        calls.append("deepgram")
        raise RuntimeError("Deepgram unavailable")

    async def gemini(path):
        calls.append("gemini")
        return "from gemini"

    monkeypatch.setenv("DEEPGRAM_API_KEY", "dg_test")
    monkeypatch.setattr(vns, "_transcribe_with_groq_once", groq)
    monkeypatch.setattr(vns, "_transcribe_with_deepgram_once", deepgram)
    monkeypatch.setattr(vns, "transcribe_with_gemini", gemini)

    assert _run(vns.transcribe_audio("a.mp3")) == "from gemini"
    assert calls == ["groq", "deepgram", "gemini"]


def test_missing_deepgram_key_skips_straight_to_gemini(monkeypatch, calls):
    async def groq(path, duration, key):
        calls.append("groq")
        raise _GroqAuthError("Invalid API Key")

    async def gemini(path):
        calls.append("gemini")
        return "from gemini"

    monkeypatch.setattr(vns, "_transcribe_with_groq_once", groq)
    monkeypatch.setattr(vns, "transcribe_with_gemini", gemini)

    assert _run(vns.transcribe_audio("a.mp3")) == "from gemini"
    assert calls == ["groq", "gemini"]


def test_missing_groq_key_skips_groq_and_tries_deepgram_first(monkeypatch, calls):
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    monkeypatch.setenv("DEEPGRAM_API_KEY", "dg_test")

    async def groq(path, duration, key):
        calls.append("groq")
        return "should not be called"

    async def deepgram(path, key):
        calls.append("deepgram")
        return "from deepgram"

    monkeypatch.setattr(vns, "_transcribe_with_groq_once", groq)
    monkeypatch.setattr(vns, "_transcribe_with_deepgram_once", deepgram)

    assert _run(vns.transcribe_audio("a.mp3")) == "from deepgram"
    assert calls == ["deepgram"]


def test_full_chain_reaches_local_whisper(monkeypatch, calls):
    async def groq(path, duration, key):
        calls.append("groq")
        raise _GroqAuthError("Invalid API Key")

    async def gemini(path):
        calls.append("gemini")
        raise RuntimeError("Gemini audio processing failed")

    async def local(path):
        calls.append("local")
        return "from local whisper"

    monkeypatch.setattr(vns, "_transcribe_with_groq_once", groq)
    monkeypatch.setattr(vns, "transcribe_with_gemini", gemini)
    monkeypatch.setattr(vns, "transcribe_with_local_whisper", local)

    assert _run(vns.transcribe_audio("a.mp3")) == "from local whisper"
    assert calls == ["groq", "gemini", "local"]


def test_every_backend_failing_raises_clearly(monkeypatch, calls):
    async def fail(*a, **k):
        raise RuntimeError("down")

    monkeypatch.setattr(vns, "_transcribe_with_groq_once", fail)
    monkeypatch.setattr(vns, "transcribe_with_gemini", fail)
    monkeypatch.setattr(vns, "transcribe_with_local_whisper", fail)

    with pytest.raises(RuntimeError, match="All transcription backends"):
        _run(vns.transcribe_audio("a.mp3"))
