"""
Optional S3-compatible object storage for video-notes diagram images.

Why this exists: diagram images were being embedded as base64 data URIs
directly in the notes/jobs DB rows — works, but bloats every row by however
many diagrams a lecture has (each can be tens/hundreds of KB), and that
adds up fast in Postgres/SQLite once usage grows.

Configured entirely via env vars — works with real AWS S3 or any
S3-compatible service (Cloudflare R2, MinIO, Backblaze B2, DigitalOcean
Spaces) by pointing S3_ENDPOINT_URL at it:

    S3_BUCKET              required to enable this at all
    S3_ENDPOINT_URL        optional — omit for real AWS S3
    S3_REGION              optional
    S3_ACCESS_KEY_ID       optional if the environment already has AWS creds
    S3_SECRET_ACCESS_KEY   ditto
    S3_PUBLIC_URL_BASE     optional — e.g. a CDN domain in front of the
                           bucket; if unset, a direct bucket URL is built

Falls back to returning None when unconfigured (or on any upload failure),
so local dev needs zero setup — the caller in video_notes_service.py embeds
the image as a base64 data URI instead, exactly like before.

Note for whoever sets up the real bucket: the frontend's PDF export
(CanvasEditor.tsx, html2canvas with useCORS: true) fetches these images
cross-origin from the browser, so the bucket needs a CORS policy allowing
GET from your frontend's origin (or "*" if the images are meant to be
public anyway) — otherwise diagrams will render fine on-screen but silently
drop out of exported PDFs.
"""
import os
import uuid
from typing import Optional

_client = None
_bucket: Optional[str] = None
_config_checked = False


def _get_client():
    global _client, _bucket, _config_checked
    if _config_checked:
        return _client
    _config_checked = True

    bucket = os.environ.get("S3_BUCKET")
    if not bucket:
        return None  # not configured — caller falls back to base64-in-DB

    try:
        import boto3
        kwargs = {}
        endpoint = os.environ.get("S3_ENDPOINT_URL")
        if endpoint:
            kwargs["endpoint_url"] = endpoint
        region = os.environ.get("S3_REGION")
        if region:
            kwargs["region_name"] = region
        access_key = os.environ.get("S3_ACCESS_KEY_ID")
        secret_key = os.environ.get("S3_SECRET_ACCESS_KEY")
        if access_key and secret_key:
            kwargs["aws_access_key_id"] = access_key
            kwargs["aws_secret_access_key"] = secret_key

        _client = boto3.client("s3", **kwargs)
        _bucket = bucket
        return _client
    except Exception as e:
        print(f"[object_storage] S3_BUCKET is set but the client failed to initialize: {e}")
        return None


def is_configured() -> bool:
    return _get_client() is not None


def _public_url_for(key: str) -> str:
    base = os.environ.get("S3_PUBLIC_URL_BASE", "").rstrip("/")
    if base:
        return f"{base}/{key}"
    endpoint = os.environ.get("S3_ENDPOINT_URL", "").rstrip("/")
    if endpoint:
        return f"{endpoint}/{_bucket}/{key}"
    region = os.environ.get("S3_REGION", "us-east-1")
    return f"https://{_bucket}.s3.{region}.amazonaws.com/{key}"


def upload_diagram_image(job_id: str, frame_index: int, jpeg_bytes: bytes) -> Optional[str]:
    """Uploads one diagram's cropped JPEG and returns a public URL — or
    None if object storage isn't configured, or the upload failed, in
    which case the caller should fall back to a base64 data URI."""
    client = _get_client()
    if client is None:
        return None

    key = f"video-notes/{job_id}/{frame_index}-{uuid.uuid4().hex[:8]}.jpg"
    try:
        client.put_object(
            Bucket=_bucket,
            Key=key,
            Body=jpeg_bytes,
            ContentType="image/jpeg",
        )
        return _public_url_for(key)
    except Exception as e:
        print(f"[object_storage] Upload failed, falling back to base64: {e}")
        return None
