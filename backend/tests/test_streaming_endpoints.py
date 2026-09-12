"""
Streaming endpoints (/api/ai/assist, /api/canvas/chat, /api/nexus/stream)
with Gemini mocked out — no network, no API cost. What's under test is
our side of the contract: SSE framing the frontend parses, error events,
which actions are allowed to stream, and what actually gets sent to the
model (prompt contents, image parts, token caps).
"""
import json
import pytest


class _Chunk:
    def __init__(self, text):
        self.text = text


class _FakeAioModels:
    def __init__(self, chunks, capture, raise_exc=None):
        self._chunks = chunks
        self._capture = capture
        self._raise = raise_exc

    async def generate_content_stream(self, model, contents, config):
        self._capture["model"] = model
        self._capture["contents"] = contents
        self._capture["config"] = config
        if self._raise:
            raise self._raise

        async def gen():
            for c in self._chunks:
                yield _Chunk(c)
        return gen()


class _FakeClient:
    def __init__(self, chunks, capture, raise_exc=None):
        class _Aio:
            pass
        self.aio = _Aio()
        self.aio.models = _FakeAioModels(chunks, capture, raise_exc)


@pytest.fixture
def fake_gemini(monkeypatch):
    """Returns (capture_dict, set_chunks, set_raise). Patches the module
    attribute the endpoints import from at call time."""
    state = {"chunks": ["Hello ", "world"], "raise": None}
    capture = {}

    def _factory(*args, **kwargs):
        return _FakeClient(state["chunks"], capture, state["raise"])

    monkeypatch.setattr("services.gemini_client.get_gemini_client", _factory)

    def set_chunks(chunks):
        state["chunks"] = chunks

    def set_raise(exc):
        state["raise"] = exc

    return capture, set_chunks, set_raise


def _sse_events(resp_text):
    return [json.loads(line[6:]) for line in resp_text.splitlines() if line.startswith("data: ")]


# ── /api/ai/assist ──────────────────────────────────────────────────────

def test_ai_assist_streams_chunks(client, fake_gemini):
    resp = client.post("/api/ai/assist", json={"text": "F = ma", "action": "explain", "context": ""})
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("text/event-stream")
    events = _sse_events(resp.text)
    assert [e["chunk"] for e in events] == ["Hello ", "world"]


def test_ai_assist_empty_text_is_error_event(client, fake_gemini):
    resp = client.post("/api/ai/assist", json={"text": "   ", "action": "explain", "context": ""})
    events = _sse_events(resp.text)
    assert events and "error" in events[0]


def test_ai_assist_model_failure_becomes_error_event(client, fake_gemini):
    _, _, set_raise = fake_gemini
    set_raise(RuntimeError("upstream exploded"))
    resp = client.post("/api/ai/assist", json={"text": "x", "action": "explain", "context": ""})
    events = _sse_events(resp.text)
    assert events and "upstream exploded" in events[-1]["error"]


# ── /api/canvas/chat ────────────────────────────────────────────────────

def test_canvas_chat_includes_canvas_text_and_history(client, fake_gemini):
    capture, _, _ = fake_gemini
    resp = client.post("/api/canvas/chat", json={
        "query": "give me an example of that",
        "text_context": "Newton's Second Law: F = ma",
        "chat_history": [
            {"role": "user", "content": "what did I write?"},
            {"role": "assistant", "content": "You wrote F = ma."},
        ],
    })
    assert resp.status_code == 200
    prompt = capture["contents"]
    assert "Newton's Second Law: F = ma" in prompt
    assert "what did I write?" in prompt
    assert "You wrote F = ma." in prompt
    assert "give me an example of that" in prompt


def test_canvas_chat_empty_query_is_error_event(client, fake_gemini):
    resp = client.post("/api/canvas/chat", json={"query": ""})
    events = _sse_events(resp.text)
    assert events and events[0]["error"] == "No message provided."


def test_canvas_chat_requires_auth(client):
    client.app.dependency_overrides.clear()
    resp = client.post("/api/canvas/chat", json={"query": "hi"})
    assert resp.status_code == 401


# ── /api/nexus/stream ───────────────────────────────────────────────────

def test_nexus_stream_streams_allowed_action(client, fake_gemini):
    resp = client.post("/api/nexus/stream", json={"action": "flowchart", "text_context": "water cycle"})
    events = _sse_events(resp.text)
    assert "".join(e.get("chunk", "") for e in events) == "Hello world"


def test_nexus_stream_rejects_json_structured_actions(client, fake_gemini):
    """solve/graph/flashcards return structured JSON the frontend parses —
    they must stay on the non-streaming endpoint."""
    for action in ("solve", "graph", "flashcards", "mindmap", "generate_visual"):
        resp = client.post("/api/nexus/stream", json={"action": action, "text_context": "x"})
        events = _sse_events(resp.text)
        assert events and "error" in events[0], f"{action} should not be streamable"


def test_nexus_stream_text_only_prompt_does_not_mention_an_image(client, fake_gemini):
    capture, _, _ = fake_gemini
    client.post("/api/nexus/stream", json={"action": "explain", "text_context": "typed notes", "image_base64": ""})
    contents = capture["contents"]
    assert len(contents) == 1, "no image part should be attached for a text-only selection"
    assert "attached image" not in contents[0]
    assert "ground truth" in contents[0]


def test_nexus_stream_attaches_image_when_provided(client, fake_gemini):
    import base64
    capture, _, _ = fake_gemini
    fake_jpeg = "data:image/jpeg;base64," + base64.b64encode(b"\xff\xd8\xff fake").decode()
    client.post("/api/nexus/stream", json={"action": "explain", "text_context": "notes", "image_base64": fake_jpeg})
    contents = capture["contents"]
    assert len(contents) == 2, "prompt + image part expected"
    assert "attached image" in contents[0]


def test_nexus_stream_quick_answer_enforces_token_cap(client, fake_gemini):
    """The cap exists so "Fast" is enforced rather than merely requested.

    It must leave room for an actual answer: Gemini bills "thinking" from this
    same budget, and at the original 300 the model spent ~286 tokens thinking
    and returned ~10 of answer with finish_reason=MAX_TOKENS — a reply cut off
    mid-sentence. So the cap stays, with headroom, and thinking is switched off
    for this path instead.
    """
    capture, _, _ = fake_gemini
    client.post("/api/nexus/stream", json={"action": "fast_local_text", "text_context": "q"})
    cfg = capture["config"]
    assert cfg.max_output_tokens is not None, "Fast must still be capped"
    assert cfg.max_output_tokens >= 500, "cap must leave room for a complete answer"
    assert cfg.thinking_config is not None, "thinking must not eat the answer's budget"


def test_nexus_stream_other_actions_have_no_token_cap(client, fake_gemini):
    capture, _, _ = fake_gemini
    client.post("/api/nexus/stream", json={"action": "summarize", "text_context": "q"})
    assert capture["config"].max_output_tokens is None
