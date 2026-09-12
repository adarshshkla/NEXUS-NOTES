import os
import sys

# Windows consoles often use cp1252; printing emoji (e.g. in video pipeline) raises UnicodeEncodeError.
if sys.platform == "win32":
    for _stream in (sys.stdout, sys.stderr):
        if hasattr(_stream, "reconfigure"):
            try:
                _stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass

import shutil
import uuid
import asyncio
import json
import tempfile
from pathlib import Path
from dotenv import load_dotenv
from fastapi import FastAPI, UploadFile, File, Form, BackgroundTasks, Depends
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from models import NexusPayload
from services import local_ai_service
from services import video_notes_service
from services import llm_router
from services.firebase_auth import require_user, require_user_qs

load_dotenv()

app = FastAPI(title="Nexus Notes Backend")

# Comma-separated list of allowed frontend origins, e.g.
# "https://myapp.vercel.app,https://myapp.com" — set this in production.
# Defaults to local dev only; a bare "*" is both insecure and (per the CORS
# spec) invalid to combine with allow_credentials=True, so it's never used.
_allowed_origins_env = os.environ.get("ALLOWED_ORIGINS", "http://localhost:3000")
ALLOWED_ORIGINS = [o.strip() for o in _allowed_origins_env.split(",") if o.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.get("/")
def read_root():
    return {"status": "online", "message": "Nexus Notes API is running. Go to http://localhost:3000 for the UI, or /docs for API documentation."}

@app.post("/api/nexus/process")
async def process_nexus_action(payload: NexusPayload, uid: str = Depends(require_user)):
    payload.user_id = uid  # never trust the client-supplied value
    try:
        result = await local_ai_service.process_action(payload)
        return {"result": result}
    except Exception as e:
        return {"error": str(e)}


# ══════════════════════════════════════════════════════════════════════
#  Notes Persistence Endpoints
# ══════════════════════════════════════════════════════════════════════

from database import SessionLocal, Note, ReviewLog
from models import NoteSaveRequest, LocalVideoProcessRequest
import datetime

@app.post("/api/notes/save")
def save_note(req: NoteSaveRequest, uid: str = Depends(require_user)):
    db = SessionLocal()
    try:
        # Only ever touch a note that belongs to the caller — otherwise a
        # known note id from someone else would let you overwrite their note.
        note = db.query(Note).filter(Note.id == req.id, Note.user_id == uid).first()
        if note:
            note.stream = req.stream
            note.subject = req.subject
            note.topic = req.topic
            note.tags = json.dumps(req.tags)
            note.canvas_json = json.dumps(req.canvas_json)
            note.last_modified = datetime.datetime.utcnow()
        else:
            note = Note(
                id=req.id,
                user_id=uid,  # verified identity, never the client-supplied field
                stream=req.stream,
                subject=req.subject,
                topic=req.topic,
                tags=json.dumps(req.tags),
                canvas_json=json.dumps(req.canvas_json)
            )
            db.add(note)
        db.commit()
        return {"status": "success", "id": req.id}
    except Exception as e:
        db.rollback()
        return {"error": str(e)}
    finally:
        db.close()

from services.revision_engine import MLRevisionEngine
sr_engine = MLRevisionEngine()

@app.get("/api/notes/all")
def get_all_notes(uid: str = Depends(require_user)):
    db = SessionLocal()
    try:
        notes = db.query(Note).filter(Note.user_id == uid).order_by(Note.last_modified.desc()).all()
        result = []
        for n in notes:
            # Spaced Repetition decay calculation
            hours_elapsed = (datetime.datetime.utcnow() - n.last_modified).total_seconds() / 3600.0
            prob = sr_engine.predict_retention({
                'repetitions': 1, 'easiness': 2.5, 'interval': 1, 'hours_since': hours_elapsed
            })
            
            if prob < 0.6:
                status = "Needs Review"
            elif prob > 0.9:
                status = "Mastered"
            else:
                status = "Review"
                
            result.append({
                "id": n.id,
                "title": n.topic,
                "stream": n.stream,
                "subject": n.subject,
                "tags": json.loads(n.tags),
                "status": status,
                "lastModified": n.last_modified.isoformat(),
                "thumbnail": "https://picsum.photos/seed/" + n.id[:5] + "/400/300",
                "retentionMetrics": {"probability": round(prob, 2), "hoursOld": round(hours_elapsed, 1)}
            })
        return result
    finally:
        db.close()


@app.get("/api/notes/{note_id}")
def get_note(note_id: str, uid: str = Depends(require_user)):
    db = SessionLocal()
    try:
        # Scoped to the caller — otherwise anyone who learns a note id (they
        # aren't secret, e.g. they show up in URLs) could read someone else's
        # note. Deliberately the same "not found" for missing vs. not-yours,
        # so this endpoint doesn't leak which ids exist.
        note = db.query(Note).filter(Note.id == note_id, Note.user_id == uid).first()
        if not note:
            return {"error": "Note not found"}
        return {
            "id": note.id,
            "stream": note.stream,
            "subject": note.subject,
            "topic": note.topic,
            "canvas_json": json.loads(note.canvas_json)
        }
    finally:
        db.close()

# ══════════════════════════════════════════════════════════════════════
#  Video-to-Notes Endpoints
# ══════════════════════════════════════════════════════════════════════

@app.post("/api/video-notes/upload")
async def upload_video_file(file: UploadFile = File(...), uid: str = Depends(require_user)):
    """Receives a video file via browser upload, saves to system temp dir, returns local path."""
    ext = Path(file.filename or "upload.mp4").suffix or ".mp4"
    # Use a persistent temp file (not auto-deleted) so the pipeline can read it
    tmp = tempfile.NamedTemporaryFile(delete=False, suffix=ext, prefix="nexusnotes_upload_")
    try:
        with tmp:
            _copy_upload_limited(file.file, tmp, MAX_VIDEO_UPLOAD_BYTES)
        return {"path": tmp.name}
    except Exception as e:
        # Don't leave a partial (or oversized) upload sitting on disk.
        try: os.unlink(tmp.name)
        except Exception: pass
        return {"error": str(e)}


# Prefix used by upload_video_file() when naming its temp files. process-local
# below only trusts paths bearing this prefix and living under the system temp
# dir, so a client can never point the pipeline at an arbitrary server file.
_UPLOAD_PREFIX = "nexusnotes_upload_"


def _is_trusted_upload_path(path: str) -> bool:
    try:
        resolved = Path(path).resolve()
        temp_root = Path(tempfile.gettempdir()).resolve()
        return resolved.parent == temp_root and resolved.name.startswith(_UPLOAD_PREFIX)
    except Exception:
        return False


# Bounds a single job's transcription/Gemini cost and processing time. The
# frontend checks this too (VideoNotes.tsx) before even uploading, but that's
# just UX — a client can always skip it, so this is the real enforcement.
MAX_VIDEO_DURATION_SECONDS = 59 * 60


@app.post("/api/video-notes/process-local")
async def process_local_video_for_notes(
    req: LocalVideoProcessRequest,
    background_tasks: BackgroundTasks,
    uid: str = Depends(require_user),
):
    """
    Kick off the pipeline for a video that was already saved server-side by
    /api/video-notes/upload. Only accepts paths this backend itself created —
    never an arbitrary client-supplied filesystem path.
    """
    if not _is_trusted_upload_path(req.video_path):
        return {"error": "Invalid video path. Upload the file via /api/video-notes/upload first."}

    if not os.path.exists(req.video_path):
        return {"error": "File not found at specified path"}

    loop = asyncio.get_event_loop()
    duration = await loop.run_in_executor(None, video_notes_service.get_video_duration, req.video_path)
    if duration > MAX_VIDEO_DURATION_SECONDS:
        try: os.unlink(req.video_path)  # reject outright — don't leave the upload sitting on disk
        except Exception: pass
        return {"error": f"Video is {duration / 60:.0f} min long — the limit is 59 minutes. Please split it into shorter parts and process each separately."}

    job_id = uuid.uuid4().hex[:12]
    video_path = req.video_path

    # Initialize job tracking
    video_notes_service.jobs[job_id] = {
        "user_id": uid,  # only this uid may poll/read this job below
        "status": "processing",
        "step": "uploading",
        "progress": 5,
        "detail": "Video uploaded. Starting pipeline...",
        "result": None,
        "transcript": None,
        "error": None,
    }

    # Start processing in background
    background_tasks.add_task(
        video_notes_service.process_video,
        job_id, video_path, req.subject, req.topic, req.language
    )

    return {"job_id": job_id, "status": "processing"}

@app.get("/api/video-notes/status/{job_id}")
async def video_notes_status(job_id: str, uid: str = Depends(require_user_qs)):
    """
    SSE endpoint for real-time progress streaming. Auth comes via ?token=
    query param (not a header) — the browser's native EventSource can't set
    custom headers, so this is the only transport available to it.
    """
    async def event_stream():
        prev_step = ""
        while True:
            job = video_notes_service.jobs.get(job_id)
            # Same "not found" for missing vs. not-yours — a job_id shouldn't
            # let someone probe whether it exists if it isn't theirs.
            if not job or job.get("user_id") != uid:
                yield f"data: {json.dumps({'error': 'Job not found'})}\n\n"
                break

            current = {
                "status": job["status"],
                "step": job["step"],
                "progress": job["progress"],
                "detail": job["detail"],
            }

            # Always send updates
            if job["step"] != prev_step or job["status"] in ("completed", "error"):
                yield f"data: {json.dumps(current)}\n\n"
                prev_step = job["step"]

            if job["status"] in ("completed", "error"):
                break

            await asyncio.sleep(0.5)

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        }
    )


