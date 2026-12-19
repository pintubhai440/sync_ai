import json
import re
from datetime import datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy.orm import Session

from app.models import PendingApproval, ScheduleEvent, User
from app.schemas import (
    AssistantAnalyzeRequest,
    AssistantAnalyzeResponse,
    AssistantCommitRequest,
    ConflictDetail,
    ExtractedEventPayload,
    SuggestedSlot,
)
from app.services.gemini_client import GeminiNotConfiguredError, generate_structured_json
from app.services.google_workspace import (
    create_google_calendar_event,
    fetch_live_google_context,
    invalidate_google_context_cache,
)


def _safe_tz(tz_name: str) -> ZoneInfo:
    try:
        return ZoneInfo(tz_name or "Asia/Kolkata")
    except Exception:
        return ZoneInfo("Asia/Kolkata")


def _parse_iso(raw: str | None, tz: ZoneInfo) -> datetime | None:
    if not raw:
        return None
    try:
        dt = datetime.fromisoformat(raw.strip().replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=tz)
        return dt
    except ValueError:
        return None


def _ensure_user(db: Session, user_id: str, tz_name: str) -> User:
    user = db.get(User, user_id)
    if user:
        return user
    user = User(
        id=user_id,
        email=f"{user_id}@syncai.app",
        name="Sync AI User",
        timezone_name=tz_name or "Asia/Kolkata",
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def _deterministic_extract(raw_text: str, now_local: datetime, tz: ZoneInfo) -> ExtractedEventPayload:
    text = " ".join(raw_text.strip().split())
    lower = text.lower()

    # Determine target date
    target_date = now_local.date()
    if "day after tomorrow" in lower:
        target_date = (now_local + timedelta(days=2)).date()
    elif "tomorrow" in lower or "tmrw" in lower or "kal" in lower:
        target_date = (now_local + timedelta(days=1)).date()

    # Determine time (e.g., 10:40 AM, 10:40, 11 AM, 18:30)
    hour = 10
    minute = 0
    time_match = re.search(r"\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b", lower)
    if time_match:
        hour = int(time_match.group(1))
        minute = int(time_match.group(2) or "0")
        meridiem = time_match.group(3)
        if meridiem == "pm" and hour != 12:
            hour += 12
        elif meridiem == "am" and hour == 12:
            hour = 0
    else:
        match_24 = re.search(r"\b(\d{1,2}):(\d{2})\b", lower)
        if match_24:
            hour = min(23, int(match_24.group(1)))
            minute = min(59, int(match_24.group(2)))
        else:
            # Default +1 hour if no explicit clock found
            fallback_dt = now_local + timedelta(hours=1)
            hour, minute = fallback_dt.hour, 0

    start_local = datetime(
        target_date.year, target_date.month, target_date.day, hour, minute, tzinfo=tz
    )
    end_local = start_local + timedelta(hours=1)

    # Extract venue (handles "at the venue", "at <Place>", "in <Place>", "venue: <Place>")
    venue = ""
    venue_match = re.search(
        r"\b(?:at|in|venue\s*:)\s+(?:the\s+)?([a-zA-Z0-9][a-zA-Z0-9 ,'-]{1,40}?)(?=\s+(?:tomorrow|today|tmrw|on|at\s+\d|\d{1,2}(?::\d{2})?\s*(?:am|pm))|$)",
        text,
        re.IGNORECASE,
    )
    if venue_match:
        candidate = venue_match.group(1).strip(" .,")
        if not re.match(r"^\d{1,2}(:\d{2})?\s*(am|pm)?$", candidate, re.IGNORECASE):
            venue = candidate.title() if candidate.lower() == "venue" else candidate

    # Clean title
    cleaned_title = re.sub(
        r"\b(?:tomorrow|today|tmrw|day after tomorrow)\b|\b(?:at\s+)?\d{1,2}(?::\d{2})?\s*(?:am|pm)\b",
        "",
        text,
        flags=re.IGNORECASE,
    )
    cleaned_title = re.sub(r"\s+", " ", cleaned_title).strip(" .,-:")
    if not cleaned_title or cleaned_title.lower().startswith("meet at"):
        title = "Meeting" if not venue or venue.lower() == "venue" else f"Meeting at {venue}"
    else:
        title = cleaned_title[:120]

    return ExtractedEventPayload(
        title=title,
        date=target_date.isoformat(),
        start_time=start_local.isoformat(),
        end_time=end_local.isoformat(),
        venue=venue,
        confidence=0.82,
    )


def extract_schedule_from_text(
    raw_text: str,
    current_timestamp: str | None,
    tz_name: str,
) -> ExtractedEventPayload:
    tz = _safe_tz(tz_name)
    now_local = _parse_iso(current_timestamp, tz) or datetime.now(tz)
    now_local = now_local.astimezone(tz)

    system_instruction = (
        "You are the Sync AI Extraction Agent. Parse screen message text into one calendar event JSON.\n"
        "Return strict JSON with keys:\n"
        '- "title": short crisp event title\n'
        '- "date": YYYY-MM-DD resolved against current_timestamp\n'
        '- "start_time": ISO-8601 datetime with timezone offset\n'
        '- "end_time": ISO-8601 datetime with timezone offset (default 60 min after start_time)\n'
        '- "venue": string (or empty string if none)\n'
        '- "confidence": number 0.0 to 1.0'
    )
    prompt = json.dumps(
        {
            "current_timestamp": now_local.isoformat(),
            "timezone": str(tz),
            "screen_text": raw_text[:2000],
        },
        ensure_ascii=False,
    )

    try:
        parsed = generate_structured_json(system_instruction, prompt, fast_mode=True)
        start_dt = _parse_iso(parsed.get("start_time"), tz)
        end_dt = _parse_iso(parsed.get("end_time"), tz)
        if start_dt:
            if not end_dt or end_dt <= start_dt:
                end_dt = start_dt + timedelta(hours=1)
            return ExtractedEventPayload(
                title=str(parsed.get("title") or "Meeting")[:120],
                date=str(parsed.get("date") or start_dt.date().isoformat()),
                start_time=start_dt.isoformat(),
                end_time=end_dt.isoformat(),
                venue=str(parsed.get("venue") or "")[:120],
                confidence=float(parsed.get("confidence") or 0.9),
            )
    except (GeminiNotConfiguredError, Exception):
        pass

    return _deterministic_extract(raw_text, now_local, tz)


def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _find_free_slot(
    busy_windows: list[tuple[datetime, datetime]],
    after_dt: datetime,
    duration: timedelta,
    tz: ZoneInfo,
) -> SuggestedSlot:
    candidate_start = after_dt
    for b_start, b_end in sorted(busy_windows, key=lambda x: x[0]):
        candidate_end = candidate_start + duration
        if b_start < candidate_end and b_end > candidate_start:
            if b_end > candidate_start:
                candidate_start = b_end
    candidate_end = candidate_start + duration
    local_start = candidate_start.astimezone(tz)
    local_end = candidate_end.astimezone(tz)
    return SuggestedSlot(
        start_time=local_start.isoformat(),
        end_time=local_end.isoformat(),
        label=f"{local_start.strftime('%I:%M %p').lstrip('0')} – {local_end.strftime('%I:%M %p').lstrip('0')}",
    )


def recompute_user_conflicts(db: Session, user_id: str) -> None:
    events = (
        db.query(ScheduleEvent)
        .filter(ScheduleEvent.user_id == user_id, ScheduleEvent.status != "cancelled")
        .order_by(ScheduleEvent.start_time.asc())
        .all()
    )
    changed = False
    for idx, ev in enumerate(events):
        s_a = _as_utc(ev.start_time)
        e_a = _as_utc(ev.end_time)
        reason = ""
        for jdx, other in enumerate(events):
            if idx == jdx:
                continue
            s_b = _as_utc(other.start_time)
            e_b = _as_utc(other.end_time)
            if s_a < e_b and e_a > s_b:
                reason = f"Overlaps with '{other.title}' ({other.start_time.strftime('%H:%M')}–{other.end_time.strftime('%H:%M')})"
                break
        has_c = bool(reason)
        if ev.has_conflict != has_c or ev.conflict_reason != reason:
            ev.has_conflict = has_c
            ev.conflict_reason = reason
            changed = True
    if changed:
        db.commit()


def analyze_screen_text(db: Session, req: AssistantAnalyzeRequest) -> AssistantAnalyzeResponse:
    tz = _safe_tz(req.timezone)
    _ensure_user(db, req.user_id, req.timezone)

    extracted = extract_schedule_from_text(req.raw_text, req.current_timestamp, req.timezone)
    new_start = _parse_iso(extracted.start_time, tz) or datetime.now(tz)
    new_end = _parse_iso(extracted.end_time, tz) or (new_start + timedelta(hours=1))
    new_start_utc = _as_utc(new_start)
    new_end_utc = _as_utc(new_end)
    duration = max(timedelta(minutes=15), new_end_utc - new_start_utc)

    existing_events = (
        db.query(ScheduleEvent)
        .filter(ScheduleEvent.user_id == req.user_id, ScheduleEvent.status != "cancelled")
        .order_by(ScheduleEvent.start_time.asc())
        .all()
    )

    busy_windows: list[tuple[datetime, datetime]] = [
        (_as_utc(ev.start_time), _as_utc(ev.end_time)) for ev in existing_events
    ]

    conflicting_db_event: ScheduleEvent | None = None
    for ev in existing_events:
        if _as_utc(ev.start_time) < new_end_utc and _as_utc(ev.end_time) > new_start_utc:
            conflicting_db_event = ev
            break

    # Also inspect live Google Calendar if connected (safe offline/test fallback)
    google_conflict: ConflictDetail | None = None
    if conflicting_db_event is None:
        try:
            g_ctx = fetch_live_google_context(db, req.user_id)
            for g_ev in g_ctx.get("calendar_events", []):
                if "error" in g_ev:
                    continue
                g_s = _parse_iso(g_ev.get("start_time") or g_ev.get("start"), tz)
                g_e = _parse_iso(g_ev.get("end_time") or g_ev.get("end"), tz)
                if g_s and g_e:
                    busy_windows.append((_as_utc(g_s), _as_utc(g_e)))
                    if _as_utc(g_s) < new_end_utc and _as_utc(g_e) > new_start_utc and not google_conflict:
                        local_gs = g_s.astimezone(tz)
                        google_conflict = ConflictDetail(
                            event_id=-1,
                            title=g_ev.get("title", "Google Calendar Event"),
                            start_time=local_gs.isoformat(),
                            end_time=g_e.astimezone(tz).isoformat(),
                            reason=f"Overlaps with '{g_ev.get('title', 'Google Calendar Event')}' at {local_gs.strftime('%I:%M %p').lstrip('0')}",
                        )
        except Exception:
            pass

    conflict_detail: ConflictDetail | None = None
    suggested_slot: SuggestedSlot | None = None
    conflict_event_id: int | None = None
    conflict_warning = ""

    if conflicting_db_event is not None:
        c_start_local = _as_utc(conflicting_db_event.start_time).astimezone(tz)
        c_end_local = _as_utc(conflicting_db_event.end_time).astimezone(tz)
        reason = (
            f"Overlaps with '{conflicting_db_event.title}' at "
            f"{c_start_local.strftime('%I:%M %p').lstrip('0')}"
        )
        conflict_detail = ConflictDetail(
            event_id=conflicting_db_event.id,
            title=conflicting_db_event.title,
            start_time=c_start_local.isoformat(),
            end_time=c_end_local.isoformat(),
            reason=reason,
        )
        conflict_event_id = conflicting_db_event.id
        conflict_warning = reason
        suggested_slot = _find_free_slot(busy_windows, _as_utc(conflicting_db_event.end_time), duration, tz)
    elif google_conflict is not None:
        conflict_detail = google_conflict
        conflict_warning = google_conflict.reason
        g_end_utc = _as_utc(_parse_iso(google_conflict.end_time, tz) or new_end)
        suggested_slot = _find_free_slot(busy_windows, g_end_utc, duration, tz)

    payload_dict: dict[str, Any] = {
        "title": extracted.title,
        "date": extracted.date,
        "start_time": extracted.start_time,
        "end_time": extracted.end_time,
        "venue": extracted.venue,
        "location": extracted.venue,
        "confidence": extracted.confidence,
        "timezone": str(tz),
        "suggested_slot": suggested_slot.model_dump() if suggested_slot else None,
    }

    approval = PendingApproval(
        user_id=req.user_id,
        agent_name="Floating Assistant",
        action_type="create_calendar_event",
        summary=f"{extracted.title}" + (f" @ {extracted.venue}" if extracted.venue else ""),
        payload_json=json.dumps(payload_dict),
        raw_text=req.raw_text,
        conflict_event_id=conflict_event_id,
        conflict_warning=conflict_warning,
        priority="high" if conflict_detail else "medium",
        status="pending",
    )
    db.add(approval)
    db.commit()
    db.refresh(approval)

    prompt_message = (
        conflict_detail.reason
        if conflict_detail
        else "Do you want me to add this to your schedule?"
    )

    return AssistantAnalyzeResponse(
        approval_id=approval.id,
        status=approval.status,
        extracted_event=extracted,
        has_conflict=conflict_detail is not None,
        conflict=conflict_detail,
        suggested_slot=suggested_slot,
        prompt_message=prompt_message,
    )


def commit_assistant_proposal(db: Session, req: AssistantCommitRequest) -> dict[str, Any]:
    approval = db.get(PendingApproval, req.approval_id)
    if not approval:
        raise LookupError("Approval proposal not found.")
    if req.user_id and approval.user_id != req.user_id:
        raise LookupError("Approval proposal does not belong to user.")

    if req.action == "dismiss":
        approval.status = "rejected"
        approval.execution_result = "Dismissed by user from Floating Assistant"
        approval.resolved_at = datetime.now(timezone.utc)
        db.commit()
        return {
            "approval_id": approval.id,
            "status": approval.status,
            "action": req.action,
            "message": "Proposal dismissed.",
        }

    payload = json.loads(approval.payload_json or "{}")
    tz = _safe_tz(str(payload.get("timezone") or "Asia/Kolkata"))

    title = (req.modified_event.title if req.modified_event and req.modified_event.title else payload.get("title")) or approval.summary
    venue = (
        req.modified_event.venue
        if req.modified_event and req.modified_event.venue is not None
        else payload.get("venue", "")
    )

    raw_start = (
        req.modified_event.start_time
        if req.modified_event and req.modified_event.start_time
        else payload.get("start_time")
    )
    raw_end = (
        req.modified_event.end_time
        if req.modified_event and req.modified_event.end_time
        else payload.get("end_time")
    )

    start_dt = _parse_iso(raw_start, tz) or datetime.now(tz) + timedelta(hours=1)
    end_dt = _parse_iso(raw_end, tz) or (start_dt + timedelta(hours=1))
    if end_dt <= start_dt:
        end_dt = start_dt + timedelta(hours=1)

    if req.action == "reschedule_new":
        if not (req.modified_event and req.modified_event.start_time):
            slot = payload.get("suggested_slot")
            if isinstance(slot, dict) and slot.get("start_time") and slot.get("end_time"):
                start_dt = _parse_iso(slot["start_time"], tz) or start_dt
                end_dt = _parse_iso(slot["end_time"], tz) or end_dt

    postponed_event_id: int | None = None
    if req.action == "postpone_existing" and approval.conflict_event_id:
        conflict_ev = db.get(ScheduleEvent, approval.conflict_event_id)
        if conflict_ev and conflict_ev.user_id == approval.user_id:
            orig_duration = max(
                timedelta(minutes=30),
                _as_utc(conflict_ev.end_time) - _as_utc(conflict_ev.start_time),
            )
            conflict_ev.start_time = _as_utc(end_dt)
            conflict_ev.end_time = _as_utc(end_dt) + orig_duration
            conflict_ev.has_conflict = False
            conflict_ev.conflict_reason = ""
            conflict_ev.status = "rescheduled"
            postponed_event_id = conflict_ev.id

    external_id = None
    sync_note = "Saved to PostgreSQL schedule"
    try:
        external_id = create_google_calendar_event(
            db=db,
            user_id=approval.user_id,
            title=title,
            start_iso=start_dt.isoformat(),
            end_iso=end_dt.isoformat(),
            location=venue,
        )
        if external_id:
            sync_note = "Synced to Google Calendar & saved to PostgreSQL"
    except Exception:
        pass

    new_event = ScheduleEvent(
        user_id=approval.user_id,
        title=title,
        start_time=start_dt,
        end_time=end_dt,
        location=venue,
        source_app="google_calendar" if external_id else "floating_assistant",
        external_id=external_id,
        has_conflict=(req.action == "keep_both" and bool(approval.conflict_warning)),
        conflict_reason=approval.conflict_warning if req.action == "keep_both" else "",
        status="confirmed",
    )
    db.add(new_event)
    db.flush()

    approval.status = "approved"
    approval.execution_result = (
        f"Postponed existing event #{postponed_event_id} & scheduled '{title}' ({sync_note})"
        if postponed_event_id
        else f"Scheduled '{title}' ({sync_note})"
    )
    approval.resolved_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(new_event)

    recompute_user_conflicts(db, approval.user_id)
    invalidate_google_context_cache(approval.user_id)

    return {
        "approval_id": approval.id,
        "status": approval.status,
        "action": req.action,
        "event_id": new_event.id,
        "postponed_event_id": postponed_event_id,
        "message": approval.execution_result,
    }
