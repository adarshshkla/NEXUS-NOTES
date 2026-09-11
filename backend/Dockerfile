# ── Nexus Notes backend — production image (Linux) ─────────────────────
#
# Local dev on Windows uses the ffmpeg .exe bundled under backend/bin/ (see
# video_notes_service.py's _get_ffmpeg_cmd). That binary is excluded from
# this image (.dockerignore) — it's Windows-only and useless here. Instead
# this installs ffmpeg via apt; _get_ffmpeg_cmd() already falls back to
# whatever `ffmpeg`/`ffprobe` it finds on PATH when the bundled .exe isn't
# present, so no code change was needed for that part, only this image.
FROM python:3.11-slim

# ffmpeg        — audio/keyframe extraction (video_notes_service.py)
# tesseract-ocr — OCR ground-truth pass on cropped diagrams (ocr_diagram_text)
# libgl1, libglib2.0-0 — common runtime deps pulled in by opencv-python-headless
#                        and Pillow's image codecs even in headless mode
# curl          — used by the HEALTHCHECK below
RUN apt-get update && apt-get install -y --no-install-recommends \
        ffmpeg \
        tesseract-ocr \
        libgl1 \
        libglib2.0-0 \
        curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Separate layer so `pip install` is only re-run when requirements.txt
# actually changes, not on every code edit.
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

ENV ENV=production
ENV PORT=8000
EXPOSE 8000

# Matches the GET / health check already in main.py.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD curl -f http://localhost:${PORT}/ || exit 1

# main.py's own entrypoint already reads ENV/PORT and picks the right
# uvicorn mode (see the comment there on production vs. dev + why it
# deliberately does NOT use uvicorn's in-script multi-worker option).
CMD ["python", "main.py"]