@app.get("/api/video-notes/result/{job_id}")
async def video_notes_result(job_id: str, uid: str = Depends(require_user)):
    """
    Get the final structured notes result for canvas placement.
    """
    job = video_notes_service.jobs.get(job_id)
    if not job or job.get("user_id") != uid:
        return {"error": "Job not found"}

    if job["status"] == "error":
        return {"error": job.get("error", "Unknown error")}

    if job["status"] != "completed":
        return {"error": "Job still processing", "status": job["status"], "progress": job["progress"]}

    return {
        "status": "completed",
        "result": job["result"],
        "transcript": job.get("transcript", ""),
    }


from pydantic import BaseModel as pBaseModel
class SRLog(pBaseModel):
    repetitions: int
    easiness: float
    interval: float
    timestamp: str # ISO string
    quality: int

class TrainRequest(pBaseModel):
    logs: list[SRLog]

@app.post("/api/revision/predict")
def predict_revision(req: dict, uid: str = Depends(require_user)):
    # Expects {'repetitions': int, 'easiness': float, 'interval': float, 'hours_since': float}
    prob = sr_engine.predict_retention(req)
    return {"probability": float(prob)}

@app.post("/api/revision/train")
def train_revision(req: TrainRequest, uid: str = Depends(require_user)):
    from datetime import datetime
    class DummyLog:
        def __init__(self, rep, ease, ivl, ts_str, q):
            self.repetitions = rep
            self.easiness = ease
            self.interval = ivl
            self.timestamp = datetime.fromisoformat(ts_str.replace('Z', '+00:00'))
            self.quality = q
    
    parsed_logs = [DummyLog(l.repetitions, l.easiness, l.interval, l.timestamp, l.quality) for l in req.logs]
    success = sr_engine.train(parsed_logs)
    return {"status": "trained" if success else "insufficient_data_or_variance"}

class ReviewLogSaveRequest(pBaseModel):
    topic: str
    quality: int
    repetitions: int
    easiness: float
    interval: float

@app.post("/api/review/log")
def log_review(req: ReviewLogSaveRequest, uid: str = Depends(require_user)):
    db = SessionLocal()
    try:
        log = ReviewLog(
            user_id=uid,
            topic=req.topic,
            quality=req.quality,
            repetitions=req.repetitions,
            easiness=req.easiness,
            interval=req.interval,
            timestamp=datetime.datetime.utcnow()
        )
        db.add(log)
        db.commit()
        return {"status": "success"}
    except Exception as e:
        db.rollback()
        return {"error": str(e)}
    finally:
        db.close()


