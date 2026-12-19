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


def _safe_tz_now(tz_name: str) -> datetime:
    try:
        return datetime.now(ZoneInfo(tz_name))
    except Exception:
        return datetime.now(timezone.utc)


def _check_overlap(start_a: datetime, end_a: datetime, start_b: datetime, end_b: datetime) -> bool:
    return start_a < end_b and end_a > start_b


def _normalize_iso(raw: str | None, fallback_hours: int = 1) -> str:
    if raw:
        try:
            dt = datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return dt.isoformat()
        except ValueError:
            pass
    return (datetime.now(timezone.utc) + timedelta(hours=fallback_hours)).isoformat()


def build_task_coordination_graph(db: Session):
    """
    Ultra-fast, parallelized LangGraph StateGraph (max 1 Gemini call/run):
    1. Coordinator Agent (instant intent decomposition & delegation)
    2. Information Retrieval Agent (PostgreSQL + cached/parallel Google Workspace)
    3. Scheduling & Conflict Agent (overlap math + unified Gemini conflict/schedule/action reasoning)
    4 & 5. Task-Planning Agent + Reminder Agent (parallel validation & approval staging)
    6. Coordinator Synthesis (executive summary & TTS script)
    """

    def coordinator_node(state: AgentState) -> dict[str, Any]:
        t0 = time.perf_counter()
        lower = state["instruction"].lower()

        agents = ["information_retrieval"]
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
                "before",
                "prior",
            )
        )
        agents.extend(["scheduling_conflict", "task_planning"])
        if wants_reminder:
            agents.append("reminder")

        if wants_reminder:
            plan_summary = "Delegating retrieval, conflict detection, task/event staging, and mobile push reminder setup."
        else:
            plan_summary = "Delegating retrieval, schedule conflict analysis, and prioritized task/event staging."

        elapsed = int((time.perf_counter() - t0) * 1000)

        return {
            "coordinator_plan": plan_summary,
            "delegate_agents": agents,
            "trace": [
                {
                    "agent": "Coordinator Agent",
                    "status": "completed",
                    "duration_ms": elapsed,
                    "summary": plan_summary,
                    "details": {"delegated_agents": agents},
                }
            ],
        }

    def info_retrieval_node(state: AgentState) -> dict[str, Any]:
        t0 = time.perf_counter()
        user_id = state["user_id"]

        db_events = (
            db.query(ScheduleEvent)
            .filter(ScheduleEvent.user_id == user_id)
            .order_by(ScheduleEvent.start_time.asc())
            .limit(25)
            .all()
        )
        db_tasks = (
            db.query(TaskItem)
            .filter(TaskItem.user_id == user_id)
            .order_by(TaskItem.created_at.desc())
            .limit(25)
            .all()
        )
        db_reminders = (
            db.query(ReminderItem)
            .filter(ReminderItem.user_id == user_id)
            .order_by(ReminderItem.remind_at.asc())
            .limit(15)
            .all()
        )

        google_ctx = fetch_live_google_context(db, user_id)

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

        known_ext_ids = {ev.external_id for ev in db_events if ev.external_id}
        for gev in google_ctx.get("calendar_events", []):
            if "error" not in gev and gev.get("external_id") not in known_ext_ids:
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

        elapsed = int((time.perf_counter() - t0) * 1000)
        return {
            "retrieved_events": events_list,
            "retrieved_tasks": tasks_list,
            "retrieved_reminders": reminders_list,
            "gmail_highlights": gmail_list,
            "google_connected": google_ctx["connected"],
            "trace": [
                {
                    "agent": "Information Retrieval Agent",
                    "status": "completed",
                    "duration_ms": elapsed,
                    "summary": (
                        f"Retrieved {len(events_list)} events, {len(tasks_list)} tasks, "
                        f"{len(reminders_list)} reminders, and {len(gmail_list)} email highlights."
                    ),
                    "details": {"google_connected": google_ctx["connected"]},
                }
            ],
        }

    def scheduling_conflict_node(state: AgentState) -> dict[str, Any]:
        t0 = time.perf_counter()

        parsed_events: list[tuple[dict[str, Any], datetime, datetime]] = []
        deterministic_conflicts: list[dict[str, Any]] = []
        for ev in state.get("retrieved_events", []):
            try:
                s_raw = ev.get("start_time")
                e_raw = ev.get("end_time")
                if not s_raw or not e_raw:
                    continue
                if len(str(s_raw)) == 10:
                    s_dt = datetime.fromisoformat(f"{s_raw}T09:00:00+00:00")
                    e_dt = datetime.fromisoformat(f"{e_raw}T10:00:00+00:00")
                else:
                    s_dt = datetime.fromisoformat(str(s_raw).replace("Z", "+00:00"))
                    e_dt = datetime.fromisoformat(str(e_raw).replace("Z", "+00:00"))
                parsed_events.append((ev, s_dt, e_dt))
            except ValueError:
                continue

        for i in range(len(parsed_events)):
            for j in range(i + 1, len(parsed_events)):
                ev_a, sa, ea = parsed_events[i]
                ev_b, sb, eb = parsed_events[j]
                if _check_overlap(sa, ea, sb, eb):
                    deterministic_conflicts.append(
                        {
                            "event_a": ev_a["title"],
                            "event_b": ev_b["title"],
                            "reason": f"Overlapping time between '{ev_a['title']}' and '{ev_b['title']}'.",
                        }
                    )

        system_prompt = (
            "You are Sync AI's Scheduling, Conflict-Detection, and Action-Planning engine. "
            "Check the request against existing events, tasks, and emails. "
            "Detect overlaps, suggest priority schedule slots, propose up to 3 calendar/task actions, "
            "and propose up to 2 reminders ONLY if requested. Keep all text concise (<=15 words).\n\n"
            "Return strict JSON:\n"
            "{\n"
            '  "conflicts": [{"title": "...", "severity": "high|medium|low", "reason": "...", "resolution": "..."}],\n'
            '  "suggested_schedule": [{"title": "...", "start_time": "ISO-8601", "end_time": "ISO-8601", "priority": "high|medium|low", "notes": "..."}],\n'
            '  "proposed_actions": [{"action_type": "create_calendar_event|create_task", "summary": "...", "priority": "high|medium|low", "conflict_warning": "", "payload": {"title": "...", "description": "...", "start_time": "ISO-8601", "end_time": "ISO-8601", "location": "", "priority": "high|medium|low", "due_at": null}}],\n'
            '  "proposed_reminders": [{"title": "...", "remind_at": "ISO-8601", "priority": "high|medium|low", "channel": "mobile_push"}]\n'
            "}"
        )
        compact_events = [
            {
                "title": ev.get("title"),
                "start": ev.get("start_time"),
                "end": ev.get("end_time"),
                "loc": ev.get("location", ""),
            }
            for ev in state["retrieved_events"][:10]
        ]
        compact_tasks = [
            {
                "title": t.get("title"),
                "priority": t.get("priority"),
                "status": t.get("status"),
                "due": t.get("due_at"),
            }
            for t in state["retrieved_tasks"][:8]
        ]
        compact_emails = [
            {
                "subject": em.get("subject", ""),
                "date": em.get("date", ""),
                "snippet": str(em.get("snippet", ""))[:140],
            }
            for em in state["gmail_highlights"][:4]
            if "error" not in em
        ]
        prompt = json.dumps(
            {
                "now": state["current_time_iso"],
                "tz": state["timezone_name"],
                "request": state["instruction"],
                "events": compact_events,
                "tasks": compact_tasks,
                "emails": compact_emails,
                "overlaps": deterministic_conflicts[:5],
            },
            default=str,
        )
        result = generate_structured_json(system_prompt, prompt, fast_mode=True)
        conflicts = result.get("conflicts", [])
        suggested_schedule = result.get("suggested_schedule", [])
        planned_actions = result.get("proposed_actions", [])
        planned_reminders = result.get("proposed_reminders", [])

        elapsed = int((time.perf_counter() - t0) * 1000)
        return {
            "conflicts_detected": conflicts,
            "suggested_schedule": suggested_schedule,
            "planned_actions_raw": planned_actions,
            "planned_reminders_raw": planned_reminders,
            "trace": [
                {
                    "agent": "Scheduling & Conflict Agent",
                    "status": "completed",
                    "duration_ms": elapsed,
                    "summary": f"Detected {len(conflicts)} conflict(s) and prepared {len(suggested_schedule)} schedule suggestion(s).",
                    "details": {"conflicts": conflicts},
                }
            ],
        }

    def task_planning_node(state: AgentState) -> dict[str, Any]:
        t0 = time.perf_counter()
        raw_actions = state.get("planned_actions_raw", [])
        conflicts = state.get("conflicts_detected", [])
        default_warn = conflicts[0].get("reason", "") if conflicts else ""

        if not raw_actions:
            return {
                "proposed_approvals": [],
                "trace": [
                    {
                        "agent": "Task-Planning Agent",
                        "status": "skipped",
                        "duration_ms": int((time.perf_counter() - t0) * 1000),
                        "summary": "No new task or calendar event mutations requested.",
                        "details": {},
                    }
                ],
            }

        proposals: list[dict[str, Any]] = []
        for item in raw_actions[:3]:
            payload = dict(item.get("payload") or {})
            action_type = item.get("action_type", "create_task")
            if action_type == "create_calendar_event":
                payload["start_time"] = _normalize_iso(payload.get("start_time"), fallback_hours=2)
                payload["end_time"] = _normalize_iso(payload.get("end_time"), fallback_hours=3)
            proposals.append(
                {
                    "agent_name": "Task-Planning Agent",
                    "action_type": action_type,
                    "summary": item.get("summary") or payload.get("title") or "Proposed Action",
                    "priority": item.get("priority", "medium"),
                    "conflict_warning": item.get("conflict_warning") or default_warn,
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
        raw_reminders = state.get("planned_reminders_raw", [])
        if not raw_reminders:
            return {
                "proposed_approvals": [],
                "trace": [
                    {
                        "agent": "Reminder Agent",
                        "status": "skipped",
                        "duration_ms": int((time.perf_counter() - t0) * 1000),
                        "summary": "No explicit or implicit reminder requested.",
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
                    "remind_at": _normalize_iso(rem.get("remind_at"), fallback_hours=1),
                    "channel": rem.get("channel", "mobile_push"),
                },
            }
            for rem in raw_reminders[:2]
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
        events_count = len(state.get("retrieved_events", []))
        tasks_count = len(state.get("retrieved_tasks", []))
        conflicts = state.get("conflicts_detected", [])
        suggested = state.get("suggested_schedule", [])
        approvals = state.get("proposed_approvals", [])

        parts: list[str] = [
            f"Checked {events_count} schedule event(s) and {tasks_count} task(s)."
        ]
        if conflicts:
            conflict_lines = "; ".join(
                f"{c.get('title', 'Conflict')} ({c.get('resolution', c.get('reason', ''))})"
                for c in conflicts[:2]
            )
            parts.append(f"Detected {len(conflicts)} conflict(s): {conflict_lines}.")
        else:
            parts.append("No scheduling conflicts detected.")

        if suggested:
            top_slots = "; ".join(
                f"{s.get('title', 'Block')} [{s.get('priority', 'medium')}]"
                for s in suggested[:3]
            )
            parts.append(f"Recommended schedule: {top_slots}.")

        if approvals:
            parts.append(
                f"Staged {len(approvals)} action(s) in Pending Approvals for your confirmation."
            )

        assistant_reply = " ".join(parts)
        voice_summary = (
            f"Found {len(conflicts)} conflict and staged {len(approvals)} action for your approval."
            if len(conflicts) == 1 and len(approvals) == 1
            else f"Found {len(conflicts)} conflicts and staged {len(approvals)} actions for your approval."
        )

        elapsed = int((time.perf_counter() - t0) * 1000)
        return {
            "assistant_reply": assistant_reply,
            "voice_summary": voice_summary,
            "trace": [
                {
                    "agent": "Coordinator Synthesis",
                    "status": "completed",
                    "duration_ms": elapsed,
                    "summary": "Compiled unified schedule advice and approval queue.",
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
) -> dict[str, Any]:
    now_local = _safe_tz_now(timezone_name)
    initial_state: AgentState = {
        "user_id": user_id,
        "instruction": instruction,
        "input_mode": input_mode,
        "timezone_name": timezone_name,
        "current_time_iso": now_local.isoformat(),
        "coordinator_plan": "",
        "delegate_agents": [],
        "retrieved_events": [],
        "retrieved_tasks": [],
        "retrieved_reminders": [],
        "gmail_highlights": [],
        "google_connected": False,
        "conflicts_detected": [],
        "suggested_schedule": [],
        "planned_actions_raw": [],
        "planned_reminders_raw": [],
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
    }
