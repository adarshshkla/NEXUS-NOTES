"""
DB-backed, dict-like store for video-notes pipeline job state.

Drop-in replacement for the old `jobs: dict = {}` in video_notes_service.py.
Every existing call site (`jobs[job_id] = {...}`, `job_id in jobs`,
`jobs[job_id]["status"] = ...`, `jobs[job_id].update(...)`, `jobs.get(job_id)`)
keeps working unchanged — the difference is every write now persists to the
`video_jobs` table instead of living only in this process's RAM, so job
progress survives a restart/redeploy and is visible from any backend replica
polling the same database, not just the one that happens to be running the
pipeline.
"""
import json
import datetime

from database import SessionLocal, VideoJob

# Jobs older than this get swept whenever a new job is created — a simple,
# scheduler-free eviction policy that keeps the table from growing forever.
# Bumping the retention window is safe; nothing depends on old rows existing.
RETENTION_HOURS = 48


def _row_to_dict(row: VideoJob) -> dict:
    return {
        "user_id": row.user_id,
        "status": row.status,
        "step": row.step,
        "progress": row.progress,
        "detail": row.detail,
        "result": json.loads(row.result_json) if row.result_json else None,
        "transcript": row.transcript,
        "error": row.error,
    }


def _apply_dict(row: VideoJob, data: dict):
    if "user_id" in data:
        row.user_id = data["user_id"]
    if "status" in data:
        row.status = data["status"]
    if "step" in data:
        row.step = data["step"]
    if "progress" in data:
        row.progress = data["progress"]
    if "detail" in data:
        row.detail = data["detail"]
    if "result" in data:
        row.result_json = json.dumps(data["result"]) if data["result"] is not None else None
    if "transcript" in data:
        row.transcript = data["transcript"]
    if "error" in data:
        row.error = data["error"]
    row.updated_at = datetime.datetime.utcnow()


class _JobProxy:
    """What `jobs[job_id]` returns — write-through, so `.update(...)` and
    `["field"] = value` both persist immediately instead of mutating a
    throwaway local dict."""
    __slots__ = ("_store", "_job_id")

    def __init__(self, store: "JobStore", job_id: str):
        self._store = store
        self._job_id = job_id

    def __getitem__(self, key):
        data = self._store.get(self._job_id)
        if data is None or key not in data:
            raise KeyError(key)
        return data[key]

    def __setitem__(self, key, value):
        self._store._write(self._job_id, {key: value})

    def update(self, **kwargs):
        self._store._write(self._job_id, kwargs)


class JobStore:
    def __contains__(self, job_id: str) -> bool:
        return self.get(job_id) is not None

    def __setitem__(self, job_id: str, data: dict):
        self._write(job_id, data)
        self._sweep_old_jobs()

    def __getitem__(self, job_id: str) -> _JobProxy:
        if self.get(job_id) is None:
            raise KeyError(job_id)
        return _JobProxy(self, job_id)

    def get(self, job_id: str, default=None):
        db = SessionLocal()
        try:
            row = db.get(VideoJob, job_id)
            return _row_to_dict(row) if row is not None else default
        finally:
            db.close()

    def _write(self, job_id: str, data: dict):
        db = SessionLocal()
        try:
            row = db.get(VideoJob, job_id)
            if row is None:
                row = VideoJob(id=job_id)
                db.add(row)
            _apply_dict(row, data)
            db.commit()
        finally:
            db.close()

    def _sweep_old_jobs(self):
        """Best-effort cleanup; a failure here should never break job
        creation, so any error is swallowed."""
        try:
            cutoff = datetime.datetime.utcnow() - datetime.timedelta(hours=RETENTION_HOURS)
            db = SessionLocal()
            try:
                db.query(VideoJob).filter(VideoJob.created_at < cutoff).delete()
                db.commit()
            finally:
                db.close()
        except Exception as e:
            print(f"[job_store] Warning: old-job sweep failed: {e}")


jobs = JobStore()
