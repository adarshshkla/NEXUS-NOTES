# Nexus Notes

An AI-native note-taking canvas for students. Two flagship pipelines: turn a lecture **video into structured, diagram-rich notes** automatically, and a **freehand canvas** (draw, type, or lasso-select anything) with AI actions and a chat panel grounded in the whole note.

## Stack

- **Frontend**: React 19 + TypeScript + Vite, Konva (canvas/drawing), Tailwind v4, Firebase Auth
- **Backend**: FastAPI (Python), SQLAlchemy (SQLite locally / Postgres in production)
- **AI**: Gemini 2.5 (structuring, vision, streaming chat), Groq Whisper large-v3-turbo (fast, most accurate on code-switched Hindi/English speech), Deepgram Nova-2 and local `faster-whisper` as fallbacks, Tesseract OCR (diagram ground-truth), optional S3-compatible object storage

## Architecture notes worth knowing

- **Video-to-notes pipeline**: keyframes extracted with OpenCV (scene-cut detection *plus* a periodic backstop, so a lecturer writing on a static whiteboard for minutes without a hard cut still gets sampled); audio is extracted **once** for the whole video (with ffmpeg error-tolerance flags — `-err_detect ignore_err`, `-fflags +discardcorrupt`, so ordinary mid-stream corruption in a downloaded lecture doesn't fail the job), then each ~15-minute chunk is sliced from that one clean file via a fast stream copy rather than re-decoding the original video per chunk. Transcribed via a **Groq → Deepgram → Gemini → local Whisper fallback chain** (Groq first for its Whisper large-v3 accuracy on code-switched speech; each provider's own outage doesn't take the pipeline down with it), diagrams cropped and OCR'd for exact text, then structured into notes via Gemini's structured-output mode.
- **AI cost/latency awareness**: canvas AI actions only screenshot the selection when it actually contains hand-drawn ink or a diagram — pure typed text goes straight to the model as text, which is faster, cheaper, and more precise than rasterizing it into an image first.
- **Streaming**: chat and most AI actions stream token-by-token via SSE rather than blocking on the full response. Actions whose output is structured JSON (solve/graph/forecast data) deliberately stay non-streaming — streaming a growing, invalid JSON string would just look broken mid-response.
- **Auth**: every backend endpoint verifies a real Firebase ID token server-side and derives identity from it — a client can't spoof another user's `user_id`. Notes, video jobs, and revision-log data are all scoped per-user at the database level.
- **Deployability**: `backend/Dockerfile` installs `ffmpeg` + `tesseract-ocr` for a Linux target (the bundled Windows binaries under `backend/bin/` are dev-only, excluded via `.dockerignore`). `DATABASE_URL` switches SQLite → Postgres. Job state lives in the database, not process memory, so it's safe across restarts/replicas.

## Run locally

**Prerequisites:** Node.js, Python 3.11, ffmpeg (Windows: bundled under `backend/bin/`; Linux/Mac: install via your package manager)

### Backend
```bash
cd backend
python -m venv venv
./venv/Scripts/activate   # or source venv/bin/activate on Linux/Mac
pip install -r requirements.txt
cp .env.example .env      # fill in your API keys
python main.py
```
Runs on `http://localhost:8000`. `backend/.env` needs at minimum `GEMINI_API_KEY`; `GROQ_API_KEY`, `DEEPGRAM_API_KEY`, `CARTESIA_API_KEY`, `SARVAM_API_KEY` are optional (each feature they power falls back gracefully without them). You'll also need a Firebase service account JSON at `backend/firebase-service-account.json` (Firebase Console → Project Settings → Service Accounts → Generate new private key) for auth to work.

### Frontend
```bash
npm install
npm run dev
```
Runs on `http://localhost:3000`.

## Tests

```bash
cd backend
pip install -r requirements-dev.txt
python -m pytest tests/
```

68 tests, all offline — auth runs through FastAPI dependency overrides and the AI providers are mocked, so nothing hits a real API or costs anything. They cover per-user isolation (notes, video jobs, review logs), the DB-backed job store, upload size limits, SSRF rejection on PDF-URL import, the streaming endpoints' SSE contract, and the transcription fallback order.

The frontend has one standalone check for the SSE parser: `npx tsx src/lib/sse.selftest.mts`.

## Dependencies

`requirements.in` lists the direct dependencies — edit that one. `requirements.txt` is a full lock (every transitive package pinned) frozen from a verified install inside `python:3.11-slim`; its header has the regeneration command. Unpinned, pip resolved a different set inside Docker than local dev had and the image failed to build, so the lock is what the image installs.

Two libraries are imported by the code but deliberately left out, each degrading gracefully: `marker-pdf` (OCR fallback for scanned PDFs — multi-GB models) and `chromadb` (Vandana chat's retrieval — its knowledge base is a few seeded placeholder docs).

## Deploying

- Build the backend from `backend/Dockerfile` (not a native Python buildpack — it won't have `ffmpeg`/`tesseract-ocr`).
- Set `DATABASE_URL` to a real Postgres instance, `ALLOWED_ORIGINS` to your deployed frontend's origin, `ENV=production`.
- Provide the Firebase service account via your host's secret-file mechanism (don't bake it into the image).
- Add your deployed frontend's domain to Firebase Console → Authentication → Settings → Authorized domains.
