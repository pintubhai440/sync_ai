import base64
import binascii
import json
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Any

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse
from sqlalchemy.orm import Session

from app.agents.graph import run_coordination_pipeline
from app.config import get_settings
from app.db import Base, engine, ensure_schema_columns, get_db
from app.routes.assistant import router as assistant_router
from app.models import (
    AgentRun,
    OAuthConnection,
    PendingApproval,
    ReminderItem,
    ScheduleEvent,
    TaskItem,
    User,
)
from app.schemas import (
    ApprovalDecisionRequest,
    CoordinateRequest,
    CreateEventRequest,
    CreateReminderRequest,
    CreateTaskRequest,
    SessionUpsertRequest,
    UpdateTaskRequest,
    VoiceTranscribeBase64Request,
)
from app.services.approval_executor import execute_approved_action
from app.services.gemini_client import GeminiNotConfiguredError, transcribe_audio_bytes
from app.services.google_workspace import (
    build_google_auth_url,
    exchange_code_and_store,
    fetch_live_google_context,
    has_gmail_scope,
    invalidate_google_context_cache,
    is_google_oauth_configured,
    sync_google_workspace_to_db,
    verify_oauth_state,
)


@asynccontextmanager
async def lifespan(_: FastAPI):
    Base.metadata.create_all(bind=engine)
    ensure_schema_columns(engine)
    yield


