"""
Firebase ID-token verification for the backend.

Every route that touches user data or costs money (AI calls, storage) now
requires a valid, verified Firebase ID token — the client can no longer just
claim a user_id and have the backend trust it.
"""
import os
from typing import Optional

import firebase_admin
from firebase_admin import credentials, auth as fb_auth
from fastapi import Header, HTTPException, Query

_SERVICE_ACCOUNT_PATH = os.environ.get(
    "FIREBASE_SERVICE_ACCOUNT_PATH",
    os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "firebase-service-account.json"),
)

_app = None


def _get_firebase_app():
    global _app
    if _app is None:
        if not os.path.exists(_SERVICE_ACCOUNT_PATH):
            raise RuntimeError(
                f"Firebase service account not found at '{_SERVICE_ACCOUNT_PATH}'. Download it from "
                "Firebase Console -> Project Settings -> Service Accounts -> Generate new private key, "
                "place it there, or point FIREBASE_SERVICE_ACCOUNT_PATH at wherever you put it."
            )
        cred = credentials.Certificate(_SERVICE_ACCOUNT_PATH)
        _app = firebase_admin.initialize_app(cred)
    return _app


def _verify(token: str) -> str:
    """Verifies a Firebase ID token and returns the caller's real uid.
    Raises HTTPException(401) on anything wrong with it — expired, malformed,
    revoked, wrong project, etc. Never trust an unverified token."""
    _get_firebase_app()
    try:
        decoded = fb_auth.verify_id_token(token)
        return decoded["uid"]
    except Exception as e:
        raise HTTPException(status_code=401, detail=f"Invalid or expired auth token: {e}")


def require_user(authorization: Optional[str] = Header(None)) -> str:
    """Standard dependency for normal fetch()-based endpoints:
    `Authorization: Bearer <Firebase ID token>` header."""
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Missing Authorization: Bearer <token> header.")
    return _verify(authorization[7:].strip())


def require_user_qs(token: Optional[str] = Query(None)) -> str:
    """Same verification, but reads the token from a `?token=` query param.
    Only for the video-notes SSE progress stream — the browser's native
    EventSource can't set custom headers at all, so this is the only way to
    authenticate that specific connection."""
    if not token:
        raise HTTPException(status_code=401, detail="Missing ?token=<Firebase ID token> query param.")
    return _verify(token)
