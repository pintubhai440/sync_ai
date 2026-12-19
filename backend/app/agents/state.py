from typing import Any, TypedDict


class AgentState(TypedDict):
    user_id: str
    instruction: str
    input_mode: str
    timezone_name: str
    current_time_iso: str

    # Coordinator routing plan
    coordinator_plan: str
    delegate_agents: list[str]

    # Retrieved context from DB + Authorized Apps
    retrieved_events: list[dict[str, Any]]
    retrieved_tasks: list[dict[str, Any]]
    retrieved_reminders: list[dict[str, Any]]
    gmail_highlights: list[dict[str, Any]]
    google_connected: bool

    # Conflict analysis & suggested schedule
    conflicts_detected: list[dict[str, Any]]
    suggested_schedule: list[dict[str, Any]]

    # Proposed mutations awaiting human approval
    proposed_approvals: list[dict[str, Any]]

    # Execution trace & final output
    trace: list[dict[str, Any]]
    assistant_reply: str
    voice_summary: str
