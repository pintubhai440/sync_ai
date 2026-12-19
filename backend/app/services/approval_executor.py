import json
from datetime import datetime, timedelta, timezone
from sqlalchemy.orm import Session
from app.models import PendingApproval, ReminderItem, ScheduleEvent, TaskItem
from app.services.google_workspace import create_google_calendar_event, create_google_task


def _parse_iso(raw: str | None, fallback_hours: int = 1) -> datetime:
    if raw:
        try:
            dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return dt
        except ValueError:
            pass
    return datetime.now(timezone.utc) + timedelta(hours=fallback_hours)


def execute_approved_action(
    db: Session,
    approval: PendingApproval,
    override_start_time: str | None = None,
    override_end_time: str | None = None,
) -> dict:
    payload = json.loads(approval.payload_json)
    action_type = approval.action_type
    user_id = approval.user_id

    if action_type == "create_calendar_event":
        title = payload.get("title", approval.summary)
        start_dt = _parse_iso(override_start_time or payload.get("start_time"), fallback_hours=2)
        end_dt = _parse_iso(override_end_time or payload.get("end_time"), fallback_hours=3)
        if end_dt <= start_dt:
            end_dt = start_dt + timedelta(minutes=45)
        location = payload.get("location", "")

        external_id = None
        external_note = "Saved to PostgreSQL calendar"
        try:
            external_id = create_google_calendar_event(
                db=db,
                user_id=user_id,
                title=title,
                start_iso=start_dt.isoformat(),
                end_iso=end_dt.isoformat(),
                location=location,
            )
            if external_id:
                external_note = "Synced to Google Calendar & saved to PostgreSQL"
        except Exception as exc:
            external_note = f"Saved to PostgreSQL (Google Calendar sync skipped: {exc})"

        event = ScheduleEvent(
            user_id=user_id,
            title=title,
            start_time=start_dt,
            end_time=end_dt,
            location=location,
            source_app="google_calendar" if external_id else "local_calendar",
            external_id=external_id,
            has_conflict=bool(approval.conflict_warning),
            conflict_reason=approval.conflict_warning,
        )
        db.add(event)
        approval.status = "executed"
        approval.execution_result = external_note
        approval.resolved_at = datetime.now(timezone.utc)
        db.commit()
        return {"status": "executed", "message": external_note, "event_id": event.id}

    if action_type == "create_task":
        title = payload.get("title", approval.summary)
        description = payload.get("description", "")
        priority = payload.get("priority", approval.priority or "medium")
        due_dt = _parse_iso(payload.get("due_at"), fallback_hours=6) if payload.get("due_at") else None

        external_id = None
        external_note = "Saved task to PostgreSQL"
        try:
            external_id = create_google_task(db=db, user_id=user_id, title=title, notes=description)
            if external_id:
                external_note = "Synced to Google Tasks & saved to PostgreSQL"
        except Exception as exc:
            external_note = f"Saved to PostgreSQL (Google Tasks sync skipped: {exc})"

        task = TaskItem(
            user_id=user_id,
            title=title,
            description=description,
            priority=priority if priority in ("low", "medium", "high") else "medium",
            status="pending",
            due_at=due_dt,
            source_app="google_tasks" if external_id else "coordinator",
            external_id=external_id,
        )
        db.add(task)
        approval.status = "executed"
        approval.execution_result = external_note
        approval.resolved_at = datetime.now(timezone.utc)
        db.commit()
        return {"status": "executed", "message": external_note, "task_id": task.id}

    if action_type == "create_reminder":
        title = payload.get("title", approval.summary)
        remind_dt = _parse_iso(override_start_time or payload.get("remind_at"), fallback_hours=1)
        channel = payload.get("channel", "mobile_push")

        reminder = ReminderItem(
            user_id=user_id,
            title=title,
            remind_at=remind_dt,
            status="scheduled",
            channel=channel,
        )
        db.add(reminder)
        db.flush()

        approval.status = "executed"
        approval.execution_result = f"Reminder scheduled for {remind_dt.isoformat()}"
        approval.resolved_at = datetime.now(timezone.utc)
        db.commit()
        return {
            "status": "executed",
            "message": approval.execution_result,
            "reminder": {
                "id": reminder.id,
                "title": reminder.title,
                "remind_at": reminder.remind_at.isoformat(),
                "channel": reminder.channel,
            },
        }

    approval.status = "executed"
    approval.execution_result = "Action confirmed"
    approval.resolved_at = datetime.now(timezone.utc)
    db.commit()
    return {"status": "executed", "message": "Action confirmed"}
