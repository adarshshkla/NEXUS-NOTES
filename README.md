# Nexus Notes

An AI-native note-taking canvas for students. Two flagship pipelines: turn a lecture **video into structured, diagram-rich notes** automatically, and a **freehand canvas** (draw, type, or lasso-select anything) with AI actions and a chat panel grounded in the whole note.

## Stack

- **Frontend**: React 19 + TypeScript + Vite, Konva (canvas/drawing), Tailwind v4, Firebase Auth
- **Backend**: FastAPI (Python), SQLAlchemy (SQLite locally / Postgres in production)
- **AI**: Gemini 2.5 (structuring, vision, streaming chat), Groq Whisper (fast transcription), local `faster-whisper` (offline fallback), Tesseract OCR (diagram ground-truth), optional S3-compatible object storage

## Architecture notes worth knowing

- **Video-to-notes pipeline**: audio + keyframes extracted with ffmpeg/OpenCV (scene-cut detection *plus* a periodic backstop, so a lecturer writing on a static whiteboard for minutes without a hard cut still gets sampled), transcribed via a **Groq → Gemini → local Whisper fallback chain**, diagrams cropped and OCR'd for exact text, then structured into notes via Gemini's structured-output mode.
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

## Deploying

- Build the backend from `backend/Dockerfile` (not a native Python buildpack — it won't have `ffmpeg`/`tesseract-ocr`).
- Set `DATABASE_URL` to a real Postgres instance, `ALLOWED_ORIGINS` to your deployed frontend's origin, `ENV=production`.
- Provide the Firebase service account via your host's secret-file mechanism (don't bake it into the image).
- Add your deployed frontend's domain to Firebase Console → Authentication → Settings → Authorized domains.
