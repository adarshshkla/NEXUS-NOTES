"""
Direct unit tests of JobStore (services/job_store.py) — the dict-like,
DB-backed replacement for the old in-memory jobs dict. Covers exactly the
call patterns video_notes_service.py and main.py actually use.
"""
import uuid


def _fresh_job_id():
    return f"test-job-{uuid.uuid4().hex[:8]}"


def test_setitem_then_get(client):
    from services.job_store import jobs
    job_id = _fresh_job_id()
    jobs[job_id] = {
        "user_id": "u1", "status": "processing", "step": "uploading",
        "progress": 5, "detail": "starting", "result": None,
        "transcript": None, "error": None,
    }
    data = jobs.get(job_id)
    assert data is not None
    assert data["status"] == "processing"
    assert data["user_id"] == "u1"


def test_contains(client):
    from services.job_store import jobs
    job_id = _fresh_job_id()
    assert job_id not in jobs
    jobs[job_id] = {"status": "processing"}
    assert job_id in jobs


def test_get_missing_returns_default(client):
    from services.job_store import jobs
    assert jobs.get("definitely-does-not-exist", "fallback") == "fallback"
    assert jobs.get("definitely-does-not-exist") is None


def test_proxy_update_writes_through(client):
    """Mirrors _update_job()'s exact call pattern: jobs[id].update(...)."""
    from services.job_store import jobs
    job_id = _fresh_job_id()
    jobs[job_id] = {"status": "processing", "step": "start", "progress": 0}

    jobs[job_id].update(step="analyzing", progress=50, detail="halfway")

    data = jobs.get(job_id)
    assert data["step"] == "analyzing"
    assert data["progress"] == 50
    assert data["detail"] == "halfway"


def test_proxy_setitem_writes_through(client):
    """Mirrors process_video()'s exact call pattern: jobs[id]["status"] = ..."""
    from services.job_store import jobs
    job_id = _fresh_job_id()
    jobs[job_id] = {"status": "processing"}

    jobs[job_id]["status"] = "completed"
    jobs[job_id]["result"] = {"markdownContent": "# hi", "diagramImages": {}}

    data = jobs.get(job_id)
    assert data["status"] == "completed"
    assert data["result"]["markdownContent"] == "# hi"


def test_result_json_round_trips_through_db(client):
    """The result field gets JSON-serialized to a DB column and back —
    confirm nested structures survive intact."""
    from services.job_store import jobs
    job_id = _fresh_job_id()
    payload = {"markdownContent": "# Title\n\ntext", "diagramImages": {"0": "http://x/y.jpg"},
               "lines": [], "stickies": [], "images": []}
    jobs[job_id] = {"status": "completed", "result": payload}

    data = jobs.get(job_id)
    assert data["result"] == payload


def test_getitem_raises_keyerror_for_missing_job(client):
    from services.job_store import jobs
    try:
        _ = jobs["definitely-not-a-real-job-id"]
        assert False, "expected KeyError"
    except KeyError:
        pass
