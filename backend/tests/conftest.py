"""
Shared pytest fixtures.

Sets DATABASE_URL to an isolated temp SQLite file *before* any app module
is imported — database.py reads it at import time, so ordering here is
load-bearing. Auth is handled by overriding the require_user/require_user_qs
FastAPI dependencies directly (the clean, standard FastAPI testing pattern)
rather than hitting real Firebase — that boundary (does a real Firebase
token verify correctly) was already proven live, repeatedly, during
development; what these tests check is whether *our* endpoints use the
resulting uid correctly, which doesn't need a real token to exercise.
"""
import os
import sys
import tempfile
import pytest

# Must happen before any app import.
_TEST_DB_FD, _TEST_DB_PATH = tempfile.mkstemp(suffix=".db")
os.close(_TEST_DB_FD)
os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB_PATH}"
os.environ["ALLOWED_ORIGINS"] = "http://localhost:3000"
os.environ.setdefault("GEMINI_API_KEY", "test-key-not-real")

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from fastapi.testclient import TestClient  # noqa: E402
import main  # noqa: E402
from services.firebase_auth import require_user, require_user_qs  # noqa: E402


@pytest.fixture
def current_uid():
    """Mutable box so tests can change 'who is logged in' per-request via
    the `as_user` fixture, without re-creating the TestClient each time."""
    return {"uid": "test_user_1"}


@pytest.fixture
def client(current_uid):
    main.app.dependency_overrides[require_user] = lambda: current_uid["uid"]
    main.app.dependency_overrides[require_user_qs] = lambda: current_uid["uid"]
    with TestClient(main.app) as c:
        yield c
    main.app.dependency_overrides.clear()


@pytest.fixture
def as_user(current_uid):
    """Usage: with as_user('user_b'): client.get(...) — switches the
    mocked identity for the duration of the block."""
    class _Switch:
        def __init__(self, uid):
            self.uid = uid
            self.prev = None

        def __enter__(self):
            self.prev = current_uid["uid"]
            current_uid["uid"] = self.uid

        def __exit__(self, *exc):
            current_uid["uid"] = self.prev

    return _Switch


@pytest.fixture(autouse=True, scope="session")
def _cleanup_test_db():
    yield
    try:
        os.unlink(_TEST_DB_PATH)
    except Exception:
        pass
