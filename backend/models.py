from pydantic import BaseModel
from typing import Optional

class NexusPayload(BaseModel):
    user_id: str
    stream: str
    subject: str
    action: str
    image_base64: str = ""
    audio_base64: Optional[str] = None
    text_context: Optional[str] = None
    gemini_keys: Optional[list] = None
    query: Optional[str] = None
    chat_history: Optional[list] = None
    video_transcript: Optional[str] = None
    notes_language: Optional[str] = "English"

class NoteSaveRequest(BaseModel):
    id: str
    user_id: str
    stream: str = "General"
    subject: str = "General"
    topic: str = "Untitled Note"
    tags: list[str] = []
    canvas_json: dict = {}

class LocalVideoProcessRequest(BaseModel):
    video_path: str
    subject: str = "General"
    topic: str = "Lecture Notes"
    language: str = "English"
