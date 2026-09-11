"""
Regression tests for issues found in the security review pass:
SSRF via PDF-URL import, stack traces leaked in error responses, and
uploads with no size cap.
"""
import glob
import os
import socket
import tempfile

import pytest
import requests

import main


# ── helpers ─────────────────────────────────────────────────────────────

def _resolve_to(ip):
    family = socket.AF_INET6 if ":" in ip else socket.AF_INET

    def _getaddrinfo(host, port, *a, **k):
        sockaddr = (ip, port, 0, 0) if family == socket.AF_INET6 else (ip, port)
        return [(family, socket.SOCK_STREAM, 6, "", sockaddr)]
    return _getaddrinfo


class _Resp:
    def __init__(self, status, headers=None, chunks=()):
        self.status_code = status
        self.headers = headers or {}
        self._chunks = list(chunks)
        self.closed = False

    def raise_for_status(self):
        if self.status_code >= 400:
            raise requests.exceptions.HTTPError(str(self.status_code))

    def iter_content(self, chunk_size=1):
        yield from self._chunks

    def close(self):
        self.closed = True


PUBLIC_IP = "93.184.216.34"


# ── SSRF: address validation ────────────────────────────────────────────

@pytest.mark.parametrize("ip", [
    "127.0.0.1",        # loopback — this very backend
    "10.0.0.5",         # private
    "172.16.0.1",       # private
    "192.168.1.1",      # private
    "169.254.169.254",  # link-local — cloud metadata endpoint
    "0.0.0.0",          # unspecified
    "100.64.0.1",       # carrier-grade NAT
    "::1",              # IPv6 loopback
    "fe80::1",          # IPv6 link-local
    "::ffff:127.0.0.1", # IPv4-mapped loopback
])
def test_non_public_addresses_rejected(monkeypatch, ip):
    monkeypatch.setattr(socket, "getaddrinfo", _resolve_to(ip))
    with pytest.raises(main.UnsafeURL):
        main._assert_public_http_url("http://innocent-looking.example/file.pdf")


def test_public_address_allowed(monkeypatch):
    monkeypatch.setattr(socket, "getaddrinfo", _resolve_to(PUBLIC_IP))
    main._assert_public_http_url("https://ncert.example/book.pdf")  # no raise


@pytest.mark.parametrize("url", ["ftp://example.com/a.pdf", "file:///etc/passwd", "gopher://x/a.pdf", "http:///a.pdf"])
def test_non_http_schemes_rejected(url):
    with pytest.raises(main.UnsafeURL):
        main._assert_public_http_url(url)


# ── SSRF: redirects + size cap ──────────────────────────────────────────

def test_redirect_to_internal_address_is_never_requested(monkeypatch):
    def resolve(host, port, *a, **k):
        ip = PUBLIC_IP if host == "public.example" else "127.0.0.1"
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, port))]
    monkeypatch.setattr(socket, "getaddrinfo", resolve)

    requested = []

    def fake_get(url):
        requested.append(url)
        return _Resp(302, {"Location": "http://internal.example/secret.pdf"})
    monkeypatch.setattr(main, "_get_no_redirect", fake_get)

    with pytest.raises(main.UnsafeURL):
        main._fetch_pdf_safely("http://public.example/a.pdf")
    assert requested == ["http://public.example/a.pdf"]


def test_relative_redirect_followed_and_revalidated(monkeypatch):
    monkeypatch.setattr(socket, "getaddrinfo", _resolve_to(PUBLIC_IP))
    responses = {
        "http://public.example/a.pdf": _Resp(301, {"Location": "/real.pdf"}),
        "http://public.example/real.pdf": _Resp(200, {}, [b"%PDF-", b"data"]),
    }
    monkeypatch.setattr(main, "_get_no_redirect", lambda url: responses[url])
    assert main._fetch_pdf_safely("http://public.example/a.pdf") == b"%PDF-data"


def test_redirect_loop_is_bounded(monkeypatch):
    monkeypatch.setattr(socket, "getaddrinfo", _resolve_to(PUBLIC_IP))
    monkeypatch.setattr(main, "_get_no_redirect", lambda url: _Resp(302, {"Location": url}))
    with pytest.raises(main.UnsafeURL, match="Too many redirects"):
        main._fetch_pdf_safely("http://public.example/a.pdf")


def test_oversized_stream_aborted(monkeypatch):
    monkeypatch.setattr(socket, "getaddrinfo", _resolve_to(PUBLIC_IP))
    monkeypatch.setattr(main, "_get_no_redirect", lambda url: _Resp(200, {}, [b"x" * 600, b"x" * 600]))
    with pytest.raises(main.UploadTooLarge):
        main._fetch_pdf_safely("http://public.example/a.pdf", max_bytes=1000)