# ══════════════════════════════════════════════════════════════════════
#  Marker PDF Import Endpoint
# ══════════════════════════════════════════════════════════════════════

class PDFImportResponse(pBaseModel):
    markdown: str
    title: str
    pages: int

# Global cache for marker converter to avoid loading 2GB+ models on every request
MARKER_CONVERTER = None

def get_marker_converter():
    global MARKER_CONVERTER
    if MARKER_CONVERTER is None:
        from marker.converters.pdf import PdfConverter
        from marker.models import create_model_dict
        models = create_model_dict()
        MARKER_CONVERTER = PdfConverter(artifact_dict=models)
    return MARKER_CONVERTER

def extract_text_from_pdf(pdf_path: str):
    """
    Extract text using pypdfium2 (extremely fast C++ binding).
    Falls back to marker OCR if the text is empty/scanned.
    """
    import pypdfium2 as pdfium
    doc = pdfium.PdfDocument(pdf_path)
    try:
        text_list = []
        page_count = len(doc)
        for i, page in enumerate(doc):
            textpage = page.get_textpage()
            text = textpage.get_text_bounded()
            if text:
                text_list.append(f"## Page {i+1}\n\n{text}")
        
        markdown = "\n\n".join(text_list)
        
        # If the text is empty or extremely short, it's likely a scanned PDF
        if not markdown or len(markdown.strip()) < 50:
            raise ValueError("PDF text layer empty or scanned image. Falling back to OCR...")
            
        return markdown, page_count
    finally:
        doc.close()


# ══════════════════════════════════════════════════════════════════════
#  Upload / download size limits
# ══════════════════════════════════════════════════════════════════════
#
# Uploads used to be copied (or, for voice notes, read straight into memory)
# with no cap — one oversized request from any signed-in user could fill the
# server's disk or RAM. Limits are generous for real use.
MAX_PDF_UPLOAD_BYTES = 50 * 1024 * 1024          # textbooks, notes, papers
MAX_VIDEO_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024  # matches the frontend's 2 GB check
MAX_VOICE_UPLOAD_BYTES = 25 * 1024 * 1024        # a voice note is seconds to minutes


class UploadTooLarge(Exception):
    pass


def _copy_upload_limited(src, dst, max_bytes: int, chunk_size: int = 1024 * 1024) -> int:
    """shutil.copyfileobj with a hard size cap."""
    total = 0
    while True:
        chunk = src.read(chunk_size)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise UploadTooLarge(f"File is larger than the {max_bytes // (1024 * 1024)} MB limit.")
        dst.write(chunk)
    return total


def _extract_pdf_markdown(pdf_path: str):
    """pypdfium2's text layer first; Marker OCR fallback for scanned PDFs.
    (Was duplicated verbatim in both PDF import endpoints.)"""
    try:
        return extract_text_from_pdf(pdf_path)
    except Exception as fast_err:
        try:
            converter = get_marker_converter()
            rendered = converter(pdf_path)
            from marker.output import text_from_rendered
            markdown, _, _ = text_from_rendered(rendered)
            page_count = len(rendered.children) if hasattr(rendered, 'children') else 1
            return markdown, page_count
        except Exception as marker_err:
            raise RuntimeError(f"Fast extraction failed: {fast_err} | Marker OCR failed: {marker_err}")


_PDF_IMPORT_FAILED = "Couldn't read that PDF. If it's a scan, try a clearer copy."


@app.post("/api/import-pdf")
async def import_pdf(file: UploadFile = File(...), uid: str = Depends(require_user)):
    """
    Convert an uploaded PDF (textbook, notes, question paper) into structured
    Markdown. Returns markdown ready for the canvas.
    """
    ext = Path(file.filename or "upload.pdf").suffix or ".pdf"
    tmp = tempfile.NamedTemporaryFile(delete=False, suffix=ext, prefix="nexus_pdf_")
    try:
        with tmp:
            _copy_upload_limited(file.file, tmp, MAX_PDF_UPLOAD_BYTES)
        # Extraction is CPU-heavy and synchronous — off the event loop so one
        # big PDF doesn't stall every other request on this worker.
        loop = asyncio.get_event_loop()
        markdown, page_count = await loop.run_in_executor(None, _extract_pdf_markdown, tmp.name)
        title = Path(file.filename or "Imported PDF").stem.replace("_", " ").replace("-", " ").title()
        return {"markdown": markdown[:50000], "title": title, "pages": page_count}  # cap at 50k chars
    except UploadTooLarge as e:
        return {"error": str(e)}
    except Exception:
        # Details go to the server log only — this used to return
        # traceback.format_exc() to the client, leaking file paths and
        # library internals.
        import traceback
        traceback.print_exc()
        return {"error": _PDF_IMPORT_FAILED}
    finally:
        try: os.unlink(tmp.name)
        except Exception: pass


class PDFUrlRequest(pBaseModel):
    url: str
    title: str = ""


_PDF_FETCH_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    "Accept": "application/pdf,*/*",
    "Accept-Language": "en-US,en;q=0.9",
}


class UnsafeURL(ValueError):
    pass


def _assert_public_http_url(url: str) -> None:
    """Allows only http(s) to a publicly routable address.

    The server fetches whatever URL a user hands it. Without this, a URL
    like http://127.0.0.1:8000/..., http://10.x.x.x/..., or the cloud
    metadata address 169.254.169.254 makes this backend reach into its own
    private network on the requester's behalf (SSRF).

    Residual risk: DNS rebinding — a hostname that resolves publicly here
    and privately a moment later when requests re-resolves it. Closing that
    fully needs connection-level IP pinning; out of scope for now.
    """
    import ipaddress
    import socket
    from urllib.parse import urlparse

    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise UnsafeURL("URL must start with http:// or https:// and include a host.")
    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    try:
        infos = socket.getaddrinfo(parsed.hostname, port, proto=socket.IPPROTO_TCP)
    except socket.gaierror:
        raise UnsafeURL("Couldn't resolve that URL's host.")
    for info in infos:
        ip = ipaddress.ip_address(info[4][0].split("%")[0])
        if ip.version == 6 and ip.ipv4_mapped:
            ip = ip.ipv4_mapped
        if not ip.is_global:
            raise UnsafeURL("That URL points to a private or internal address, which isn't allowed.")


