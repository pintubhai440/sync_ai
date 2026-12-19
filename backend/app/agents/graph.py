import json
import time
from datetime import datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

from langgraph.graph import END, StateGraph
from sqlalchemy.orm import Session

from app.agents.state import AgentState
from app.models import AgentRun, PendingApproval, ReminderItem, ScheduleEvent, TaskItem
from app.services.gemini_client import generate_structured_json
from app.services.google_workspace import fetch_live_google_context


def _safe_tz(tz_name: str) -> ZoneInfo:
    try:
        return ZoneInfo(tz_name or "Asia/Kolkata")
    except Exception:
        return ZoneInfo("Asia/Kolkata")


def _safe_tz_now(tz_name: str) -> datetime:
    return datetime.now(_safe_tz(tz_name))


def _parse_dt(raw: Any, tz: ZoneInfo) -> datetime | None:
    if not raw:
        return None
    text = str(raw).strip()
    try:
        if len(text) == 10 and text[4] == "-" and text[7] == "-":
            return datetime.fromisoformat(f"{text}T09:00:00").replace(tzinfo=tz)
        dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=tz)
        return dt.astimezone(tz)
    except ValueError:
        return None


def _check_overlap(start_a: datetime, end_a: datetime, start_b: datetime, end_b: datetime) -> bool:
    return start_a < end_b and end_a > start_b


def _normalize_iso(raw: str | None, tz: ZoneInfo, fallback_hours: int = 1) -> str:
    parsed = _parse_dt(raw, tz)
    if parsed is not None:
        return parsed.isoformat()
    return (datetime.now(tz) + timedelta(hours=fallback_hours)).isoformat()


def _detect_intent(instruction: str) -> str:
    lower = instruction.lower()
    if any(m in lower for m in ("gmail", "email", "mail", "inbox")):
        if not any(a in lower for a in ("add ", "create ", "schedule ", "book ", "remind", "set ")):
            return "email_query"
    mutation_markers = (
        "add ",
        "add\n",
        "create ",
        "schedule ",
        "book ",
        "set ",
        "remind",
        "reminder",
        "alarm",
        "yaad",
        "reschedule",
        "postpone",
        "move ",
        "cancel",
        "fix ",
        "jodo",
        "banao",
        "lagao",
        "karo",
        "krdo",
        "kar do",
    )
    if any(m in lower for m in mutation_markers):
        if any(q in lower for q in ("report", "kya hai", "what", "list", "show", "batao", "dikhao", "summary", "summarize", "check")):
            if not any(a in lower for a in ("add", "create", "schedule", "book", "remind", "set ", "reschedule", "postpone")):
                return "report"
        return "schedule_mutation"
    if any(m in lower for m in ("gmail", "email", "mail", "inbox", "message")):
        return "email_query"
    if any(m in lower for m in ("report", "schedule", "meeting", "agenda", "today", "aaj", "tomorrow", "kal", "task", "conflict", "kya", "batao", "show", "list", "summary", "summarize")):
        return "report"
    return "general_chat"


_EMAIL_STOPWORDS = {
    "gmail", "email", "emails", "mail", "inbox", "mere", "meri", "mera", "mujhe",
    "eska", "iska", "uska", "summary", "summarize", "summarise", "do", "karo", "krdo",
    "batao", "dikhao", "check", "find", "search", "about", "from", "with", "hai",
    "hain", "mein", "me", "ka", "ki", "ke", "ko", "aur", "and", "the", "my", "this",
    "that", "please", "recent", "latest", "today", "aaj", "give", "show", "tell",
}


def _extract_gmail_search_terms(instruction: str) -> str | None:
    words = []
    for raw in instruction.replace("&", " ").replace(",", " ").replace("?", " ").split():
        cleaned = raw.strip(".,!?:;\"'()[]{}")
        if len(cleaned) >= 3 and cleaned.lower() not in _EMAIL_STOPWORDS:
            words.append(cleaned)
    if not words:
        return None
    return " ".join(words[:5])


