import os
from google import genai

# Cache the last validated (client, key) pair for the lifetime of the process.
# get_gemini_client() used to run a live embed_content "does this key work"
# call on EVERY invocation — and it's invoked multiple times per video chunk
# (frame analysis + structuring), so a 1-hour lecture was burning a dozen-plus
# throwaway validation round-trips before any real work even started. Reuse
# the same validated client instead; only re-validate when we don't have one
# yet, custom_keys are supplied (a one-off, not cached), or a caller explicitly
# asks for force_refresh because the cached client just failed a real call.
_cached_client = None
_cached_client_key = None


def get_gemini_client(custom_keys=None, force_refresh=False):
    """
    Returns a working google-genai Client.
    Checks custom_keys, GEMINI_API_KEY_2, GEMINI_API_KEY2, and GEMINI_API_KEY.
    Tests each key (once per process, then cached) to ensure it isn't invalid.

    Pass force_refresh=True if a call made with the previously-returned
    client just failed (e.g. quota exhausted mid-job) — this re-validates
    and, if the cached key is now bad, tries the next candidate key instead.
    """
    global _cached_client, _cached_client_key

    if not custom_keys and not force_refresh and _cached_client is not None:
        return _cached_client

    candidates = []

    # 1. Custom keys from payload
    if custom_keys:
        if isinstance(custom_keys, list):
            for k in custom_keys:
                if k and k.strip() and k not in candidates:
                    candidates.append(k)
        elif isinstance(custom_keys, str):
            if custom_keys.strip():
                candidates.append(custom_keys)

    # 2. Environment keys
    for key_name in ["GEMINI_API_KEY_2", "GEMINI_API_KEY2", "GEMINI_API_KEY"]:
        val = os.environ.get(key_name)
        if val and val.strip() and val != "your_key_here" and val != "MY_GEMINI_API_KEY" and val not in candidates:
            candidates.append(val)

    # On a refresh, try the previously-cached key last (it just failed once,
    # but a single failure might've been transient — don't discard it first).
    if force_refresh and _cached_client_key in candidates:
        candidates.remove(_cached_client_key)
        candidates.append(_cached_client_key)

    # 3. Test keys in order
    last_err = None
    for api_key in candidates:
        try:
            client = genai.Client(api_key=api_key)
            # Simple fast test call
            client.models.embed_content(model="models/gemini-embedding-001", contents="test")
            if not custom_keys:
                _cached_client = client
                _cached_client_key = api_key
            return client
        except Exception as e:
            print(f"[Gemini Client] API Key starting with {api_key[:10]}... failed: {e}")
            last_err = e

    if last_err:
        raise Exception(f"All Gemini API keys failed. Last error: {last_err}")
    else:
        raise Exception("No Gemini API keys found in the environment. Please configure backend/.env")