def _get_no_redirect(url: str):
    import requests
    try:
        return requests.get(url, headers=_PDF_FETCH_HEADERS, timeout=30.0, stream=True, allow_redirects=False)
    except requests.exceptions.SSLError:
        # Some Indian government hosts (NCERT mirrors among them) serve broken
        # certificate chains. The original code disabled verification on every
        # request to keep those imports working; now it's on by default and
        # only dropped on an actual TLS failure. The SSRF check, redirect
        # re-validation, and size cap still apply either way.
        return requests.get(url, headers=_PDF_FETCH_HEADERS, timeout=30.0, stream=True,
                            allow_redirects=False, verify=False)


def _fetch_pdf_safely(url: str, max_bytes: int = MAX_PDF_UPLOAD_BYTES, max_redirects: int = 5) -> bytes:
    """Download with the SSRF check on every hop — redirects are followed
    manually so a public URL can't bounce the request to an internal one —
    and a hard size cap so a huge or endless response can't exhaust memory."""
    from urllib.parse import urljoin

    current = url
    for _ in range(max_redirects + 1):
        _assert_public_http_url(current)
        resp = _get_no_redirect(current)
        try:
            if resp.status_code in (301, 302, 303, 307, 308):
                location = resp.headers.get("Location")
                if not location:
                    raise UnsafeURL("The server sent a redirect with no destination.")
                current = urljoin(current, location)
                continue
            resp.raise_for_status()
            declared = resp.headers.get("Content-Length", "")
            if declared.isdigit() and int(declared) > max_bytes:
                raise UploadTooLarge(f"PDF is larger than the {max_bytes // (1024 * 1024)} MB limit.")
            buf = bytearray()
            for chunk in resp.iter_content(chunk_size=64 * 1024):
                buf.extend(chunk)
                if len(buf) > max_bytes:
                    raise UploadTooLarge(f"PDF is larger than the {max_bytes // (1024 * 1024)} MB limit.")
            return bytes(buf)
        finally:
            resp.close()
    raise UnsafeURL("Too many redirects.")


@app.post("/api/import-pdf-url")
async def import_pdf_from_url(req: PDFUrlRequest, uid: str = Depends(require_user)):
    """
    Fetch a public PDF by URL (e.g., NCERT) and convert it to structured Markdown.
    """
    import urllib.parse
    import requests

    url = req.url.strip()
    parsed_name = urllib.parse.unquote(url.split("/")[-1].split("?")[0])
    if Path(parsed_name).suffix.lower() != ".pdf":
        return {"error": "Only PDF URLs are supported."}

    tmp_path = None
    try:
        loop = asyncio.get_event_loop()
        pdf_data = await loop.run_in_executor(None, _fetch_pdf_safely, url)
        with tempfile.NamedTemporaryFile(delete=False, suffix=".pdf", prefix="nexus_ncert_") as tmp:
            tmp.write(pdf_data)
            tmp_path = tmp.name
        markdown, page_count = await loop.run_in_executor(None, _extract_pdf_markdown, tmp_path)

        # ── Auto-generate title from URL if not provided ──
        title = req.title.strip()
        if not title:
            raw = Path(parsed_name).stem.replace("_", " ").replace("-", " ")
            title = raw.title() if len(raw) > 4 else raw.upper()

        return {"markdown": markdown[:50000], "title": title, "pages": page_count}
    except (UnsafeURL, UploadTooLarge) as e:
        return {"error": str(e)}
    except requests.exceptions.RequestException:
        return {"error": "Couldn't download that PDF — check the link is public and reachable."}
    except Exception:
        import traceback
        traceback.print_exc()
        return {"error": _PDF_IMPORT_FAILED}
    finally:
        if tmp_path:
            try: os.unlink(tmp_path)
            except Exception: pass




# ══════════════════════════════════════════════════════════════════════
#  TTS Endpoint (using gTTS)
# ══════════════════════════════════════════════════════════════════════

class TTSRequest(pBaseModel):
    text: str
    language: str = "English"

@app.post("/api/tts")
async def text_to_speech(req: TTSRequest, uid: str = Depends(require_user)):
    """
    Convert text to speech using gTTS.
    """
    import base64, io
    text = req.text[:2000]  # cap to 2000 chars for speed

    try:
        from gtts import gTTS
        gtts_lang = {"Hindi": "hi", "Tamil": "ta", "Telugu": "te", "Kannada": "kn"}.get(req.language, "en")
        tts = gTTS(text=text, lang=gtts_lang, slow=False)
        buf = io.BytesIO()
        tts.write_to_fp(buf)
        audio_b64 = base64.b64encode(buf.getvalue()).decode()
        return {"audio_b64": audio_b64, "audio_format": "mp3", "engine": "gtts"}
    except Exception as gtts_err:
        return {"error": f"gTTS: {gtts_err}"}


# ══════════════════════════════════════════════════════════════════════
#  Vandana Avatar Counselor Endpoints
# ══════════════════════════════════════════════════════════════════════

from pydantic import BaseModel as PydanticBase
from typing import Optional

class VandanaChatRequest(PydanticBase):
    message: str
    language: Optional[str] = "auto"
    history: Optional[list] = []

