"""
services/llm_router.py — the provider fallback chain behind notes generation.

The pipeline used to be hard-wired to one vendor, so a revoked key or an
outage killed the whole feature (both happened during development). What's
under test here is that the chain actually routes around a dead provider,
that placeholder keys count as "not configured" rather than being dialled,
and that a reply wrapped in prose or code fences still parses.

No network: every provider call is monkeypatched.
"""
import json

import pytest

from services import llm_router


@pytest.fixture(autouse=True)
def clean_env(monkeypatch):
    for spec in llm_router.PROVIDERS.values():
        monkeypatch.delenv(spec.key_env, raising=False)
        monkeypatch.delenv(f"NEXUS_{spec.name.upper()}_MODEL", raising=False)
    monkeypatch.delenv("NOTES_PROVIDER_CHAIN", raising=False)


def _stub_calls(monkeypatch, behaviour):
    """behaviour: {provider_name: str_reply_or_Exception}."""
    calls = []

    def make(kind_name):
        def fn(spec, prompt, images, model, max_tokens, temperature, **kwargs):
            calls.append({"provider": spec.name, "model": model, "n_images": len(images)})
            outcome = behaviour[spec.name]
            if isinstance(outcome, Exception):
                raise outcome
            return outcome
        return fn

    monkeypatch.setattr(llm_router, "_call_gemini", make("gemini"))
    monkeypatch.setattr(llm_router, "_call_anthropic", make("anthropic"))
    monkeypatch.setattr(llm_router, "_call_openai_compatible", make("openai_compatible"))
    return calls


_OK = json.dumps({"title": "T", "markdown": "# notes"})


def test_first_healthy_provider_wins_and_later_ones_are_not_called(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "real-gemini")
    monkeypatch.setenv("GROQ_API_KEY", "real-groq")
    calls = _stub_calls(monkeypatch, {"gemini": _OK, "groq": _OK})

    data, provider = llm_router.generate_json("p", chain="gemini,groq")

    assert provider == "gemini"
    assert data["title"] == "T"
    assert [c["provider"] for c in calls] == ["gemini"]


def test_falls_through_to_the_next_provider_when_the_first_fails(monkeypatch, capsys):
    """The real incident: every Gemini key rejected. The job must survive on
    the next provider instead of losing the chunk."""
    monkeypatch.setenv("GEMINI_API_KEY", "revoked")
    monkeypatch.setenv("GROQ_API_KEY", "real-groq")
    calls = _stub_calls(monkeypatch, {
        "gemini": RuntimeError("401 API key not valid"),
        "groq": _OK,
    })

    data, provider = llm_router.generate_json("p", chain="gemini,groq")

    assert provider == "groq"
    assert data["markdown"] == "# notes"
    assert [c["provider"] for c in calls] == ["gemini", "groq"]
    assert "Recovered on groq" in capsys.readouterr().out


def test_every_provider_failing_raises_with_all_the_reasons(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "bad")
    monkeypatch.setenv("GROQ_API_KEY", "bad")
    _stub_calls(monkeypatch, {
        "gemini": RuntimeError("gemini exploded"),
        "groq": RuntimeError("groq exploded"),
    })

    with pytest.raises(RuntimeError) as exc:
        llm_router.generate_json("p", chain="gemini,groq")

    msg = str(exc.value)
    assert "gemini exploded" in msg and "groq exploded" in msg


def test_providers_without_a_key_are_skipped_not_dialled(monkeypatch):
    """Calling an unconfigured provider wastes a request and, worse, an
    HTTP timeout before the working one is even tried."""
    monkeypatch.setenv("GROQ_API_KEY", "real-groq")
    calls = _stub_calls(monkeypatch, {"groq": _OK})

    _, provider = llm_router.generate_json("p", chain="gemini,groq")

    assert provider == "groq"
    assert [c["provider"] for c in calls] == ["groq"]


@pytest.mark.parametrize("placeholder", ["your_key_here", "your_anthropic_api_key_here", "   "])
def test_placeholder_keys_from_env_example_count_as_unconfigured(monkeypatch, placeholder):
    monkeypatch.setenv("GEMINI_API_KEY", placeholder)
    monkeypatch.setenv("GROQ_API_KEY", "real-groq")
    _stub_calls(monkeypatch, {"groq": _OK})

    _, provider = llm_router.generate_json("p", chain="gemini,groq")
    assert provider == "groq"


def test_no_configured_provider_says_what_to_set(monkeypatch):
    with pytest.raises(RuntimeError, match="No LLM provider is configured"):
        llm_router.generate_json("p", chain="gemini,groq")


def test_images_only_go_to_providers_that_accept_them(monkeypatch):
    """A text-only model must still be usable — it gets the prompt (which
    carries OCR text and frame descriptions), just not the images."""
    monkeypatch.setenv("GROQ_API_KEY", "real-groq")
    calls = _stub_calls(monkeypatch, {"groq": _OK})

    llm_router.generate_json("p", [b"jpegbytes", b"more"], chain="groq")

    assert llm_router.PROVIDERS["groq"].supports_images is False
    # The router still hands them over; the transport drops them for
    # text-only providers, which is asserted separately below.
    assert calls[0]["n_images"] == 2


def test_openai_compatible_transport_omits_images_for_text_only_providers(monkeypatch):
    sent = {}

    class _Resp:
        status_code = 200
        def json(self):
            return {"choices": [{"message": {"content": _OK}}]}

    def fake_post(url, headers=None, json=None, timeout=None):
        sent.update(json)
        return _Resp()

    monkeypatch.setattr(llm_router.requests, "post", fake_post)
    monkeypatch.setenv("GROQ_API_KEY", "real-groq")

    llm_router.generate_json("the prompt", [b"jpegbytes"], chain="groq")

    # A text-only model must receive a plain string, never image parts it
    # would reject with a 400.
    assert isinstance(sent["messages"][0]["content"], str)


def test_model_is_overridable_per_provider(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "real-groq")
    monkeypatch.setenv("NEXUS_GROQ_MODEL", "openai/gpt-oss-120b")
    calls = _stub_calls(monkeypatch, {"groq": _OK})

    llm_router.generate_json("p", chain="groq")
    assert calls[0]["model"] == "openai/gpt-oss-120b"


def test_unknown_provider_names_are_skipped_rather_than_crashing(monkeypatch, capsys):
    monkeypatch.setenv("GROQ_API_KEY", "real-groq")
    _stub_calls(monkeypatch, {"groq": _OK})

    _, provider = llm_router.generate_json("p", chain="nope,groq")

    assert provider == "groq"
    assert "Unknown provider" in capsys.readouterr().out


@pytest.mark.parametrize("reply", [
    '```json\n{"title":"T","markdown":"# notes"}\n```',
    'Here you go:\n{"title":"T","markdown":"# notes"}',
    '{"title":"T","markdown":"# notes"}',
])
def test_json_survives_fences_and_preamble(monkeypatch, reply):
    """Providers honour "return only JSON" to varying degrees; a stray code
    fence must not cost a whole chunk of notes."""
    monkeypatch.setenv("GROQ_API_KEY", "real-groq")
    _stub_calls(monkeypatch, {"groq": reply})

    data, _ = llm_router.generate_json("p", chain="groq")
    assert data["markdown"] == "# notes"