def test_declared_oversize_rejected_before_reading_body(monkeypatch):
    monkeypatch.setattr(socket, "getaddrinfo", _resolve_to(PUBLIC_IP))

    class _NeverRead(_Resp):
        def iter_content(self, chunk_size=1):
            raise AssertionError("body should not be read when Content-Length is already over the cap")
    monkeypatch.setattr(main, "_get_no_redirect", lambda url: _NeverRead(200, {"Content-Length": "999999"}))
    with pytest.raises(main.UploadTooLarge):
        main._fetch_pdf_safely("http://public.example/a.pdf", max_bytes=1000)


def test_response_always_closed(monkeypatch):
    monkeypatch.setattr(socket, "getaddrinfo", _resolve_to(PUBLIC_IP))
    resp = _Resp(200, {}, [b"x" * 2000])
    monkeypatch.setattr(main, "_get_no_redirect", lambda url: resp)
    with pytest.raises(main.UploadTooLarge):
        main._fetch_pdf_safely("http://public.example/a.pdf", max_bytes=1000)
    assert resp.closed


# ── endpoint-level ──────────────────────────────────────────────────────

def test_import_pdf_url_to_internal_target_returns_clean_error(client, monkeypatch):
    monkeypatch.setattr(socket, "getaddrinfo", _resolve_to("127.0.0.1"))
    resp = client.post("/api/import-pdf-url", json={"url": "http://sneaky.example/a.pdf"})
    body = resp.json()
    assert "private or internal" in body["error"]
    assert "detail" not in body


def test_import_pdf_failure_does_not_leak_traceback(client, monkeypatch):
    def boom(path):
        raise RuntimeError(r"C:\secret\internal\path.py line 42")
    monkeypatch.setattr(main, "_extract_pdf_markdown", boom)

    resp = client.post("/api/import-pdf", files={"file": ("notes.pdf", b"%PDF-1.4 junk", "application/pdf")})
    body = resp.json()
    assert body.get("error")
    assert "detail" not in body
    assert "secret" not in resp.text and "Traceback" not in resp.text


def test_import_pdf_url_failure_does_not_leak_traceback(client, monkeypatch):
    monkeypatch.setattr(main, "_fetch_pdf_safely", lambda url: b"%PDF-1.4 junk")

    def boom(path):
        raise RuntimeError(r"C:\secret\internal\path.py line 42")
    monkeypatch.setattr(main, "_extract_pdf_markdown", boom)

    resp = client.post("/api/import-pdf-url", json={"url": "https://ncert.example/book.pdf"})
    assert "detail" not in resp.json()
    assert "secret" not in resp.text and "Traceback" not in resp.text


# ── upload size caps ────────────────────────────────────────────────────

def test_copy_upload_limited_enforces_cap():
    import io
    with pytest.raises(main.UploadTooLarge):
        main._copy_upload_limited(io.BytesIO(b"x" * 500), io.BytesIO(), max_bytes=100, chunk_size=64)


def test_copy_upload_limited_passes_under_cap():
    import io
    dst = io.BytesIO()
    assert main._copy_upload_limited(io.BytesIO(b"x" * 90), dst, max_bytes=100) == 90
    assert dst.getvalue() == b"x" * 90


def test_pdf_upload_over_limit_rejected(client, monkeypatch):
    monkeypatch.setattr(main, "MAX_PDF_UPLOAD_BYTES", 100)
    resp = client.post("/api/import-pdf", files={"file": ("big.pdf", b"x" * 500, "application/pdf")})
    assert "limit" in resp.json()["error"]


def test_video_upload_over_limit_rejected_and_cleaned_up(client, monkeypatch):
    monkeypatch.setattr(main, "MAX_VIDEO_UPLOAD_BYTES", 100)
    pattern = os.path.join(tempfile.gettempdir(), "nexusnotes_upload_*")
    before = set(glob.glob(pattern))

    resp = client.post("/api/video-notes/upload", files={"file": ("big.mp4", b"x" * 500, "video/mp4")})

    assert "limit" in resp.json()["error"]
    assert set(glob.glob(pattern)) == before, "a rejected upload must not be left on disk"


def test_voice_upload_over_limit_rejected(client, monkeypatch):
    monkeypatch.setattr(main, "MAX_VOICE_UPLOAD_BYTES", 100)
    resp = client.post("/api/vandana/transcribe",
                       files={"file": ("v.webm", b"x" * 500, "audio/webm")},
                       data={"language": "auto"})
    assert "too large" in resp.json()["error"].lower()
