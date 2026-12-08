"""Pydantic request and response schemas for BayaanAI API."""

from __future__ import annotations

from datetime import datetime
from pydantic import BaseModel, EmailStr, Field


# --- Auth & User Schemas ---
class SignupRequest(BaseModel):
    full_name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class UserOut(BaseModel):
    id: str
    full_name: str
    email: str
    role: str
    default_transcription_language: str
    default_summary_language: str
    created_at: datetime


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


class ProfileUpdateRequest(BaseModel):
    full_name: str = Field(min_length=2, max_length=120)
    default_transcription_language: str = Field(default="auto", max_length=32)
    default_summary_language: str = Field(default="English", max_length=64)


class PasswordChangeRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)


# --- Project & Transcript Schemas ---
class ProjectUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=255)
    source_type: str | None = Field(default=None, max_length=32)
    language: str | None = Field(default=None, max_length=32)


class TextProjectCreateRequest(BaseModel):
    title: str = Field(default="Text Project", min_length=1, max_length=255)
    text: str = Field(min_length=1, max_length=50000)
    source_type: str = Field(default="text", max_length=32)
    language: str = Field(default="auto", max_length=32)


class WordTimestamp(BaseModel):
    word: str
    start: float
    end: float
    probability: float | None = None


class SegmentInput(BaseModel):
    id: str | None = None
    segment_index: int
    start_time: float = Field(ge=0.0)
    end_time: float = Field(ge=0.0)
    speaker: str = Field(default="Speaker 1", max_length=64)
    language_label: str = Field(default="ur-en", max_length=32)
    text: str
    words: list[WordTimestamp] = Field(default_factory=list)


class TranscriptSaveRequest(BaseModel):
    transcript: str
    segments: list[SegmentInput] | None = None
    script_mode: str | None = None


class ConvertScriptRequest(BaseModel):
    target_script: str = Field(description="roman_urdu or native_urdu")
    text: str | None = None


class TranslateTranscriptRequest(BaseModel):
    target_language: str = Field(description="English or Urdu")
    text: str | None = None


# --- Summary & Action Item Schemas ---
class SummarizeRequest(BaseModel):
    transcript: str | None = None
    language: str = Field(default="English", max_length=64)
    style: str = Field(default="Detailed", max_length=32)
    preset_mode: str = Field(default="Comprehensive", max_length=64)


class ActionItemCreateRequest(BaseModel):
    title: str = Field(min_length=1, max_length=500)
    owner: str = Field(default="Unassigned", max_length=120)
    due_date: str | None = Field(default=None, max_length=64)
    priority: str = Field(default="medium", max_length=16)


class ActionItemUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=500)
    owner: str | None = Field(default=None, max_length=120)
    due_date: str | None = Field(default=None, max_length=64)
    priority: str | None = Field(default=None, max_length=16)
    completed: bool | None = None


# --- Support Schemas ---
class SupportRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    subject: str = Field(min_length=3, max_length=255)
    category: str = Field(default="general", max_length=64)
    message: str = Field(min_length=10, max_length=5000)
