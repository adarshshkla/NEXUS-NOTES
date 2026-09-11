import os
from sqlalchemy import create_engine, Column, Integer, String, Float, DateTime, Text, inspect, text
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import sessionmaker
import datetime

# Set DATABASE_URL (e.g. "postgresql://user:pass@host:5432/dbname") in the
# environment for a real deployment — SQLite's on-disk file doesn't survive
# a redeploy/restart on most PaaS hosts and can't be shared across replicas.
# Defaults to the original local SQLite file so local dev needs zero setup.
DATABASE_URL = os.environ.get("DATABASE_URL", "sqlite:///./nexus.db")

# `check_same_thread` is a SQLite-only pragma; passing it to a Postgres/MySQL
# driver raises a TypeError, so only apply it when we're actually on SQLite.
_connect_args = {"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {}

engine = create_engine(DATABASE_URL, connect_args=_connect_args)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()

class ReviewLog(Base):
    __tablename__ = "review_logs"
    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(String, index=True, nullable=True)
    topic = Column(String, index=True)
    quality = Column(Integer) # 0-5 scale
    timestamp = Column(DateTime, default=datetime.datetime.utcnow)
    easiness = Column(Float, default=2.5)
    interval = Column(Float, default=1.0)
    repetitions = Column(Integer, default=0)

class Note(Base):
    __tablename__ = "notes"
    id = Column(String, primary_key=True, index=True)
    user_id = Column(String, index=True)
    stream = Column(String)
    subject = Column(String)
    topic = Column(String, default="Untitled Document")
    tags = Column(String, default="[]")
    canvas_json = Column(String, default="{}")
    last_modified = Column(DateTime, default=datetime.datetime.utcnow)

class VideoJob(Base):
    """Persisted state for a video-notes pipeline run — was previously an
    in-memory dict, which meant a process restart (or a second backend
    replica) lost/couldn't see any job in flight. See services/job_store.py
    for the dict-like interface the rest of the codebase still uses."""
    __tablename__ = "video_jobs"
    id = Column(String, primary_key=True, index=True)   # job_id
    user_id = Column(String, index=True, nullable=True)  # owner — only they may poll/read this job
    status = Column(String, default="processing")         # processing | completed | error
    step = Column(String, default="")
    progress = Column(Integer, default=0)
    detail = Column(Text, default="")
    result_json = Column(Text, nullable=True)              # JSON-encoded canvas dict
    transcript = Column(Text, nullable=True)
    error = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.datetime.utcnow, index=True)
    updated_at = Column(DateTime, default=datetime.datetime.utcnow, onupdate=datetime.datetime.utcnow)

Base.metadata.create_all(bind=engine)


def _ensure_column(table_name: str, column_name: str, column_type_sql: str):
    """Adds a column to an existing table if it's missing.

    create_all() above only creates tables that don't exist yet — it never
    alters a table that's already there, so a brand-new ORM column (like the
    user_id added to ReviewLog/VideoJob) would silently never reach a
    database that already has that table from before this change. This is a
    minimal, dependency-free stand-in for a real migration tool (Alembic
    would be the right call once schema changes get more frequent/complex
    than "add one nullable column").
    """
    inspector = inspect(engine)
    if table_name not in inspector.get_table_names():
        return  # table itself is new — create_all() already built it correctly
    existing_cols = [c["name"] for c in inspector.get_columns(table_name)]
    if column_name not in existing_cols:
        with engine.begin() as conn:
            conn.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {column_name} {column_type_sql}"))


_ensure_column("review_logs", "user_id", "VARCHAR")
_ensure_column("video_jobs", "user_id", "VARCHAR")
