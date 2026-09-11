"""
Re-verifies, as an automated regression test, the actual vulnerability
found and fixed during development: the backend used to trust a
client-supplied user_id for every note/job. These tests fail loudly if
that regresses.
"""


def test_notes_all_requires_auth(client):
    client.app.dependency_overrides.clear()
    resp = client.get("/api/notes/all")
    assert resp.status_code == 401


def test_note_save_requires_auth(client):
    client.app.dependency_overrides.clear()
    resp = client.post("/api/notes/save", json={
        "id": "n1", "user_id": "whoever", "stream": "Science", "subject": "Physics",
        "topic": "Test", "tags": [], "canvas_json": {},
    })
    assert resp.status_code == 401


def test_save_note_ignores_spoofed_user_id(client):
    """The request body's user_id must never be trusted — only the
    verified identity from the auth dependency matters."""
    resp = client.post("/api/notes/save", json={
        "id": "spoof-test-note",
        "user_id": "someone-else-entirely",  # attacker-controlled, must be ignored
        "stream": "Science", "subject": "Physics", "topic": "Spoof Test",
        "tags": [], "canvas_json": {},
    })
    assert resp.status_code == 200

    from database import SessionLocal, Note
    db = SessionLocal()
    try:
        note = db.query(Note).filter(Note.id == "spoof-test-note").first()
        assert note is not None
        assert note.user_id == "test_user_1"  # the real mocked identity
        assert note.user_id != "someone-else-entirely"
    finally:
        db.close()


def test_user_cannot_read_another_users_note(client, as_user):
    client.post("/api/notes/save", json={
        "id": "owner-a-note", "user_id": "ignored", "stream": "Science",
        "subject": "Physics", "topic": "User A's note", "tags": [], "canvas_json": {},
    })

    with as_user("test_user_2"):
        resp = client.get("/api/notes/owner-a-note")
        assert resp.status_code == 200
        assert "error" in resp.json()  # "Note not found" — not leaked, not a 403 that confirms existence


def test_user_cannot_list_another_users_notes(client, as_user):
    client.post("/api/notes/save", json={
        "id": "owner-a-note-2", "user_id": "ignored", "stream": "Science",
        "subject": "Physics", "topic": "User A's second note", "tags": [], "canvas_json": {},
    })

    with as_user("test_user_2"):
        resp = client.get("/api/notes/all")
        assert resp.status_code == 200
        ids = [n["id"] for n in resp.json()]
        assert "owner-a-note-2" not in ids


def test_owner_can_read_their_own_note(client):
    client.post("/api/notes/save", json={
        "id": "owner-reads-own", "user_id": "ignored", "stream": "Math",
        "subject": "Calculus", "topic": "Mine", "tags": [], "canvas_json": {"lines": []},
    })
    resp = client.get("/api/notes/owner-reads-own")
    assert resp.status_code == 200
    assert resp.json().get("topic") == "Mine"


def test_review_log_scoped_per_user(client, as_user):
    resp = client.post("/api/review/log", json={
        "topic": "isolation-test-topic", "quality": 5, "repetitions": 1,
        "easiness": 2.5, "interval": 1.0,
    })
    assert resp.status_code == 200

    from database import SessionLocal, ReviewLog
    db = SessionLocal()
    try:
        log = db.query(ReviewLog).filter(ReviewLog.topic == "isolation-test-topic").first()
        assert log is not None
        assert log.user_id == "test_user_1"
    finally:
        db.close()
