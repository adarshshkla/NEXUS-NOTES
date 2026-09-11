"""
One-off diagnostic: verifies every API key in backend/.env actually works,
without ever printing the key values themselves. Safe to delete after use.
"""
import os
import sys
from dotenv import load_dotenv

load_dotenv()

results = []


def check(name, fn):
    key = os.environ.get(name)
    if not key or not key.strip():
        results.append((name, "MISSING", "not set in .env"))
        return
    try:
        detail = fn(key)
        results.append((name, "OK", detail or ""))
    except Exception as e:
        msg = str(e)
        if len(msg) > 200:
            msg = msg[:200] + "..."
        results.append((name, "FAIL", msg))


# ── Groq (Whisper transcription) ──────────────────────────────────────
def check_groq(key):
    from groq import Groq
    client = Groq(api_key=key)
    models = client.models.list()
    names = [m.id for m in models.data]
    has_whisper = any("whisper" in n.lower() for n in names)
    return f"{len(names)} models visible, whisper-large-v3-turbo available: {has_whisper}"


# ── Gemini (structuring + fallback transcription) ─────────────────────
def check_gemini(key):
    from google import genai
    client = genai.Client(api_key=key)
    resp = client.models.embed_content(model="models/gemini-embedding-001", contents="test")
    return "embed_content call succeeded"


# ── OpenAI ──────────────────────────────────────────────────────────────
def check_openai(key):
    from openai import OpenAI
    client = OpenAI(api_key=key)
    models = client.models.list()
    return f"{len(models.data)} models visible"


# ── Deepgram ──────────────────────────────────────────────────────────
def check_deepgram(key):
    import requests
    r = requests.get(
        "https://api.deepgram.com/v1/projects",
        headers={"Authorization": f"Token {key}"},
        timeout=15,
    )
    if r.status_code != 200:
        raise RuntimeError(f"HTTP {r.status_code}: {r.text[:150]}")
    n = len(r.json().get("projects", []))
    return f"{n} project(s) visible"


# ── Cartesia (TTS) ──────────────────────────────────────────────────────
def check_cartesia(key):
    import requests
    r = requests.get(
        "https://api.cartesia.ai/voices",
        headers={"X-API-Key": key, "Cartesia-Version": "2024-06-10"},
        timeout=15,
    )
    if r.status_code != 200:
        raise RuntimeError(f"HTTP {r.status_code}: {r.text[:150]}")
    voices = r.json()
    n = len(voices) if isinstance(voices, list) else "?"
    return f"{n} voices visible"


# ── Sarvam (Indian-language STT/TTS) ────────────────────────────────────
def check_sarvam(key):
    import requests
    # Lightweight text-analysis endpoint just to validate the key/auth header.
    r = requests.post(
        "https://api.sarvam.ai/text-analytics",
        headers={"API-Subscription-Key": key, "Content-Type": "application/json"},
        json={"text": "hello", "question": "", "answer": ""},
        timeout=15,
    )
    # Any response other than an auth error means the key itself is accepted.
    if r.status_code in (401, 403):
        raise RuntimeError(f"HTTP {r.status_code}: {r.text[:150]}")
    return f"HTTP {r.status_code} (auth accepted)"


check("GROQ_API_KEY", check_groq)
check("GEMINI_API_KEY", check_gemini)
check("GEMINI_API_KEY2", check_gemini)
check("OPENAI_API_KEY", check_openai)
check("DEEPGRAM_API_KEY", check_deepgram)
check("CARTESIA_API_KEY", check_cartesia)
check("SARVAM_API_KEY", check_sarvam)

print("\n=== API KEY CHECK RESULTS ===")
for name, status, detail in results:
    print(f"{status:8s} {name:20s} {detail}")
