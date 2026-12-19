from datetime import datetime
from typing import Any, Literal
from pydantic import BaseModel, Field


class SessionUpsertRequest(BaseModel):
    user_id: str = Field(min_length=1, max_length=64)
    email: str = Field(min_length=3, max_length=255)
    name: str = Field(default="Workspace User", max_length=120)
    timezone_name: str = Field(default="Asia/Kolkata", max_length=64)
    expo_push_token: str | None = Field(default=None, max_length=255)


class CoordinateRequest(BaseModel):
    user_id: str = Field(min_length=1, max_length=64)
    instruction: str = Field(min_length=1, max_length=4000)
    input_mode: Literal["text", "voice"] = "text"
    timezone_name: str = Field(default="Asia/Kolkata", max_length=64)


class ApprovalDecisionRequest(BaseModel):
    user_id: str = Field(min_length=1, max_length=64)
    decision: Literal["approve", "reject"]
    override_start_time: str | None = None
    override_end_time: str | None = None


class CreateTaskRequest(BaseModel):
    user_id: str = Field(min_length=1, max_length=64)
    title: str = Field(min_length=1, max_length=255)
    description: str = Field(default="", max_length=2000)
    priority: Literal["low", "medium", "high"] = "medium"
    due_at: datetime | None = None


class UpdateTaskRequest(BaseModel):
    user_id: str = Field(min_length=1, max_length=64)
    status: Literal["pending", "in_progress", "completed"] | None = None
    priority: Literal["low", "medium", "high"] | None = None
    title: str | None = Field(default=None, min_length=1, max_length=255)


class CreateEventRequest(BaseModel):
    user_id: str = Field(min_length=1, max_length=64)
    title: str = Field(min_length=1, max_length=255)
    start_time: datetime
    end_time: datetime
    location: str = Field(default="", max_length=255)


class CreateReminderRequest(BaseModel):
    user_id: str = Field(min_length=1, max_length=64)
    title: str = Field(min_length=1, max_length=255)
    remind_at: datetime
    channel: Literal["mobile_push", "in_app"] = "mobile_push"


class AgentTraceStep(BaseModel):
    agent: str
    status: str
    duration_ms: int
    summary: str
    details: dict[str, Any] = Field(default_factory=dict)
