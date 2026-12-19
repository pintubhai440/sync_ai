import operator
from typing import Annotated, Any, TypedDict


class AgentState(TypedDict):
    user_id: str
    instruction: str
    input_mode: str
    timezone_name: str
    current_time_iso: str
    chat_history: list[dict[str, str]]

    # Coordinator routing plan
    intent_type: str
    coordinator_plan: str
    delegate_agents: list[str]

    # Retrieved context from DB + Authorized Apps
    retrieved_events: list[dict[str, Any]]
    retrieved_tasks: list[dict[str, Any]]
    retrieved_reminders: list[dict[str, Any]]
    gmail_highlights: list[dict[str, Any]]
    google_connected: bool
    gmail_scope_ok: bool
    gmail_error: str

    # Conflict analysis, schedule, and raw action drafts
    conflicts_detected: list[dict[str, Any]]
    suggested_schedule: list[dict[str, Any]]
    planned_actions_raw: list[dict[str, Any]]
    planned_reminders_raw: list[dict[str, Any]]
    llm_reply: str
    llm_voice_summary: str

    # Proposed mutations awaiting human approval (parallel-safe reducers)
    proposed_approvals: Annotated[list[dict[str, Any]], operator.add]

    # Execution trace & final output (parallel-safe reducers)
    trace: Annotated[list[dict[str, Any]], operator.add]
    assistant_reply: str
    voice_summary: str