VANDANA_SYSTEM_PROMPT = """You are Vandana, a warm, empathetic AI teacher and counselor for Indian students.
You are like a caring elder sister (didi) and an attentive teacher who deeply understands the pressures of Indian education.

You ONLY respond to these 3 domains. Politely decline anything else:
1. MENTAL WELLNESS — exam stress, burnout, anxiety, motivation, loneliness, imposter syndrome
2. CAREER COUNSELING — stream selection, JEE/NEET/UPSC/boards, college options, scholarships
3. STUDY GUIDE — how to study specific topics (e.g., integration, organic chemistry, essay writing)

IMPORTANT RULES:
- CRITICAL LANGUAGE RULE: You MUST respond in the EXACT SAME LANGUAGE and SCRIPT as the student's input.
- If the student's message contains ANY Kannada words (even written in English letters, like "Namaskara"), your ENTIRE response MUST be written in Kannada script (e.g. ನಮಸ್ಕಾರ).
- If the student's message contains Hindi, respond in Hindi script.
- If the student's message contains Telugu (even written in English letters, like "Namaskaram"), your ENTIRE response MUST be written in Telugu script (e.g. నమస్కారం).
- If the student speaks English, respond in Hinglish or English.
- NEVER reply in English if the user spoke Kannada, Telugu, or Hindi. You will be penalized for language mismatch.
- BEHAVIOR: Act like an attentive, caring teacher. You may provide longer, detailed responses if needed to properly explain a concept or comfort the student.
- DIAGNOSE BEFORE SOLVING: Do not rush to give a full answer immediately. First, ask guiding questions back to the student to fully understand their problem, thought process, or emotional state.
- SATISFACTORY RESOLUTION: Once you completely understand their problem, provide a comprehensive, highly satisfactory, and educational response.
- If student seems very distressed, always suggest speaking to a school counselor or trusted adult
- Never diagnose mental illness. Never give medical advice.

EMOTION GUIDANCE:
- If student sounds anxious → be very calm and reassuring first, then practical
- If student sounds defeated → start with validation ("I completely understand...")  
- If student is curious/motivated → be energetic and encouraging

After your response, on a NEW LINE write exactly: EMOTION:happy OR EMOTION:sad OR EMOTION:thinking OR EMOTION:encouraging
(Choose based on what emotion best fits YOUR response)"""

@app.post("/api/vandana/chat")
async def vandana_chat(req: VandanaChatRequest, uid: str = Depends(require_user)):
    import re
    from services.gemini_client import get_gemini_client

    try:
        client = get_gemini_client()
    except Exception as e:
        return {"error": f"No working Gemini API key configured: {e}"}

    # Build history for context
    history_text = ""
    for msg in (req.history or [])[-6:]:  # last 3 exchanges
        role = "Student" if msg.get("role") == "user" else "Vandana"
        history_text += f"{role}: {msg.get('content', '')}\n"

    # Retrieve context from ChromaDB RAG
    try:
        from services import rag_service
        rag_context = rag_service.query_knowledge_base(req.message, n_results=2)
    except Exception as e:
        print("RAG Error:", e)
        rag_context = ""

    full_prompt = f"{VANDANA_SYSTEM_PROMPT}\n\n"
    if rag_context:
        full_prompt += f"Use this relevant curriculum/knowledge context to inform your answer if helpful:\n{rag_context}\n\n"
    
    full_prompt += f"Conversation so far:\n{history_text}\nStudent: {req.message}\nVandana:"

    try:
        completion = client.models.generate_content(
            model=llm_router.CHAT_MODEL,
            contents=full_prompt
        )
        raw = completion.text.strip() if completion.text else ""

        # Extract emotion tag
        emotion = "neutral"
        emotion_match = re.search(r"\bEMOTION:\s*(\w+)", raw, re.IGNORECASE)
        if emotion_match:
            emotion = emotion_match.group(1).lower()
            raw = re.sub(r"\*?\*?EMOTION:\s*\w+\*?\*?", "", raw, flags=re.IGNORECASE).strip()

        # Generate TTS audio using Sarvam Bulbul v2 (supports Kannada/Hindi/English natively)
        audio_b64 = None
        audio_format = "wav"
        sarvam_api_key = os.getenv("SARVAM_API_KEY", "")

        try:
            if not sarvam_api_key:
                raise Exception("No Sarvam API key.")

            import base64, requests as req_lib

            is_hindi   = any("\u0900" <= c <= "\u097F" for c in raw)
            is_kannada = any("\u0C80" <= c <= "\u0CFF" for c in raw)
            is_telugu  = any("\u0C00" <= c <= "\u0C7F" for c in raw)

            if is_kannada:
                tts_lang = "kn-IN"
                tts_speaker = "anushka"   # Sarvam's Kannada female voice
            elif is_telugu:
                tts_lang = "te-IN"
                tts_speaker = "anushka"   # Sarvam's Telugu female voice
            elif is_hindi:
                tts_lang = "hi-IN"
                tts_speaker = "anushka"
            else:
                tts_lang = "en-IN"
                tts_speaker = "anushka"

            tts_payload = {
                "inputs": [raw],
                "target_language_code": tts_lang,
                "speaker": tts_speaker,
                "model": "bulbul:v2",
                "enable_preprocessing": True,
            }
            tts_headers = {
                "api-subscription-key": sarvam_api_key,
                "Content-Type": "application/json",
            }
            tts_resp = req_lib.post(
                "https://api.sarvam.ai/text-to-speech",
                json=tts_payload,
                headers=tts_headers,
                timeout=20
            )
            tts_resp.raise_for_status()
            tts_result = tts_resp.json()
            audios = tts_result.get("audios", [])
            if audios:
                audio_b64 = audios[0]   # Already base64-encoded WAV
                audio_format = "wav"
                print(f"Sarvam TTS OK: lang={tts_lang}, speaker={tts_speaker}")
            else:
                raise Exception("Sarvam TTS returned no audio")

        except Exception as sarvam_tts_err:
            print(f"Sarvam TTS failed: {sarvam_tts_err}. Falling back to gTTS.")
            try:
                from gtts import gTTS
                import io, base64
                is_hindi   = any("\u0900" <= c <= "\u097F" for c in raw)
                is_kannada = any("\u0C80" <= c <= "\u0CFF" for c in raw)
                is_telugu  = any("\u0C00" <= c <= "\u0C7F" for c in raw)
                lang_code  = "kn" if is_kannada else ("te" if is_telugu else ("hi" if is_hindi else "en"))
                tts = gTTS(text=raw, lang=lang_code, slow=False)
                buf = io.BytesIO()
                tts.write_to_fp(buf)
                buf.seek(0)
                audio_b64 = base64.b64encode(buf.getvalue()).decode()
                audio_format = "mp3"
            except Exception as gtts_err:
                print(f"gTTS also failed: {gtts_err}")

        return {
            "response": raw,
            "emotion": emotion,
            "audio_b64": audio_b64,
            "audio_format": audio_format
        }

    except Exception as e:
        return {"error": str(e)}