def build_task_coordination_graph(db: Session):
    """
    Conversational Multi-Agent LangGraph StateGraph:
    1. Coordinator Agent (intent classification & agent delegation)
    2. Information Retrieval Agent (PostgreSQL + Google Calendar, Tasks & Gmail)
    3. Scheduling & Conflict Agent (local-timezone overlap math + conversational Gemini reasoning)
    4 & 5. Task-Planning Agent + Reminder Agent (parallel validation & HITL approval staging)
    6. Coordinator Synthesis (unified conversational reply + unique spoken voice_summary)
    """

    def coordinator_node(state: AgentState) -> dict[str, Any]:
        t0 = time.perf_counter()
        lower = state["instruction"].lower()
        intent_type = _detect_intent(state["instruction"])

        agents = ["information_retrieval", "scheduling_conflict"]
        wants_reminder = any(
            kw in lower
            for kw in (
                "remind",
                "reminder",
                "alert",
                "notify",
                "notification",
                "ping",
                "alarm",
                "yaad",
            )
        )
        if intent_type == "schedule_mutation":
            agents.append("task_planning")
        if wants_reminder:
            agents.append("reminder")

        if intent_type == "email_query":
            plan_summary = "Retrieving Gmail inbox, calendar, and task context to summarize emails."
        elif intent_type == "report":
            plan_summary = "Retrieving today's meetings, tasks, and Gmail context for a schedule report."
        elif wants_reminder:
            plan_summary = "Coordinating schedule check, conflict validation, task/event staging, and reminder setup."
        elif intent_type == "schedule_mutation":
            plan_summary = "Coordinating conflict check and staging requested calendar/task actions for approval."
        else:
            plan_summary = "Analyzing user request with live calendar, task, and Gmail workspace context."

        elapsed = int((time.perf_counter() - t0) * 1000)

        return {
            "intent_type": intent_type,
            "coordinator_plan": plan_summary,
            "delegate_agents": agents,
            "trace": [
                {
                    "agent": "Coordinator Agent",
                    "status": "completed",
                    "duration_ms": elapsed,
                    "summary": plan_summary,
                    "details": {"intent_type": intent_type, "delegated_agents": agents},
                }
            ],
        }

    def info_retrieval_node(state: AgentState) -> dict[str, Any]:
        t0 = time.perf_counter()
        user_id = state["user_id"]

        db_events = (
            db.query(ScheduleEvent)
            .filter(ScheduleEvent.user_id == user_id, ScheduleEvent.status != "cancelled")
            .order_by(ScheduleEvent.start_time.asc())
            .limit(40)
            .all()
        )
        db_tasks = (
            db.query(TaskItem)
            .filter(TaskItem.user_id == user_id)
            .order_by(TaskItem.created_at.desc())
            .limit(30)
            .all()
        )
        db_reminders = (
            db.query(ReminderItem)
            .filter(ReminderItem.user_id == user_id)
            .order_by(ReminderItem.remind_at.asc())
            .limit(20)
            .all()
        )

        is_email_intent = state.get("intent_type") == "email_query"
        gmail_query = _extract_gmail_search_terms(state["instruction"]) if is_email_intent else None
        google_ctx = fetch_live_google_context(
            db,
            user_id,
            force_refresh=is_email_intent,
            gmail_query=gmail_query,
        )

        events_list = [
            {
                "id": ev.id,
                "title": ev.title,
                "start_time": ev.start_time.isoformat(),
                "end_time": ev.end_time.isoformat(),
                "location": ev.location,
                "source_app": ev.source_app,
            }
            for ev in db_events
        ]

        known_event_ext_ids = {ev.external_id for ev in db_events if ev.external_id}
        for gev in google_ctx.get("calendar_events", []):
            if "error" not in gev and gev.get("external_id") not in known_event_ext_ids:
                events_list.append(gev)

        tasks_list = [
            {
                "id": t.id,
                "title": t.title,
                "priority": t.priority,
                "status": t.status,
                "due_at": t.due_at.isoformat() if t.due_at else None,
                "source_app": t.source_app,
            }
            for t in db_tasks
        ]

        known_task_ext_ids = {t.external_id for t in db_tasks if t.external_id}
        for gt in google_ctx.get("google_tasks", []):
            if "error" not in gt and gt.get("external_id") not in known_task_ext_ids:
                tasks_list.append(
                    {
                        "id": None,
                        "title": gt.get("title", "Untitled Task"),
                        "priority": "medium",
                        "status": gt.get("status", "pending"),
                        "due_at": gt.get("due"),
                        "source_app": "google_tasks",
                    }
                )

        reminders_list = [
            {
                "id": r.id,
                "title": r.title,
                "remind_at": r.remind_at.isoformat(),
                "status": r.status,
            }
            for r in db_reminders
        ]
        gmail_list = google_ctx.get("gmail_highlights", [])
        valid_emails = [em for em in gmail_list if "error" not in em]
        gmail_error = str(google_ctx.get("gmail_error") or "")
        gmail_scope_ok = bool(google_ctx.get("gmail_scope_ok", False))

        gmail_trace_note = f"{len(valid_emails)} Gmail message(s)"
        if gmail_error:
            gmail_trace_note = f"{len(valid_emails)} Gmail message(s) ({gmail_error[:110]})"

        elapsed = int((time.perf_counter() - t0) * 1000)
        return {
            "retrieved_events": events_list,
            "retrieved_tasks": tasks_list,
            "retrieved_reminders": reminders_list,
            "gmail_highlights": gmail_list,
            "google_connected": google_ctx["connected"],
            "gmail_scope_ok": gmail_scope_ok,
            "gmail_error": gmail_error,
            "trace": [
                {
                    "agent": "Information Retrieval Agent",
                    "status": "completed",
                    "duration_ms": elapsed,
                    "summary": (
                        f"Retrieved {len(events_list)} events, {len(tasks_list)} tasks, "
                        f"{len(reminders_list)} reminders, and {gmail_trace_note}."
                    ),
                    "details": {
                        "google_connected": google_ctx["connected"],
                        "gmail_scope_ok": gmail_scope_ok,
                        "gmail_error": gmail_error or None,
                    },
                }
            ],
        }

    def scheduling_conflict_node(state: AgentState) -> dict[str, Any]:
        t0 = time.perf_counter()
        tz = _safe_tz(state["timezone_name"])
        now_local = _safe_tz_now(state["timezone_name"])
        today_date = now_local.date()

        parsed_events: list[tuple[dict[str, Any], datetime, datetime]] = []
        for ev in state.get("retrieved_events", []):
            s_dt = _parse_dt(ev.get("start_time"), tz)
            e_dt = _parse_dt(ev.get("end_time"), tz)
            if s_dt and e_dt:
                parsed_events.append((ev, s_dt, e_dt))

        parsed_events.sort(key=lambda item: item[1])

        deterministic_conflicts: list[dict[str, Any]] = []
        for i in range(len(parsed_events)):
            for j in range(i + 1, len(parsed_events)):
                ev_a, sa, ea = parsed_events[i]
                ev_b, sb, eb = parsed_events[j]
                if _check_overlap(sa, ea, sb, eb):
                    deterministic_conflicts.append(
                        {
                            "date": sa.date().isoformat(),
                            "event_a": ev_a["title"],
                            "event_b": ev_b["title"],
                            "reason": (
                                f"Overlapping time on {sa.strftime('%b %d')} between "
                                f"'{ev_a['title']}' ({sa.strftime('%I:%M %p').lstrip('0')}) and "
                                f"'{ev_b['title']}' ({sb.strftime('%I:%M %p').lstrip('0')})."
                            ),
                        }
                    )

        def _fmt_ev(ev: dict[str, Any], s_dt: datetime, e_dt: datetime) -> dict[str, Any]:
            return {
                "title": ev.get("title"),
                "date": s_dt.date().isoformat(),
                "start_local": s_dt.strftime("%I:%M %p").lstrip("0"),
                "end_local": e_dt.strftime("%I:%M %p").lstrip("0"),
                "start_iso": s_dt.isoformat(),
                "end_iso": e_dt.isoformat(),
                "location": ev.get("location", ""),
                "source": ev.get("source_app", "calendar"),
            }

        today_events = [
            _fmt_ev(ev, s_dt, e_dt)
            for ev, s_dt, e_dt in parsed_events
            if s_dt.date() == today_date
        ]
        upcoming_events = [
            _fmt_ev(ev, s_dt, e_dt)
            for ev, s_dt, e_dt in parsed_events
            if s_dt.date() >= today_date
        ][:20]
        if not upcoming_events:
            upcoming_events = [_fmt_ev(ev, s_dt, e_dt) for ev, s_dt, e_dt in parsed_events[-10:]]

        compact_tasks = [
            {
                "title": t.get("title"),
                "priority": t.get("priority"),
                "status": t.get("status"),
                "due": t.get("due_at"),
            }
            for t in state["retrieved_tasks"][:12]
        ]
        compact_reminders = [
            {
                "title": r.get("title"),
                "remind_at": _parse_dt(r.get("remind_at"), tz).strftime("%Y-%m-%d %I:%M %p")
                if _parse_dt(r.get("remind_at"), tz)
                else r.get("remind_at"),
                "status": r.get("status"),
            }
            for r in state["retrieved_reminders"][:8]
        ]
        compact_emails = [
            {
                "subject": em.get("subject", ""),
                "from": em.get("from", ""),
                "date": em.get("date", ""),
                "snippet": str(em.get("snippet", ""))[:220],
                "body_preview": str(em.get("body_preview") or em.get("snippet") or "")[:600],
            }
            for em in state["gmail_highlights"][:12]
            if "error" not in em
        ]

        system_prompt = (
            "You are Sync AI, a smart conversational AI assistant for personal scheduling, tasks, and Gmail.\n"
            "Follow these rules strictly:\n"
            "1. Match the user's language (clear English, or Hinglish/Hindi if the user writes in Hinglish/Hindi).\n"
            "2. Answer the user's EXACT request directly in `assistant_reply` using the provided `today_events`, `upcoming_events`, `tasks`, `reminders`, and `emails` (Gmail).\n"
            "   - If the user asks for today's scheduled meetings report (e.g. 'aaj ka scheduled meeting ka report do'), list today's events clearly with exact local times and locations (or clearly say no meetings are scheduled today). Mention pending tasks if helpful.\n"
            "   - If the user asks about Gmail / emails: check `gmail_error` first. If `gmail_error` is non-empty, tell the user the exact diagnostic issue clearly (for example, missing Gmail permission or expired token -> tap Disconnect and Connect Google Account again in Settings). If `google_connected` is false, tell them to connect Google in Settings. Otherwise search `emails` (both `subject` and `body_preview`) carefully and summarize matching emails with clear dates, times, senders, and key details!\n"
            "3. `proposed_actions` and `proposed_reminders`: ONLY populate these when the user explicitly asks to add, schedule, create, or set a meeting, task, or reminder. You may stage up to 6 `proposed_actions` (so multi-meeting requests like adding 2-5 meetings work in one turn) and up to 4 `proposed_reminders`. If the user only asked a question, report, or email check, return `[]` for both!\n"
            "4. `conflicts`: ONLY include conflicts relevant to the date/timeframe the user asked about or the new meetings they are adding. Do NOT repeat unrelated future conflicts if the user only asked for today's report or Gmail summary.\n"
            "5. `voice_summary`: Write a natural, conversational 1-2 sentence spoken response that directly answers THIS specific question (e.g., 'Today you have 2 meetings: ...' or 'I staged 2 meetings for tomorrow at 10 AM and 4 PM.'). NEVER repeat generic boilerplate.\n\n"
            "Return strict JSON:\n"
            "{\n"
            '  "assistant_reply": "Helpful multi-line conversational answer",\n'
            '  "voice_summary": "Unique natural 1-2 sentence TTS answer for this exact query",\n'
            '  "conflicts": [{"title": "...", "severity": "high|medium|low", "reason": "...", "resolution": "..."}],\n'
            '  "suggested_schedule": [{"title": "...", "start_time": "ISO-8601", "end_time": "ISO-8601", "priority": "high|medium|low", "notes": "..."}],\n'
            '  "proposed_actions": [{"action_type": "create_calendar_event|create_task", "summary": "...", "priority": "high|medium|low", "conflict_warning": "", "payload": {"title": "...", "description": "...", "start_time": "ISO-8601", "end_time": "ISO-8601", "location": "", "priority": "high|medium|low", "due_at": null}}],\n'
            '  "proposed_reminders": [{"title": "...", "remind_at": "ISO-8601", "priority": "high|medium|low", "channel": "mobile_push"}]\n'
            "}"
        )

        prompt = json.dumps(
            {
                "now_local": now_local.isoformat(),
                "today_date": today_date.isoformat(),
                "weekday": now_local.strftime("%A"),
                "tz": state["timezone_name"],
                "intent_type": state.get("intent_type", "general_chat"),
                "google_connected": state.get("google_connected", False),
                "gmail_scope_ok": state.get("gmail_scope_ok", False),
                "gmail_error": state.get("gmail_error", ""),
                "recent_chat": state.get("chat_history", [])[-6:],
                "request": state["instruction"],
                "today_events": today_events,
                "upcoming_events": upcoming_events,
                "tasks": compact_tasks,
                "reminders": compact_reminders,
                "emails": compact_emails,
                "detected_overlaps": deterministic_conflicts[:6],
            },
            default=str,
            ensure_ascii=False,
        )
        result = generate_structured_json(system_prompt, prompt, fast_mode=True)
        conflicts = result.get("conflicts", [])
        suggested_schedule = result.get("suggested_schedule", [])
        planned_actions = result.get("proposed_actions", [])
        planned_reminders = result.get("proposed_reminders", [])
        llm_reply = str(result.get("assistant_reply") or "").strip()
        llm_voice = str(result.get("voice_summary") or "").strip()

        elapsed = int((time.perf_counter() - t0) * 1000)
        return {
            "conflicts_detected": conflicts,
            "suggested_schedule": suggested_schedule,
            "planned_actions_raw": planned_actions,
            "planned_reminders_raw": planned_reminders,
            "llm_reply": llm_reply,
            "llm_voice_summary": llm_voice,
            "trace": [
                {
                    "agent": "Scheduling & Conflict Agent",
                    "status": "completed",
                    "duration_ms": elapsed,
                    "summary": (
                        f"Analyzed {len(today_events)} event(s) today, {len(upcoming_events)} upcoming, "
                        f"and {len(compact_emails)} email(s); flagged {len(conflicts)} relevant conflict(s)."
                    ),
                    "details": {"conflicts": conflicts},
                }
            ],
        }

    def task_planning_node(state: AgentState) -> dict[str, Any]:
        t0 = time.perf_counter()
        tz = _safe_tz(state["timezone_name"])
        raw_actions = state.get("planned_actions_raw", [])

        if not raw_actions:
            return {
                "proposed_approvals": [],
                "trace": [
                    {
                        "agent": "Task-Planning Agent",
                        "status": "skipped",
                        "duration_ms": int((time.perf_counter() - t0) * 1000),
                        "summary": "Conversational/report request — no new calendar or task mutations staged.",
                        "details": {},
                    }
                ],
            }

        existing_windows: list[tuple[str, datetime, datetime]] = []
        for ev in state.get("retrieved_events", []):
            s_dt = _parse_dt(ev.get("start_time"), tz)
            e_dt = _parse_dt(ev.get("end_time"), tz)
            if s_dt and e_dt:
                existing_windows.append((str(ev.get("title", "Event")), s_dt, e_dt))

        proposals: list[dict[str, Any]] = []
        for item in raw_actions[:6]:
            payload = dict(item.get("payload") or {})
            action_type = item.get("action_type", "create_task")
            specific_warn = str(item.get("conflict_warning") or "").strip()

            if action_type == "create_calendar_event":
                start_iso = _normalize_iso(payload.get("start_time"), tz, fallback_hours=2)
                end_iso = _normalize_iso(payload.get("end_time"), tz, fallback_hours=3)
                s_dt = _parse_dt(start_iso, tz)
                e_dt = _parse_dt(end_iso, tz)
                if s_dt and e_dt and e_dt <= s_dt:
                    e_dt = s_dt + timedelta(minutes=45)
                    end_iso = e_dt.isoformat()
                payload["start_time"] = start_iso
                payload["end_time"] = end_iso

                if not specific_warn and s_dt and e_dt:
                    for ex_title, ex_s, ex_e in existing_windows:
                        if _check_overlap(s_dt, e_dt, ex_s, ex_e):
                            specific_warn = (
                                f"Overlaps with '{ex_title}' "
                                f"({ex_s.strftime('%I:%M %p').lstrip('0')}–{ex_e.strftime('%I:%M %p').lstrip('0')})"
                            )
                            break

            proposals.append(
                {
                    "agent_name": "Task-Planning Agent",
                    "action_type": action_type,
                    "summary": item.get("summary") or payload.get("title") or "Proposed Action",
                    "priority": item.get("priority", "medium"),
                    "conflict_warning": specific_warn,
                    "payload": payload,
                }
            )

        elapsed = int((time.perf_counter() - t0) * 1000)
        return {
            "proposed_approvals": proposals,
            "trace": [
                {
                    "agent": "Task-Planning Agent",
                    "status": "completed",
                    "duration_ms": elapsed,
                    "summary": f"Validated and staged {len(proposals)} task/event proposal(s) awaiting user approval.",
                    "details": {"proposal_count": len(proposals)},
                }
            ],
        }

    def reminder_node(state: AgentState) -> dict[str, Any]:
        t0 = time.perf_counter()
        tz = _safe_tz(state["timezone_name"])
        raw_reminders = state.get("planned_reminders_raw", [])
        if not raw_reminders:
            return {
                "proposed_approvals": [],
                "trace": [
                    {
                        "agent": "Reminder Agent",
                        "status": "skipped",
                        "duration_ms": int((time.perf_counter() - t0) * 1000),
                        "summary": "No reminder requested.",
                        "details": {},
                    }
                ],
            }

        proposals = [
            {
                "agent_name": "Reminder Agent",
                "action_type": "create_reminder",
                "summary": f"Reminder: {rem.get('title', 'Follow-up')}",
                "priority": rem.get("priority", "medium"),
                "conflict_warning": "",
                "payload": {
                    "title": rem.get("title", "Follow-up reminder"),
                    "remind_at": _normalize_iso(rem.get("remind_at"), tz, fallback_hours=1),
                    "channel": rem.get("channel", "mobile_push"),
                },
            }
            for rem in raw_reminders[:4]
        ]

        elapsed = int((time.perf_counter() - t0) * 1000)
        return {
            "proposed_approvals": proposals,
            "trace": [
                {
                    "agent": "Reminder Agent",
                    "status": "completed",
                    "duration_ms": elapsed,
                    "summary": f"Staged {len(proposals)} mobile push reminder(s) for approval.",
                    "details": {"reminder_count": len(proposals)},
                }
            ],
        }

    def synthesizer_node(state: AgentState) -> dict[str, Any]:
        t0 = time.perf_counter()
        approvals = state.get("proposed_approvals", [])
        llm_reply = (state.get("llm_reply") or "").strip()
        llm_voice = (state.get("llm_voice_summary") or "").strip()

        if llm_reply:
            assistant_reply = llm_reply
        else:
            tz = _safe_tz(state["timezone_name"])
            now_local = _safe_tz_now(state["timezone_name"])
            today_events = [
                ev
                for ev in state.get("retrieved_events", [])
                if (_parse_dt(ev.get("start_time"), tz) or now_local).date() == now_local.date()
            ]
            if approvals:
                assistant_reply = f"I staged {len(approvals)} action(s) in Pending Approvals for your confirmation."
            elif today_events:
                titles = ", ".join(ev.get("title", "Meeting") for ev in today_events[:4])
                assistant_reply = f"You have {len(today_events)} event(s) today: {titles}."
            else:
                assistant_reply = "Your schedule is clear right now with no events today."

        if llm_voice:
            voice_summary = llm_voice
        else:
            first_sentence = assistant_reply.split("\n")[0].strip()
            voice_summary = first_sentence[:220]

        elapsed = int((time.perf_counter() - t0) * 1000)
        return {
            "assistant_reply": assistant_reply,
            "voice_summary": voice_summary,
            "trace": [
                {
                    "agent": "Coordinator Synthesis",
                    "status": "completed",
                    "duration_ms": elapsed,
                    "summary": "Compiled conversational response and unique spoken summary.",
                    "details": {"pending_approvals": len(approvals)},
                }
            ],
        }

    workflow = StateGraph(AgentState)
    workflow.add_node("coordinator", coordinator_node)
    workflow.add_node("information_retrieval", info_retrieval_node)
    workflow.add_node("scheduling_conflict", scheduling_conflict_node)
    workflow.add_node("task_planning", task_planning_node)
    workflow.add_node("reminder", reminder_node)
    workflow.add_node("synthesizer", synthesizer_node)

    workflow.set_entry_point("coordinator")
    workflow.add_edge("coordinator", "information_retrieval")
    workflow.add_edge("information_retrieval", "scheduling_conflict")
    workflow.add_edge("scheduling_conflict", "task_planning")
    workflow.add_edge("scheduling_conflict", "reminder")
    workflow.add_edge("task_planning", "synthesizer")
    workflow.add_edge("reminder", "synthesizer")
    workflow.add_edge("synthesizer", END)

    return workflow.compile()


