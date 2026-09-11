"""
Video-notes endpoint tests: the arbitrary-file-read fix (process-local only
trusts paths it created itself), job ownership isolation, and the 59-minute
duration cap.
"""
import os
import tempfile
import uuid


def _make_trusted_path(content: bytes = b"fake video bytes") -> str:
    """A path shaped exactly like what upload_video_file() creates —
    directly under the system temp dir, nexusnotes_upload_ prefixed."""
    fd, path = tempfile.mkstemp(prefix="nexusnotes_upload_", suffix=".mp4",
                                 dir=tempfile.gettempdir())
    with os.fdopen(fd, "wb") as f:
        f.write(content)
    return path


def test_process_local_rejects_untrusted_path(client):
    resp = client.post("/api/video-notes/process-local", json={
        "video_path": "C:/Windows/win.ini",
        "subject": "Test", "topic": "Test", "language": "English",
    })
    assert resp.status_code == 200  # endpoint returns {"error": ...}, not a 4xx
    assert "error" in resp.json()
    assert "Invalid video path" in resp.json()["error"]


def test_process_local_rejects_nonexistent_trusted_looking_path(client):
    fake_path = os.path.join(tempfile.gettempdir(), f"nexusnotes_upload_{uuid.uuid4().hex}.mp4")
    resp = client.post("/api/video-notes/process-local", json={
        "video_path": fake_path,  # correctly shaped, but never actually created
        "subject": "Test", "topic": "Test", "language": "English",
    })
    assert resp.status_code == 200
    assert "error" in resp.json()
    assert "not found" in resp.json()["error"].lower()


def test_process_local_rejects_video_over_duration_cap(client, monkeypatch):
    monkeypatch.setattr("services.video_notes_service.get_video_duration", lambda path: 61 * 60)

    path = _make_trusted_path()
    try:
        resp = client.post("/api/video-notes/process-local", json={
            "video_path": path, "subject": "Test", "topic": "Test", "language": "English",
        })
        assert resp.status_code == 200
        body = resp.json()
        assert "error" in body
        assert "59 minutes" in body["error"]
        assert not os.path.exists(path), "rejected upload should be cleaned up, not left on disk"
    finally:
        if os.path.exists(path):
            os.unlink(path)


def test_process_local_accepts_video_under_cap(client, monkeypatch):
    monkeypatch.setattr("services.video_notes_service.get_video_duration", lambda path: 300)

    path = _make_trusted_path()
    try:
        resp = client.post("/api/video-notes/process-local", json={
            "video_path": path, "subject": "Test", "topic": "Test", "language": "English",
        })
        assert resp.status_code == 200
        body = resp.json()
        assert "job_id" in body
        assert body["status"] == "processing"
    finally:
        if os.path.exists(path):
            os.unlink(path)


def test_video_job_result_requires_ownership(client, as_user, monkeypatch):
    monkeypatch.setattr("services.video_notes_service.get_video_duration", lambda path: 10)
    path = _make_trusted_path()
    try:
        resp = client.post("/api/video-notes/process-local", json={
            "video_path": path, "subject": "Test", "topic": "Test", "language": "English",
        })
        job_id = resp.json()["job_id"]

        # Owner can at least query it (job likely still "processing" since
        # the background pipeline needs real API keys — that's fine, we're
        # testing the ownership gate, not the pipeline itself here).
        own_resp = client.get(f"/api/video-notes/result/{job_id}")
        assert own_resp.status_code == 200
        assert own_resp.json().get("error") != "Job not found"

        with as_user("test_user_2"):
            other_resp = client.get(f"/api/video-notes/result/{job_id}")
            assert other_resp.status_code == 200
            assert other_resp.json().get("error") == "Job not found"
    finally:
        if os.path.exists(path):
            os.unlink(path)


def test_upload_endpoint_requires_auth(client):
    client.app.dependency_overrides.clear()
    resp = client.post("/api/video-notes/upload", files={"file": ("t.mp4", b"bytes", "video/mp4")})
    assert resp.status_code == 401


def test_upload_then_process_round_trip(client, monkeypatch):
    monkeypatch.setattr("services.video_notes_service.get_video_duration", lambda path: 15)
    up = client.post("/api/video-notes/upload", files={"file": ("t.mp4", b"fake mp4 bytes", "video/mp4")})
    assert up.status_code == 200
    path = up.json()["path"]
    assert os.path.exists(path)
    try:
        resp = client.post("/api/video-notes/process-local", json={
            "video_path": path, "subject": "Test", "topic": "Test", "language": "English",
        })
        assert resp.status_code == 200
        assert "job_id" in resp.json()
    finally:
        if os.path.exists(path):
            os.unlink(path)