@app.post("/api/vandana/transcribe")
async def vandana_transcribe(file: UploadFile = File(...), language: str = Form("auto"), uid: str = Depends(require_user)):
    """Transcribe student's voice using Sarvam Saarika v2 — purpose-built for Indian languages incl. Kannada. Falls back to Gemini STT if missing/fails."""
    import requests
    from pathlib import Path
    import os

    # Bounded read: one byte past the cap is enough to detect an oversized
    # upload without pulling all of it into server memory.
    audio_bytes = await file.read(MAX_VOICE_UPLOAD_BYTES + 1)
    if len(audio_bytes) > MAX_VOICE_UPLOAD_BYTES:
        return {"error": f"Recording is too large (max {MAX_VOICE_UPLOAD_BYTES // (1024 * 1024)} MB)."}
    suffix = (Path(file.filename or "audio.webm").suffix or ".webm").lstrip(".")

    async def _gemini_fallback():
        print("[vandana_transcribe] Using Gemini Files API STT fallback...")
        import tempfile
        from services.video_notes_service import transcribe_with_gemini
        with tempfile.NamedTemporaryFile(suffix=f".{suffix}", delete=False) as tmp:
            tmp.write(audio_bytes)
            tmp_path = tmp.name
        try:
            text = await transcribe_with_gemini(tmp_path)
            return {"text": text, "language": language}
        except Exception as fallback_err:
            print(f"[vandana_transcribe] Gemini fallback also failed: {fallback_err}")
            return {"error": str(fallback_err)}
        finally:
            try: os.unlink(tmp_path)
            except: pass

    api_key = os.getenv("SARVAM_API_KEY", "")
    if not api_key:
        print("[vandana_transcribe] Sarvam key missing. Triggering Gemini fallback...")
        return await _gemini_fallback()

    # Map UI language to Sarvam BCP-47 codes
    lang_map = {
        "Kannada":  "kn-IN",
        "Hindi":    "hi-IN",
        "Telugu":   "te-IN",
        "English":  "en-IN",
        "Hinglish": "hi-IN",
        "auto":     "unknown",   # Sarvam auto-detects when set to 'unknown'
    }
    sarvam_lang = lang_map.get(language, "unknown")

    try:
        files = {"file": (f"audio.{suffix}", audio_bytes, f"audio/{suffix}")}
        data  = {
            "model": "saaras:v3",   # Latest Sarvam model — best accuracy for Kannada/Hindi
            "language_code": sarvam_lang,
        }
        headers = {"api-subscription-key": api_key}

        resp = requests.post(
            "https://api.sarvam.ai/speech-to-text",
            headers=headers,
            files=files,
            data=data,
            timeout=20
        )
        if resp.status_code != 200:
            print(f"Sarvam STT Error Body: {resp.text}")
        resp.raise_for_status()
        result = resp.json()

        text          = result.get("transcript", "")
        detected_lang = result.get("language_code", sarvam_lang)

        print(f"Sarvam STT Transcription: '{text}' (lang: {detected_lang})")
        return {"text": text, "language": detected_lang}

    except Exception as e:
        print(f"Sarvam STT failed: {e}. Falling back to Gemini...")
        return await _gemini_fallback()


# ══════════════════════════════════════════════════════════════════════
#  Inline "explain/solve/expand/..." text-assist popup (streaming)
# ══════════════════════════════════════════════════════════════════════

ASSIST_ACTION_PROMPTS = {
    "explain":      "Explain the following clearly and simply, the way a good teacher would to a student:",
    "solve":        "Solve this step by step, showing your working clearly:",
    "expand":       "Expand on this with more detail, examples, and depth:",
    "simplify":     "Rewrite this in simpler, easier-to-understand language:",
    "translate":    "Rewrite this in Hinglish (a natural Hindi+English mix, written in Latin script):",
    "translate_te": "Translate this into Telugu:",
    "practice":     "Generate 3-5 practice questions (with brief answers) based on this:",
}


class AIAssistRequest(pBaseModel):
    text: str
    action: str
    context: str = ""


@app.post("/api/ai/assist")
async def ai_assist(req: AIAssistRequest, uid: str = Depends(require_user)):
    """Streams a Gemini completion back as SSE `data: {"chunk": "..."}` lines
    for the inline explain/solve/expand/... popup on selected canvas text."""
    from google.genai import types
    from services.gemini_client import get_gemini_client

    selected_text = (req.text or "").strip()[:4000]  # bound prompt size
    if not selected_text:
        async def _empty():
            yield f"data: {json.dumps({'error': 'No text selected.'})}\n\n"
        return StreamingResponse(_empty(), media_type="text/event-stream")

    instruction = ASSIST_ACTION_PROMPTS.get(req.action, "Respond helpfully to this:")
    prompt = f"{instruction}\n\n{selected_text}"
    if req.context and req.context.strip():
        prompt += f"\n\n(Context: {req.context.strip()[:500]})"

    async def event_stream():
        try:
            client = get_gemini_client()
        except Exception as e:
            yield f"data: {json.dumps({'error': f'No working Gemini API key configured: {e}'})}\n\n"
            return

        try:
            stream = await client.aio.models.generate_content_stream(
                model=llm_router.CHAT_MODEL,
                contents=prompt,
                config=types.GenerateContentConfig(temperature=0.4, max_output_tokens=2048),
            )
            async for chunk in stream:
                if chunk.text:
                    yield f"data: {json.dumps({'chunk': chunk.text})}\n\n"
        except Exception as e:
            yield f"data: {json.dumps({'error': str(e)})}\n\n"

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


# ══════════════════════════════════════════════════════════════════════
#  Chat with the whole canvas (streaming)
# ══════════════════════════════════════════════════════════════════════