def run_coordination_pipeline(
    db: Session,
    user_id: str,
    instruction: str,
    input_mode: str = "text",
    timezone_name: str = "Asia/Kolkata",
    chat_history: list[dict[str, str]] | None = None,
) -> dict[str, Any]:
    now_local = _safe_tz_now(timezone_name)
    initial_state: AgentState = {
        "user_id": user_id,
        "instruction": instruction,
        "input_mode": input_mode,
        "timezone_name": timezone_name,
        "current_time_iso": now_local.isoformat(),
        "chat_history": chat_history or [],
        "intent_type": "general_chat",
        "coordinator_plan": "",
        "delegate_agents": [],
        "retrieved_events": [],
        "retrieved_tasks": [],
        "retrieved_reminders": [],
        "gmail_highlights": [],
        "google_connected": False,
        "gmail_scope_ok": False,
        "gmail_error": "",
        "conflicts_detected": [],
        "suggested_schedule": [],
        "planned_actions_raw": [],
        "planned_reminders_raw": [],
        "llm_reply": "",
        "llm_voice_summary": "",
        "proposed_approvals": [],
        "trace": [],
        "assistant_reply": "",
        "voice_summary": "",
    }

    graph = build_task_coordination_graph(db)
    final_state = graph.invoke(initial_state)

    run_record = AgentRun(
        user_id=user_id,
        user_input=instruction,
        input_mode=input_mode,
        coordinator_plan=final_state.get("coordinator_plan", ""),
        trace_json=json.dumps(final_state.get("trace", [])),
        assistant_reply=final_state.get("assistant_reply", ""),
        status="completed",
    )
    db.add(run_record)
    db.flush()

    saved_approvals: list[dict[str, Any]] = []
    for prop in final_state.get("proposed_approvals", []):
        approval = PendingApproval(
            user_id=user_id,
            run_id=run_record.id,
            agent_name=prop["agent_name"],
            action_type=prop["action_type"],
            summary=prop["summary"][:250],
            payload_json=json.dumps(prop["payload"]),
            conflict_warning=prop.get("conflict_warning", ""),
            priority=prop.get("priority", "medium"),
            status="pending",
        )
        db.add(approval)
        db.flush()
        saved_approvals.append(
            {
                "id": approval.id,
                "agent_name": approval.agent_name,
                "action_type": approval.action_type,
                "summary": approval.summary,
                "payload": prop["payload"],
                "conflict_warning": approval.conflict_warning,
                "priority": approval.priority,
                "status": approval.status,
                "created_at": approval.created_at.isoformat(),
            }
        )

    db.commit()

    valid_emails = [
        em for em in final_state.get("gmail_highlights", []) if "error" not in em
    ][:8]

    return {
        "run_id": run_record.id,
        "assistant_reply": final_state.get("assistant_reply", ""),
        "voice_summary": final_state.get("voice_summary", ""),
        "coordinator_plan": final_state.get("coordinator_plan", ""),
        "conflicts_detected": final_state.get("conflicts_detected", []),
        "suggested_schedule": final_state.get("suggested_schedule", []),
        "pending_approvals": saved_approvals,
        "trace": final_state.get("trace", []),
        "google_connected": final_state.get("google_connected", False),
        "gmail_highlights": valid_emails,
    }