settings = get_settings()
app = FastAPI(
    title="Personal AI Task Coordination Agent API",
    description="Multi-Agent LangGraph + Gemini + PostgreSQL backend for mobile task coordination.",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(assistant_router)


def _ensure_user(db: Session, user_id: str, email: str | None = None, name: str | None = None) -> User:
    user = db.query(User).filter(User.id == user_id).first()
    if user:
        return user
    user = User(
        id=user_id,
        email=email or f"{user_id}@mobile.local",
        name=name or "Mobile Workspace User",
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def _recompute_schedule_conflicts(events: list[ScheduleEvent], db: Session) -> None:
    changed = False
    desired: dict[int, tuple[bool, str]] = {ev.id: (False, "") for ev in events}
    for i in range(len(events)):
        for j in range(i + 1, len(events)):
            a = events[i]
            b = events[j]
            if a.start_time < b.end_time and a.end_time > b.start_time:
                desired[a.id] = (True, f"Overlaps with '{b.title}'")
                desired[b.id] = (True, f"Overlaps with '{a.title}'")
    for ev in events:
        want_conflict, want_reason = desired[ev.id]
        if ev.has_conflict != want_conflict or (ev.conflict_reason or "") != want_reason:
            ev.has_conflict = want_conflict
            ev.conflict_reason = want_reason
            changed = True
    if changed:
        db.commit()


@app.get("/health")
def health_check() -> dict[str, Any]:
    keys = settings.resolved_gemini_api_keys()
    return {
        "status": "ok",
        "service": "task-coordination-agent",
        "gemini_configured": len(keys) > 0,
        "gemini_keys_count": len(keys),
        "google_oauth_configured": is_google_oauth_configured(),
        "agent_framework": "LangGraph",
    }


@app.post("/api/users/session")
def upsert_user_session(payload: SessionUpsertRequest, db: Session = Depends(get_db)) -> dict[str, Any]:
    user = db.query(User).filter(User.id == payload.user_id).first()
    if user:
        user.email = payload.email
        user.name = payload.name
        user.timezone_name = payload.timezone_name
        if payload.expo_push_token:
            user.expo_push_token = payload.expo_push_token
    else:
        user = User(
            id=payload.user_id,
            email=payload.email,
            name=payload.name,
            timezone_name=payload.timezone_name,
            expo_push_token=payload.expo_push_token,
        )
        db.add(user)
    db.commit()
    db.refresh(user)
    return {
        "user_id": user.id,
        "email": user.email,
        "name": user.name,
        "timezone_name": user.timezone_name,
    }


@app.post("/api/agent/coordinate")
def coordinate_tasks(payload: CoordinateRequest, db: Session = Depends(get_db)) -> dict[str, Any]:
    _ensure_user(db, payload.user_id)
    try:
        history = [{"role": t.role, "text": t.text} for t in payload.chat_history[-8:]]
        return run_coordination_pipeline(
            db=db,
            user_id=payload.user_id,
            instruction=payload.instruction.strip(),
            input_mode=payload.input_mode,
            timezone_name=payload.timezone_name,
            chat_history=history,
        )
    except GeminiNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Agent coordination error: {exc}") from exc


def _normalize_audio_mime(raw_content_type: str | None) -> str:
    raw_ct = (raw_content_type or "").split(";")[0].strip().lower()
    mime_map = {
        "": "audio/mp4",
        "application/octet-stream": "audio/mp4",
        "audio/m4a": "audio/mp4",
        "audio/x-m4a": "audio/mp4",
        "audio/mp4a-latm": "audio/mp4",
        "audio/mp3": "audio/mpeg",
    }
    return mime_map.get(raw_ct, raw_ct)


def _process_voice_bytes(
    db: Session,
    audio_bytes: bytes,
    raw_mime_type: str,
    user_id: str,
    timezone_name: str,
    auto_coordinate: bool,
    chat_history: list[dict[str, str]],
) -> dict[str, Any]:
    if not audio_bytes:
        raise HTTPException(status_code=400, detail="Uploaded audio is empty.")
    if len(audio_bytes) > 15 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Audio exceeds 15MB limit.")

    mime_type = _normalize_audio_mime(raw_mime_type)
    try:
        transcript = transcribe_audio_bytes(audio_bytes=audio_bytes, mime_type=mime_type)
    except GeminiNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Speech-to-Text failed: {exc}") from exc

    if not transcript:
        raise HTTPException(status_code=422, detail="Could not transcribe spoken audio. Please speak clearly.")

    coordination = None
    if auto_coordinate:
        coordination = run_coordination_pipeline(
            db=db,
            user_id=user_id,
            instruction=transcript,
            input_mode="voice",
            timezone_name=timezone_name,
            chat_history=chat_history,
        )

    return {
        "transcript": transcript,
        "coordination": coordination,
    }


@app.post("/api/voice/transcribe")
async def transcribe_voice(
    audio: UploadFile = File(...),
    user_id: str = Form("demo-user"),
    timezone_name: str = Form("Asia/Kolkata"),
    auto_coordinate: bool = Form(True),
    chat_history_json: str = Form("[]"),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _ensure_user(db, user_id)
    audio_bytes = await audio.read()
    parsed_history: list[dict[str, str]] = []
    try:
        raw_hist = json.loads(chat_history_json or "[]")
        if isinstance(raw_hist, list):
            for item in raw_hist[-8:]:
                if isinstance(item, dict) and item.get("role") in ("user", "assistant") and item.get("text"):
                    parsed_history.append({"role": str(item["role"]), "text": str(item["text"])[:2000]})
    except Exception:
        parsed_history = []

    return _process_voice_bytes(
        db=db,
        audio_bytes=audio_bytes,
        raw_mime_type=audio.content_type or "",
        user_id=user_id,
        timezone_name=timezone_name,
        auto_coordinate=auto_coordinate,
        chat_history=parsed_history,
    )


@app.post("/api/voice/transcribe-base64")
def transcribe_voice_base64(
    payload: VoiceTranscribeBase64Request,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _ensure_user(db, payload.user_id)
    raw_b64 = payload.audio_base64.strip()
    if "," in raw_b64 and raw_b64.lower().startswith("data:"):
        raw_b64 = raw_b64.split(",", 1)[1]
    cleaned_b64 = "".join(raw_b64.split())
    cleaned_b64 += "=" * ((4 - len(cleaned_b64) % 4) % 4)
    try:
        audio_bytes = base64.b64decode(cleaned_b64, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(status_code=400, detail="Invalid base64 audio payload.") from exc

    history = [{"role": t.role, "text": t.text} for t in payload.chat_history[-8:]]
    return _process_voice_bytes(
        db=db,
        audio_bytes=audio_bytes,
        raw_mime_type=payload.mime_type,
        user_id=payload.user_id,
        timezone_name=payload.timezone_name,
        auto_coordinate=payload.auto_coordinate,
        chat_history=history,
    )


@app.get("/api/dashboard")
def get_dashboard(user_id: str = Query("demo-user"), db: Session = Depends(get_db)) -> dict[str, Any]:
    _ensure_user(db, user_id)

    events = (
        db.query(ScheduleEvent)
        .filter(ScheduleEvent.user_id == user_id)
        .order_by(ScheduleEvent.start_time.asc())
        .all()
    )
    _recompute_schedule_conflicts(events, db)

    tasks = (
        db.query(TaskItem)
        .filter(TaskItem.user_id == user_id)
        .order_by(TaskItem.created_at.desc())
        .all()
    )
    reminders = (
        db.query(ReminderItem)
        .filter(ReminderItem.user_id == user_id)
        .order_by(ReminderItem.remind_at.asc())
        .all()
    )
    approvals = (
        db.query(PendingApproval)
        .filter(PendingApproval.user_id == user_id)
        .order_by(PendingApproval.created_at.desc())
        .limit(40)
        .all()
    )
    runs = (
        db.query(AgentRun)
        .filter(AgentRun.user_id == user_id)
        .order_by(AgentRun.created_at.desc())
        .limit(15)
        .all()
    )
    google_conn = (
        db.query(OAuthConnection)
        .filter(OAuthConnection.user_id == user_id, OAuthConnection.provider == "google")
        .first()
    )

    gmail_highlights: list[dict[str, Any]] = []
    gmail_error: str | None = None
    gmail_scope_ok = bool(google_conn and has_gmail_scope(google_conn.scopes))
    if google_conn:
        try:
            g_ctx = fetch_live_google_context(db, user_id)
            gmail_scope_ok = bool(g_ctx.get("gmail_scope_ok", gmail_scope_ok))
            gmail_error = g_ctx.get("gmail_error")
            gmail_highlights = [
                em for em in g_ctx.get("gmail_highlights", []) if "error" not in em
            ][:8]
        except Exception as exc:
            gmail_highlights = []
            gmail_error = str(exc)

    return {
        "google_integration": {
            "oauth_configured_on_server": is_google_oauth_configured(),
            "connected": bool(google_conn),
            "connected_email": google_conn.connected_email if google_conn else None,
            "gmail_scope_ok": gmail_scope_ok,
            "gmail_error": gmail_error,
        },
        "gmail_highlights": gmail_highlights,
        "events": [
            {
                "id": ev.id,
                "title": ev.title,
                "start_time": ev.start_time.isoformat(),
                "end_time": ev.end_time.isoformat(),
                "location": ev.location,
                "source_app": ev.source_app,
                "has_conflict": ev.has_conflict,
                "conflict_reason": ev.conflict_reason,
            }
            for ev in events
        ],
        "tasks": [
            {
                "id": t.id,
                "title": t.title,
                "description": t.description,
                "priority": t.priority,
                "status": t.status,
                "due_at": t.due_at.isoformat() if t.due_at else None,
                "source_app": t.source_app,
            }
            for t in tasks
        ],
        "reminders": [
            {
                "id": r.id,
                "title": r.title,
                "remind_at": r.remind_at.isoformat(),
                "status": r.status,
                "channel": r.channel,
            }
            for r in reminders
        ],
        "approvals": [
            {
                "id": a.id,
                "agent_name": a.agent_name,
                "action_type": a.action_type,
                "summary": a.summary,
                "payload": json.loads(a.payload_json),
                "conflict_warning": a.conflict_warning,
                "priority": a.priority,
                "status": a.status,
                "execution_result": a.execution_result,
                "created_at": a.created_at.isoformat(),
            }
            for a in approvals
        ],
        "agent_runs": [
            {
                "id": run.id,
                "user_input": run.user_input,
                "input_mode": run.input_mode,
                "coordinator_plan": run.coordinator_plan,
                "assistant_reply": run.assistant_reply,
                "trace": json.loads(run.trace_json),
                "created_at": run.created_at.isoformat(),
            }
            for run in runs
        ],
    }


@app.post("/api/approvals/{approval_id}/decide")
def decide_approval(
    approval_id: int,
    payload: ApprovalDecisionRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    approval = (
        db.query(PendingApproval)
        .filter(PendingApproval.id == approval_id, PendingApproval.user_id == payload.user_id)
        .first()
    )
    if not approval:
        raise HTTPException(status_code=404, detail="Pending approval not found.")
    if approval.status != "pending":
        raise HTTPException(status_code=409, detail=f"Approval already resolved as '{approval.status}'.")

    if payload.decision == "reject":
        approval.status = "rejected"
        approval.execution_result = "Rejected by user"
        approval.resolved_at = datetime.now(timezone.utc)
        db.commit()
        return {"status": "rejected", "approval_id": approval.id}

    result = execute_approved_action(
        db=db,
        approval=approval,
        override_start_time=payload.override_start_time,
        override_end_time=payload.override_end_time,
    )
    return {"approval_id": approval.id, **result}


@app.post("/api/tasks")
def create_task(payload: CreateTaskRequest, db: Session = Depends(get_db)) -> dict[str, Any]:
    _ensure_user(db, payload.user_id)
    task = TaskItem(
        user_id=payload.user_id,
        title=payload.title,
        description=payload.description,
        priority=payload.priority,
        status="pending",
        due_at=payload.due_at,
        source_app="manual",
    )
    db.add(task)
    db.commit()
    db.refresh(task)
    return {
        "id": task.id,
        "title": task.title,
        "priority": task.priority,
        "status": task.status,
    }


@app.patch("/api/tasks/{task_id}")
def update_task(task_id: int, payload: UpdateTaskRequest, db: Session = Depends(get_db)) -> dict[str, Any]:
    task = db.query(TaskItem).filter(TaskItem.id == task_id, TaskItem.user_id == payload.user_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="Task not found.")
    if payload.status:
        task.status = payload.status
    if payload.priority:
        task.priority = payload.priority
    if payload.title:
        task.title = payload.title
    db.commit()
    db.refresh(task)
    return {"id": task.id, "status": task.status, "priority": task.priority, "title": task.title}


@app.delete("/api/tasks/{task_id}")
def delete_task(task_id: int, user_id: str = Query("demo-user"), db: Session = Depends(get_db)) -> dict[str, Any]:
    task = db.query(TaskItem).filter(TaskItem.id == task_id, TaskItem.user_id == user_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="Task not found.")
    db.delete(task)
    db.commit()
    return {"deleted": True, "id": task_id}


@app.post("/api/events")
def create_event(payload: CreateEventRequest, db: Session = Depends(get_db)) -> dict[str, Any]:
    _ensure_user(db, payload.user_id)
    if payload.end_time <= payload.start_time:
        raise HTTPException(status_code=400, detail="Event end_time must be after start_time.")
    ev = ScheduleEvent(
        user_id=payload.user_id,
        title=payload.title,
        start_time=payload.start_time,
        end_time=payload.end_time,
        location=payload.location,
        source_app="local_calendar",
    )
    db.add(ev)
    db.commit()
    db.refresh(ev)
    return {"id": ev.id, "title": ev.title}


@app.post("/api/reminders")
def create_reminder(payload: CreateReminderRequest, db: Session = Depends(get_db)) -> dict[str, Any]:
    _ensure_user(db, payload.user_id)
    rem = ReminderItem(
        user_id=payload.user_id,
        title=payload.title,
        remind_at=payload.remind_at,
        status="scheduled",
        channel=payload.channel,
    )
    db.add(rem)
    db.commit()
    db.refresh(rem)
    return {"id": rem.id, "title": rem.title, "remind_at": rem.remind_at.isoformat()}


@app.get("/api/integrations/google/auth-url")
def get_google_auth_url(
    user_id: str = Query("demo-user"),
    return_url: str = Query(""),
) -> dict[str, Any]:
    try:
        url = build_google_auth_url(user_id=user_id, return_url=return_url)
        return {"auth_url": url}
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.get("/api/integrations/google/callback", response_class=HTMLResponse)
async def google_oauth_callback(
    code: str = Query(...),
    state: str = Query(...),
    db: Session = Depends(get_db),
) -> HTMLResponse:
    try:
        state_data = verify_oauth_state(state)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    user_id = state_data["uid"]
    conn = await exchange_code_and_store(db=db, code=code, user_id=user_id)
    sync_google_workspace_to_db(db=db, user_id=user_id)

    import html
    safe_email = html.escape(conn.connected_email or "connected")

    return HTMLResponse(
        content=f"""<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Google Workspace Connected</title>
    <style>
      body {{ font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #f8fafc; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; }}
      .card {{ max-width: 420px; background: #1e293b; border: 1px solid #334155; border-radius: 16px; padding: 28px; text-align: center; }}
      h1 {{ font-size: 20px; margin: 0 0 8px; }}
      p {{ color: #94a3b8; font-size: 14px; line-height: 1.5; }}
      .btn {{ display: inline-block; margin-top: 18px; padding: 12px 20px; border-radius: 10px; background: #2563eb; color: #fff; text-decoration: none; font-weight: 600; font-size: 14px; }}
    </style>
  </head>
  <body>
    <div class="card">
      <h1>Google Workspace Connected</h1>
      <p>Account <strong>{safe_email}</strong> is now authorized for Calendar, Tasks, and Gmail read-sync. Return to your mobile app and tap Sync.</p>
      <a class="btn" href="taskagent://oauth-complete">Return to Mobile App</a>
    </div>
  </body>
</html>"""
    )


@app.post("/api/integrations/google/sync")
def sync_google(user_id: str = Query("demo-user"), db: Session = Depends(get_db)) -> dict[str, Any]:
    _ensure_user(db, user_id)
    return sync_google_workspace_to_db(db=db, user_id=user_id)


@app.post("/api/integrations/google/disconnect")
def disconnect_google(user_id: str = Query("demo-user"), db: Session = Depends(get_db)) -> dict[str, Any]:
    deleted = (
        db.query(OAuthConnection)
        .filter(OAuthConnection.user_id == user_id, OAuthConnection.provider == "google")
        .delete()
    )
    db.commit()
    invalidate_google_context_cache(user_id)
    return {"disconnected": bool(deleted)}