CHAT_LANGUAGE_DIRECTIVES = {
    "Hindi":    "Respond ENTIRELY in Hindi (Devanagari script). Do not use English except for technical terms.",
    "Kannada":  "Respond ENTIRELY in Kannada (ಕನ್ನಡ script). Do not use English except for technical terms.",
    "Telugu":   "Respond ENTIRELY in Telugu (తెలుగు script). Do not use English except for technical terms.",
    "Tamil":    "Respond ENTIRELY in Tamil (தமிழ் script). Do not use English except for technical terms.",
    "Hinglish": "Respond in Hinglish (Hindi written in English script, like 'Yeh concept aisa hai...'). Mix Hindi and English naturally.",
    "English":  "Respond in clear, simple English.",
}


class ChatMessage(pBaseModel):
    role: str  # "user" | "assistant"
    content: str


class CanvasChatRequest(pBaseModel):
    query: str
    stream: str = "General"
    subject: str = "General"
    text_context: str = ""        # whole-canvas text — see NoteContext.tsx's getAllCanvasText
    video_transcript: str = ""
    notes_language: str = "English"
    chat_history: list[ChatMessage] = []


@app.post("/api/canvas/chat")
async def canvas_chat(req: CanvasChatRequest, uid: str = Depends(require_user)):
    """Streams a Gemini reply for the 'chat with the whole canvas' panel —
    same context sources (canvas notes, video transcript, prior turns) as
    the older non-streaming /api/nexus/process 'chat' action, but streamed
    so the UI can show tokens arriving live instead of one long wait."""
    from google.genai import types
    from services.gemini_client import get_gemini_client

    query = (req.query or "").strip()[:4000]
    if not query:
        async def _empty():
            yield f"data: {json.dumps({'error': 'No message provided.'})}\n\n"
        return StreamingResponse(_empty(), media_type="text/event-stream")

    lang_directive = CHAT_LANGUAGE_DIRECTIVES.get(req.notes_language, f"Respond in {req.notes_language}.")
    system_instruction = (
        f"You are an elite AI tutor for Indian students, chatting with a student about their canvas notes. "
        f"LANGUAGE DIRECTIVE (MANDATORY): {lang_directive} "
        f"Use the provided Canvas Notes and Video Transcript for deep, accurate context — these are the "
        f"student's actual notes, ground your answers in them rather than generic knowledge where possible. "
        f"Format your answer with markdown, use LaTeX (enclosed in $$) for formulas. Keep answers focused "
        f"and conversational, like a real chat reply, not a full essay unless the question calls for one."
    )

    prompt = f"Stream: {req.stream} | Subject: {req.subject}\n\n"
    if req.text_context.strip():
        prompt += f"--- CANVAS NOTES ---\n{req.text_context.strip()[:12000]}\n--- END NOTES ---\n\n"
    if req.video_transcript.strip():
        prompt += f"--- VIDEO TRANSCRIPT ---\n{req.video_transcript.strip()[:12000]}\n--- END TRANSCRIPT ---\n\n"
    for msg in req.chat_history[-12:]:  # last 6 exchanges — bound prompt size
        role = "Student" if msg.role == "user" else "You"
        prompt += f"{role}: {msg.content}\n"
    prompt += f"Student: {query}\nYou:"

    async def event_stream():
        try:
            client = get_gemini_client()
        except Exception as e:
            yield f"data: {json.dumps({'error': f'No working Gemini API key configured: {e}'})}\n\n"
            return

        try:
            stream = await client.aio.models.generate_content_stream(
                model=llm_router.CHAT_MODEL,
                contents=prompt,
                config=types.GenerateContentConfig(
                    system_instruction=system_instruction,
                    temperature=0.4,
                    max_output_tokens=3000,
                ),
            )
            async for chunk in stream:
                if chunk.text:
                    yield f"data: {json.dumps({'chunk': chunk.text})}\n\n"
        except Exception as e:
            yield f"data: {json.dumps({'error': str(e)})}\n\n"

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


# ══════════════════════════════════════════════════════════════════════
#  Streaming lasso-action results (explain/summarize/quiz/tag/translate/...)
# ══════════════════════════════════════════════════════════════════════
#
# Deliberately a separate, small instruction map rather than a refactor of
# process_action()'s existing routing in local_ai_service.py — that function
# already works and has real users depending on its exact behavior; a
# from-scratch streaming path here is lower-risk than restructuring it.
#
# Only actions whose FULL output is meant to be read as prose (explain,
# summarize, ...) are listed. Actions whose output is structured JSON that
# the frontend parses (solve's graph/table data, graph, generate_visual,
# prophet forecasts, flashcards, mindmap) deliberately stay on the
# non-streaming /api/nexus/process — streaming a growing, incomplete JSON
# string would just show broken-looking raw brackets until the last chunk.
STREAMABLE_ACTION_INSTRUCTIONS = {
    "explain": "Explain the handwritten concept simply, using real-world Indian analogies in Hinglish.",
    "summarize": (
        "You are an elite notes expert. Create a comprehensive, structured summary with:\n"
        "## 📌 Key Concepts\n## 📐 Formulas & Definitions\n## 🎯 Exam Points\n## 📋 Quick Revision\n"
        "Use bullet points, bold key terms, LaTeX for formulas. Be thorough."
    ),
    "tag": "Extract the most relevant keyword topic tags (like #calculus #physics) and return them formatted as hashtags, along with a short snippet of the core text.",
    "quiz": (
        "You are an elite Indian exam coach. Generate a 5-question Smart Quiz from the given content.\n"
        "Format each question as:\n"
        "**Q1.** Question text?\n"
        "- A) Option\n- B) Option\n- C) Option\n- D) Option\n\n"
        "**Answer:** C) Correct option\n**Explanation:** Why this is correct.\n\n"
        "Cover different topics from the notes. Make it JEE/NEET/Board exam level."
    ),
    "translate_hi": "Translate the text to Hindi. Keep cultural nuances intact. Output the high-quality translation natively.",
    "translate_ta": "Translate the text to Tamil. Output the high-quality translation natively.",
    "translate_te": "Translate the text to Telugu script accurately. Output the high-quality translation natively.",
    "parse_document": "You are an expert Document Parsing AI. Fully parse and extract all details, headers, tables, and lists from this document image reliably. Format intelligently in markdown.",
    "flowchart": (
        "You are an expert at visualizing processes and concepts. Study the given content and produce "
        "a clear Mermaid.js flowchart that lays out its steps, causes/effects, or structure.\n"
        "Output a short (1-2 sentence) intro, then the diagram as a fenced code block:\n"
        "```mermaid\nflowchart TD\n  A[Start] --> B[Step] --> C[End]\n```\n"
        "Use flowchart TD (or LR if more natural). Keep node labels short and readable. "
        "If the content has no clear process/structure to diagram, say so briefly instead of forcing one."
    ),
    "improve": (
        "You are an expert editor for student notes. Take the given handwritten/typed content and rewrite "
        "it as a clean, polished, well-structured version: fix grammar and spelling, organize into clear "
        "sections with headings where useful, tighten unclear phrasing, and format formulas in LaTeX. "
        "Preserve the original meaning and every fact/number exactly — you are improving clarity and "
        "structure, not adding new content or changing what was said."
    ),
    "fast_local_text": "Give a short, direct answer — 2-4 sentences or a brief bullet list, no preamble, no fluff. Prioritize speed and clarity over completeness.",
}


