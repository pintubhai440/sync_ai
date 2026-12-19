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


def build_task_coordination_graph(db: Session):
    """
    Constructs a real LangGraph StateGraph coordinating:
    1. Coordinator Agent (intent decomposition & delegation)
    2. Information Retrieval Agent (PostgreSQL + Authorized Google Calendar/Tasks/Gmail)
    3. Scheduling & Conflict Agent (overlap detection + priority ranking)
    4. Task Planning Agent (structured task/event proposals for human approval)
    5. Reminder Agent (scheduled mobile push reminder proposals)
    6. Synthesizer (executive answer + voice-ready summary)
    """

    def coordinator_node(state: AgentState) -> dict[str, Any]:
        t0 = time.perf_counter()
        system_prompt = (
            "You are the Coordinator Agent of a Personal AI Task Coordination Mobile Platform. "
            "Analyze the user's request and decompose it for specialized agents:\n"
            "- 'information_retrieval': always needed to check existing calendar, tasks, reminders, and Gmail.\n"
            "- 'scheduling_conflict': needed when checking availability, resolving overlaps, or scheduling events.\n"
            "- 'task_planning': needed when creating/updating tasks or calendar events.\n"
            "- 'reminder': needed when setting alerts, follow-ups, or timed reminders.\n\n"
            "Return strict JSON with keys:\n"
            "{\n"
            '  "plan_summary": "1-2 sentence explanation of how you are decomposing this request",\n'
            '  "agents": ["information_retrieval", "scheduling_conflict", "task_planning", "reminder"]\n'
            "}"
        )
        prompt = (
            f"Current User Time ({state['timezone_name']}): {state['current_time_iso']}\n"
            f"Input Mode: {state['input_mode']}\n"
            f"User Instruction: {state['instruction']}"
        )
        result = generate_structured_json(system_prompt, prompt)
        agents = result.get("agents") or [
            "information_retrieval",
            "scheduling_conflict",
            "task_planning",
            "reminder",
        ]
        if "information_retrieval" not in agents:
            agents.insert(0, "information_retrieval")

        plan_summary = result.get(
            "plan_summary",
            "Coordinating retrieval, conflict analysis, task planning, and reminder agents.",
        )
        elapsed = int((time.perf_counter() - t0) * 1000)

        trace = list(state.get("trace", []))
        trace.append(
            {
                "agent": "Coordinator Agent",
                "status": "completed",
                "duration_ms": elapsed,
                "summary": plan_summary,
                "details": {"delegated_agents": agents},
            }
        )
        return {
            "coordinator_plan": plan_summary,
            "delegate_agents": agents,
            "trace": trace,
        }

    def info_retrieval_node(state: AgentState) -> dict[str, Any]:
        t0 = time.perf_counter()
        user_id = state["user_id"]

        db_events = (
            db.query(ScheduleEvent)
            .filter(ScheduleEvent.user_id == user_id)
            .order_by(ScheduleEvent.start_time.asc())
            .limit(30)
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

        # Merge live Google events not already stored locally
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
        trace = list(state.get("trace", []))
        trace.append(
            {
                "agent": "Information Retrieval Agent",
                "status": "completed",
                "duration_ms": elapsed,
                "summary": (
                    f"Retrieved {len(events_list)} calendar events, {len(tasks_list)} tasks, "
                    f"{len(reminders_list)} reminders, and {len(gmail_list)} email highlights."
                ),
                "details": {"google_connected": google_ctx["connected"]},
            }
        )
        return {
            "retrieved_events": events_list,
            "retrieved_tasks": tasks_list,
            "retrieved_reminders": reminders_list,
            "gmail_highlights": gmail_list,
            "google_connected": google_ctx["connected"],
            "trace": trace,
        }

    def scheduling_conflict_node(state: AgentState) -> dict[str, Any]:
        t0 = time.perf_counter()

        # Deterministic overlap scan across existing calendar events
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
            "You are the Scheduling & Conflict-Detection Agent. "
            "Analyze the user's instruction against their existing schedule, tasks, and email highlights. "
            "Identify any scheduling conflicts (including overlapping requests or tight travel/prep gaps) "
            "and propose a prioritized daily schedule.\n\n"
            "Return strict JSON:\n"
            "{\n"
            '  "conflicts": [\n'
            '    {"title": "Conflict label", "severity": "high|medium|low", "reason": "Why it conflicts", "resolution": "Suggested fix"}\n'
            "  ],\n"
            '  "suggested_schedule": [\n'
            '    {"title": "Block title", "start_time": "ISO-8601 datetime with timezone offset", "end_time": "ISO-8601 datetime with timezone offset", "priority": "high|medium|low", "notes": "Rationale"}\n'
            "  ]\n"
            "}"
        )
        prompt = json.dumps(
            {
                "current_time_iso": state["current_time_iso"],
                "timezone": state["timezone_name"],
                "user_instruction": state["instruction"],
                "existing_events": state["retrieved_events"][:15],
                "existing_tasks": state["retrieved_tasks"][:15],
                "gmail_highlights": state["gmail_highlights"][:5],
                "already_overlapping_events": deterministic_conflicts,
            },
            default=str,
        )
        result = generate_structured_json(system_prompt, prompt)
        conflicts = result.get("conflicts", [])
        suggested_schedule = result.get("suggested_schedule", [])

        elapsed = int((time.perf_counter() - t0) * 1000)
        trace = list(state.get("trace", []))
        trace.append(
            {
                "agent": "Scheduling & Conflict Agent",
                "status": "completed",
                "duration_ms": elapsed,
                "summary": f"Detected {len(conflicts)} conflict(s) and prepared {len(suggested_schedule)} schedule suggestion(s).",
                "details": {"conflicts": conflicts},
            }
        )
        return {
            "conflicts_detected": conflicts,
            "suggested_schedule": suggested_schedule,
            "trace": trace,
        }

    def task_planning_node(state: AgentState) -> dict[str, Any]:
        t0 = time.perf_counter()
        system_prompt = (
            "You are the Task-Planning Agent. Convert the user's request and the Scheduling Agent's output "
            "into concrete proposed changes that REQUIRE USER APPROVAL before modifying connected apps.\n"
            "Only propose calendar events or tasks if the user asked to schedule, plan, organize, or add tasks, "
            "or if an email highlight clearly implies a missing action item.\n\n"
            "Return strict JSON:\n"
            "{\n"
            '  "proposals": [\n'
            "    {\n"
            '      "action_type": "create_calendar_event|create_task",\n'
            '      "summary": "Short human-readable action title",\n'
            '      "priority": "high|medium|low",\n'
            '      "conflict_warning": "Empty string if safe, or warning message if overlaps exist",\n'
            '      "payload": {\n'
            '        "title": "Event or Task title",\n'
            '        "description": "Optional notes",\n'
            '        "start_time": "ISO-8601 datetime (for calendar event)",\n'
            '        "end_time": "ISO-8601 datetime (for calendar event)",\n'
            '        "location": "Optional location",\n'
            '        "priority": "high|medium|low",\n'
            '        "due_at": "Optional ISO-8601 datetime (for task)"\n'
            "      }\n"
            "    }\n"
            "  ]\n"
            "}"
        )
        prompt = json.dumps(
            {
                "current_time_iso": state["current_time_iso"],
                "timezone": state["timezone_name"],
                "user_instruction": state["instruction"],
                "conflicts_detected": state.get("conflicts_detected", []),
                "suggested_schedule": state.get("suggested_schedule", []),
                "gmail_highlights": state.get("gmail_highlights", [])[:5],
            },
            default=str,
        )
        result = generate_structured_json(system_prompt, prompt)
        raw_proposals = result.get("proposals", [])

        proposals = list(state.get("proposed_approvals", []))
        for item in raw_proposals:
            proposals.append(
                {
                    "agent_name": "Task-Planning Agent",
                    "action_type": item.get("action_type", "create_task"),
                    "summary": item.get("summary", "Proposed Action"),
                    "priority": item.get("priority", "medium"),
                    "conflict_warning": item.get("conflict_warning", ""),
                    "payload": item.get("payload", {}),
                }
            )

        elapsed = int((time.perf_counter() - t0) * 1000)
        trace = list(state.get("trace", []))
        trace.append(
            {
                "agent": "Task-Planning Agent",
                "status": "completed",
                "duration_ms": elapsed,
                "summary": f"Prepared {len(raw_proposals)} task/event proposal(s) awaiting user approval.",
                "details": {"proposal_count": len(raw_proposals)},
            }
        )
        return {
            "proposed_approvals": proposals,
            "trace": trace,
        }

    def reminder_node(state: AgentState) -> dict[str, Any]:
        t0 = time.perf_counter()
        if "reminder" not in state.get("delegate_agents", []) and "remind" not in state["instruction"].lower():
            trace = list(state.get("trace", []))
            trace.append(
                {
                    "agent": "Reminder Agent",
                    "status": "skipped",
                    "duration_ms": 0,
                    "summary": "No explicit or implicit reminder requested.",
                    "details": {},
                }
            )
            return {"trace": trace}

        system_prompt = (
            "You are the Reminder Agent. Extract any reminders or follow-up alerts needed from the user's request "
            "or upcoming events. Every reminder requires user approval before scheduling.\n\n"
            "Return strict JSON:\n"
            "{\n"
            '  "reminders": [\n'
            "    {\n"
            '      "title": "Clear reminder text",\n'
            '      "remind_at": "ISO-8601 datetime with timezone offset",\n'
            '      "priority": "high|medium|low",\n'
            '      "channel": "mobile_push"\n'
            "    }\n"
            "  ]\n"
            "}"
        )
        prompt = json.dumps(
            {
                "current_time_iso": state["current_time_iso"],
                "timezone": state["timezone_name"],
                "user_instruction": state["instruction"],
                "suggested_schedule": state.get("suggested_schedule", []),
            },
            default=str,
        )
        result = generate_structured_json(system_prompt, prompt)
        reminders = result.get("reminders", [])

        proposals = list(state.get("proposed_approvals", []))
        for rem in reminders:
            proposals.append(
                {
                    "agent_name": "Reminder Agent",
                    "action_type": "create_reminder",
                    "summary": f"Reminder: {rem.get('title', 'Follow-up')}",
                    "priority": rem.get("priority", "medium"),
                    "conflict_warning": "",
                    "payload": {
                        "title": rem.get("title", "Follow-up reminder"),
                        "remind_at": rem.get(
                            "remind_at",
                            (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat(),
                        ),
                        "channel": rem.get("channel", "mobile_push"),
                    },
                }
            )

        elapsed = int((time.perf_counter() - t0) * 1000)
        trace = list(state.get("trace", []))
        trace.append(
            {
                "agent": "Reminder Agent",
                "status": "completed",
                "duration_ms": elapsed,
                "summary": f"Staged {len(reminders)} mobile push reminder(s) for approval.",
                "details": {"reminder_count": len(reminders)},
            }
        )
        return {
            "proposed_approvals": proposals,
            "trace": trace,
        }

    def synthesizer_node(state: AgentState) -> dict[str, Any]:
        t0 = time.perf_counter()
        system_prompt = (
            "You are the Coordinator Agent synthesizing the final response for the mobile user. "
            "Summarize: (1) what was retrieved, (2) any scheduling conflicts detected and priorities recommended, "
            "and (3) exact items placed in the Pending Approval queue so the user can review and tap Approve.\n"
            "Also provide a concise 1-2 sentence spoken summary suitable for Text-to-Speech.\n\n"
            "Return strict JSON:\n"
            "{\n"
            '  "assistant_reply": "Clear structured explanation for the mobile chat screen",\n'
            '  "voice_summary": "Concise natural spoken summary (max 35 words)"\n'
            "}"
        )
        prompt = json.dumps(
            {
                "user_instruction": state["instruction"],
                "coordinator_plan": state.get("coordinator_plan"),
                "conflicts_detected": state.get("conflicts_detected", []),
                "suggested_schedule": state.get("suggested_schedule", []),
                "proposed_approvals": state.get("proposed_approvals", []),
                "google_connected": state.get("google_connected", False),
            },
            default=str,
        )
        result = generate_structured_json(system_prompt, prompt)
        assistant_reply = result.get(
            "assistant_reply",
            "I analyzed your schedule and prepared recommendations for your review.",
        )
        voice_summary = result.get(
            "voice_summary",
            "Your schedule analysis is ready. Please review the pending approvals on screen.",
        )
        elapsed = int((time.perf_counter() - t0) * 1000)
        trace = list(state.get("trace", []))
        trace.append(
            {
                "agent": "Coordinator Synthesis",
                "status": "completed",
                "duration_ms": elapsed,
                "summary": "Compiled unified schedule advice and approval queue.",
                "details": {"pending_approvals": len(state.get("proposed_approvals", []))},
            }
        )
        return {
            "assistant_reply": assistant_reply,
            "voice_summary": voice_summary,
            "trace": trace,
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
    workflow.add_edge("task_planning", "reminder")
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
