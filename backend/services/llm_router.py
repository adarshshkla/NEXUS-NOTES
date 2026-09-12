"""Provider-agnostic structured generation for the notes pipeline.

Why this exists
---------------
The video-to-notes pipeline used to be hard-wired to Gemini, so a bad key or
a provider outage took the whole feature down — which is exactly what happened
during development (Groq returned 401 for hours; separately a Gemini-only path
had no way to route around it). This module turns "which model writes the
notes" into configuration plus an ordered fallback chain, so one provider
being down degrades quality instead of killing the job.

Adding a provider is a registry entry, not a code path: Groq, OpenAI and
OpenRouter all speak the same OpenAI-compatible protocol and share one
implementation; Gemini and Anthropic each have their own request shape.

Deliberately built on `requests` (already a dependency) rather than each
vendor's SDK — three more SDKs would mean three more things to pin, resolve
and rebuild the image for, to make the same HTTPS POST.

Measured on this pipeline's own structuring task (rule compliance: every
diagram cited, no phantom citations, LaTeX, required sections):

    qwen/qwen3.8-27b   (groq)    1.7s   all rules pass
    openai/gpt-oss-120b(groq)    4.2s   all but \\vec LaTeX
    groq/compound      (groq)    6.3s   all rules pass
    gemini-3.8-flash   (gemini)  7.0s   all rules pass

Gemini stays the default primary despite being slowest here for one reason
the table doesn't show: it is the only configured provider that also receives
the *cropped diagram images*, so it can read formulas straight off the board
instead of trusting OCR text. Text-only providers are a real fallback, not an
equal substitute.
"""
import base64
import json
import os
import re
from dataclasses import dataclass
from typing import Optional

import requests

_TIMEOUT = 180


@dataclass(frozen=True)
class ProviderSpec:
    name: str
    kind: str               # "gemini" | "openai_compatible" | "anthropic"
    key_env: str
    default_model: str
    base_url: Optional[str] = None
    supports_images: bool = False


# Default models are the ones benchmarked above, or each vendor's current
# general-purpose model where we have no measurement of our own. Every one is
# overridable per-provider, e.g. NEXUS_GROQ_MODEL=openai/gpt-oss-120b.
PROVIDERS = {
    "gemini": ProviderSpec(
        name="gemini", kind="gemini", key_env="GEMINI_API_KEY",
        default_model="gemini-3.8-flash", supports_images=True,
    ),
    "groq": ProviderSpec(
        name="groq", kind="openai_compatible", key_env="GROQ_API_KEY",
        base_url="https://api.groq.com/openai/v1",
        default_model="qwen/qwen3.8-27b", supports_images=False,
    ),
    "anthropic": ProviderSpec(
        name="anthropic", kind="anthropic", key_env="ANTHROPIC_API_KEY",
        base_url="https://api.anthropic.com/v1",
        default_model="claude-sonnet-5", supports_images=True,
    ),
    "openai": ProviderSpec(
        name="openai", kind="openai_compatible", key_env="OPENAI_API_KEY",
        base_url="https://api.openai.com/v1",
        default_model="gpt-4o", supports_images=True,
    ),
    "openrouter": ProviderSpec(
        name="openrouter", kind="openai_compatible", key_env="OPENROUTER_API_KEY",
        base_url="https://openrouter.ai/api/v1",
        default_model="anthropic/claude-sonnet-4.5", supports_images=True,
    ),
    # ── Cheaper / open-model routes ───────────────────────────────────
    # All OpenAI-compatible, so they cost nothing but a registry entry.
    # Unbenchmarked here: no key was available to measure them on this
    # pipeline's own tasks, so the defaults are each vendor's general
    # -purpose model and should be treated as a starting point, not a
    # recommendation. Run the comparison before trusting one with notes.
    "huggingface": ProviderSpec(
        # Routes to whichever inference provider serves the model, behind
        # one HF token — handy for trying open models without an account
        # per vendor. Model ids are full repo ids ("Qwen/Qwen2.5-VL-7B-Instruct").
        name="huggingface", kind="openai_compatible", key_env="HF_TOKEN",
        base_url="https://router.huggingface.co/v1",
        default_model="Qwen/Qwen2.5-72B-Instruct", supports_images=False,
    ),
    "deepseek": ProviderSpec(
        name="deepseek", kind="openai_compatible", key_env="DEEPSEEK_API_KEY",
        base_url="https://api.deepseek.com/v1",
        default_model="deepseek-chat", supports_images=False,
    ),
    "together": ProviderSpec(
        name="together", kind="openai_compatible", key_env="TOGETHER_API_KEY",
        base_url="https://api.together.xyz/v1",
        default_model="meta-llama/Llama-3.3-70B-Instruct-Turbo", supports_images=False,
    ),
    "cerebras": ProviderSpec(
        name="cerebras", kind="openai_compatible", key_env="CEREBRAS_API_KEY",
        base_url="https://api.cerebras.ai/v1",
        default_model="llama-3.3-70b", supports_images=False,
    ),
    "mistral": ProviderSpec(
        name="mistral", kind="openai_compatible", key_env="MISTRAL_API_KEY",
        base_url="https://api.mistral.ai/v1",
        default_model="mistral-large-latest", supports_images=False,
    ),
}