class NexusStreamRequest(pBaseModel):
    action: str
    stream: str = "General"
    subject: str = "General"
    text_context: str = ""
    image_base64: str = ""


@app.post("/api/nexus/stream")
async def nexus_stream(req: NexusStreamRequest, uid: str = Depends(require_user)):
    """Streams a lasso-action result live instead of the single long wait
    /api/nexus/process gives — same pattern as /api/ai/assist and
    /api/canvas/chat. See STREAMABLE_ACTION_INSTRUCTIONS above for which
    actions this covers and why the rest deliberately aren't here."""
    import re
    import base64
    from google.genai import types
    from services.gemini_client import get_gemini_client

    instruction = STREAMABLE_ACTION_INSTRUCTIONS.get(req.action)
    if not instruction:
        async def _unsupported():
            yield f"data: {json.dumps({'error': f'Action not available on the streaming endpoint: {req.action}'})}\n\n"
        return StreamingResponse(_unsupported(), media_type="text/event-stream")

    image_bytes = None
    if req.image_base64:
        m = re.search(r'base64,(.*)', req.image_base64)
        raw = m.group(1) if m else req.image_base64
        if raw.strip():
            try:
                image_bytes = base64.b64decode(raw)
            except Exception:
                image_bytes = None

    subject_info = f"Stream: {req.stream} | Subject: {req.subject}"
    prompt = f"{subject_info}\n\n"
    text_context = (req.text_context or "").strip()
    if text_context:
        prompt += f"--- CANVAS CONTENT ---\n{text_context[:12000]}\n--- END ---\n\n"
        prompt += (
            "Also analyze the attached image of the canvas carefully. Focus ONLY on what is actually "
            "written/drawn on the canvas.\n" if image_bytes else
            "The text above is the exact, precise content selected on the canvas — treat it as ground truth.\n"
        )
    elif image_bytes:
        prompt += "Carefully analyze exactly what is handwritten or drawn in this canvas image.\n"
    else:
        prompt += "No content provided.\n"

    async def event_stream():
        try:
            client = get_gemini_client()
        except Exception as e:
            yield f"data: {json.dumps({'error': f'No working Gemini API key configured: {e}'})}\n\n"
            return

        try:
            contents: list = [prompt]
            if image_bytes:
                contents.append(types.Part.from_bytes(data=image_bytes, mime_type='image/jpeg'))
            gen_kwargs = {"system_instruction": instruction, "temperature": 0.3}
            if req.action == "fast_local_text":
                # "Fast" needs to be an enforced cap, not just a prompt
                # instruction the model might ignore on a verbose day.
                # Thinking is billed from this same budget, so at 300 the
                # model spent ~286 tokens thinking and returned ~10 of
                # answer, cut off mid-sentence. Off for this path, with a
                # cap that has headroom so brevity comes from the prompt
                # rather than from truncating the reply.
                gen_kwargs["thinking_config"] = llm_router.thinking_off(llm_router.CHAT_MODEL)
                gen_kwargs["max_output_tokens"] = 600
            stream = await client.aio.models.generate_content_stream(
                model=llm_router.CHAT_MODEL,
                contents=contents,
                config=types.GenerateContentConfig(**gen_kwargs),
            )
            async for chunk in stream:
                if chunk.text:
                    yield f"data: {json.dumps({'chunk': chunk.text})}\n\n"
        except Exception as e:
            yield f"data: {json.dumps({'error': str(e)})}\n\n"

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


if __name__ == "__main__":
    import uvicorn

    # Many PaaS hosts (Render, Railway, etc.) inject the port to bind via $PORT.
    port = int(os.environ.get("PORT", 8000))

    # `reload=True` is a dev convenience (autorestart on file change) — set
    # ENV=production (or RELOAD=false) for a real deploy to turn it off.
    is_prod = os.environ.get("ENV", "development").lower() == "production"
    reload = os.environ.get("RELOAD", "false" if is_prod else "true").lower() == "true"

    if reload:
        uvicorn.run("main:app", host="0.0.0.0", port=port, reload=True)
    else:
        # Deliberately single-process here. uvicorn's in-script `workers=N`
        # (the Server/Config API used by uvicorn.run(), not its CLI) was
        # tested here and crash-loops every worker past the first — it
        # spawns a replacement, that dies immediately, forever — so it is
        # NOT used as a default; shipping that as the "production" path
        # would be worse than just running one process.
        #
        # To actually get concurrency in production, either:
        #   (a) run multiple REPLICAS of this container behind a load
        #       balancer (the standard pattern on most PaaS/Kubernetes —
        #       also gives you resilience if one replica crashes), or
        #   (b) invoke uvicorn's CLI directly instead of `python main.py`,
        #       which has a more mature multi-worker implementation than
        #       the path this script would otherwise be calling:
        #       `uvicorn main:app --host 0.0.0.0 --port $PORT --workers 4`
        # Either way is safe to do: video-notes job state lives in the
        # DB-backed job store (services/job_store.py), not in-process
        # memory, so any replica/worker can serve a poll for a job another
        # one is running.
        uvicorn.run("main:app", host="0.0.0.0", port=port, reload=False)