# The model behind the interactive canvas features (assist, canvas chat,
# Vandana, the nexus action stream). Same benchmark as the video pipeline:
# 3.8-flash classified hard lecture frames 5/5 where 2.5-flash managed 3/5,
# and reaches first streamed token faster (1.75s vs 2.23s).
CHAT_MODEL = os.environ.get("NEXUS_CHAT_MODEL", "gemini-3.8-flash")


def thinking_off(model: str = ""):
    """Thinking config for latency-sensitive, short-answer actions.

    Gemini 2.5+ spends "thinking" tokens out of the SAME max_output_tokens
    budget as the reply. The canvas "Fast" actions cap that budget at 300 to
    enforce brevity, which measured as: 286 tokens of thinking, 10 tokens of
    answer, finish_reason=MAX_TOKENS — users were being handed a sentence cut
    off mid-word. Turning thinking off leaves the whole budget for the answer
    (50 chars -> 376) and returns sooner (2.3s -> 1.2s).

    The two knobs are not interchangeable across models: `thinking_level` is
    rejected outright by 2.5-flash (400 INVALID_ARGUMENT) while `thinking_budget=0`
    is accepted by both, so the older knob is the safe default and the newer
    one is used only where it was measured to work and be faster.
    """
    from google.genai import types

    if model.startswith("gemini-3"):
        return types.ThinkingConfig(thinking_level="low")
    return types.ThinkingConfig(thinking_budget=0)


def model_for(spec: ProviderSpec) -> str:
    return os.environ.get(f"NEXUS_{spec.name.upper()}_MODEL", "") or spec.default_model


def api_key_for(spec: ProviderSpec) -> str:
    key = os.environ.get(spec.key_env, "").strip()
    # Placeholder keys from .env.example must read as "not configured" rather
    # than being sent and coming back 401 after a full request timeout.
    if not key or key.startswith("your_") or key == "your_key_here":
        return ""
    return key


def configured_providers(chain: Optional[str] = None) -> list[ProviderSpec]:
    """The fallback chain, in order, skipping providers with no usable key."""
    raw = chain if chain is not None else os.environ.get("NOTES_PROVIDER_CHAIN", "gemini,groq")
    out = []
    for name in [n.strip().lower() for n in raw.split(",") if n.strip()]:
        spec = PROVIDERS.get(name)
        if spec is None:
            print(f"[llm] Unknown provider '{name}' in NOTES_PROVIDER_CHAIN — skipping.")
            continue
        if not api_key_for(spec):
            continue
        out.append(spec)
    return out


def _extract_json_object(text: str) -> dict:
    """Parse a JSON object out of a model reply.

    Providers differ in how literally they honour "return only JSON": some
    wrap it in ```json fences, some prepend a sentence. Structured-output
    modes make this rare, not impossible, and losing a whole chunk of notes
    to a stray fence is not an acceptable failure mode.
    """
    text = (text or "").strip()
    try:
        return json.loads(text)
    except Exception:
        pass
    text = re.sub(r"^```(?:json)?\s*", "", text)
    text = re.sub(r"\s*```$", "", text).strip()
    try:
        return json.loads(text)
    except Exception:
        pass
    m = re.search(r"\{[\s\S]*\}", text)
    if m:
        return json.loads(m.group(0))
    raise ValueError("no JSON object in response")


def _call_openai_compatible(spec: ProviderSpec, prompt: str, images: list[bytes],
                            model: str, max_tokens: int, temperature: float) -> str:
    content: list = [{"type": "text", "text": prompt}]
    if spec.supports_images:
        for img in images:
            b64 = base64.b64encode(img).decode()
            content.append({"type": "image_url",
                            "image_url": {"url": f"data:image/jpeg;base64,{b64}"}})

    payload = {
        "model": model,
        "temperature": temperature,
        "max_tokens": max_tokens,
        "messages": [{"role": "user", "content": content if spec.supports_images else prompt}],
        "response_format": {"type": "json_object"},
    }
    r = requests.post(f"{spec.base_url}/chat/completions",
                      headers={"Authorization": f"Bearer {api_key_for(spec)}",
                               "Content-Type": "application/json"},
                      json=payload, timeout=_TIMEOUT)
    if r.status_code != 200:
        raise RuntimeError(f"{spec.name} http {r.status_code}: {r.text[:200]}")
    return r.json()["choices"][0]["message"]["content"]


def _call_anthropic(spec: ProviderSpec, prompt: str, images: list[bytes],
                    model: str, max_tokens: int, temperature: float) -> str:
    content: list = []
    for img in images:
        content.append({"type": "image", "source": {
            "type": "base64", "media_type": "image/jpeg",
            "data": base64.b64encode(img).decode()}})
    content.append({"type": "text", "text": prompt})

    r = requests.post(f"{spec.base_url}/messages",
                      headers={"x-api-key": api_key_for(spec),
                               "anthropic-version": "2023-06-01",
                               "content-type": "application/json"},
                      json={"model": model, "max_tokens": max_tokens,
                            "temperature": temperature,
                            "messages": [{"role": "user", "content": content}]},
                      timeout=_TIMEOUT)
    if r.status_code != 200:
        raise RuntimeError(f"{spec.name} http {r.status_code}: {r.text[:200]}")
    parts = [b.get("text", "") for b in r.json().get("content", []) if b.get("type") == "text"]
    return "".join(parts)


def _call_gemini(spec: ProviderSpec, prompt: str, images: list[bytes],
                 model: str, max_tokens: int, temperature: float,
                 response_schema=None) -> str:
    from google.genai import types
    from services.gemini_client import get_gemini_client

    contents: list = [prompt]
    for img in images:
        contents.append(types.Part.from_bytes(data=img, mime_type="image/jpeg"))

    cfg = dict(temperature=temperature, max_output_tokens=max_tokens,
               response_mime_type="application/json")
    if response_schema is not None:
        cfg["response_schema"] = response_schema

    resp = get_gemini_client().models.generate_content(
        model=model, contents=contents, config=types.GenerateContentConfig(**cfg))
    return resp.text


def generate_json(prompt: str, images: Optional[list[bytes]] = None, *,
                  chain: Optional[str] = None, max_tokens: int = 16000,
                  temperature: float = 0.2, response_schema=None) -> tuple[dict, str]:
    """Run `prompt` through the configured provider chain, first success wins.

    Returns (parsed_json, provider_name). Raises only if every provider in the
    chain failed — a single provider being down must not lose the work.

    `images` are passed only to providers that accept them; a text-only
    provider still gets the prompt, which carries the OCR text and frame
    descriptions, so it degrades rather than fails.
    """
    images = images or []
    specs = configured_providers(chain)
    if not specs:
        raise RuntimeError(
            "No LLM provider is configured. Set GEMINI_API_KEY (or another key named "
            "in NOTES_PROVIDER_CHAIN) in backend/.env."
        )

    errors = []
    for spec in specs:
        model = model_for(spec)
        try:
            if spec.kind == "gemini":
                raw = _call_gemini(spec, prompt, images, model, max_tokens, temperature,
                                   response_schema=response_schema)
            elif spec.kind == "anthropic":
                raw = _call_anthropic(spec, prompt, images, model, max_tokens, temperature)
            else:
                raw = _call_openai_compatible(spec, prompt, images, model, max_tokens, temperature)

            data = _extract_json_object(raw)
            if errors:
                print(f"[llm] Recovered on {spec.name} ({model}) after {len(errors)} provider failure(s).")
            return data, spec.name
        except Exception as e:
            errors.append(f"{spec.name}({model}): {e}")
            print(f"[llm] Provider {spec.name} ({model}) failed: {str(e)[:200]}")

    raise RuntimeError("All notes providers failed — " + " | ".join(errors))
