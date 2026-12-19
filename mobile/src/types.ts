export interface AgentTraceStep {
  agent: string;
  status: 'completed' | 'skipped' | 'failed';
  duration_ms: number;
  summary: string;
  details?: Record<string, unknown>;
}

export interface ConflictItem {
  title: string;
  severity: 'high' | 'medium' | 'low';
  reason: string;
  resolution: string;
}

export interface SuggestedScheduleBlock {
  title: string;
  start_time: string;
  end_time: string;
  priority: 'high' | 'medium' | 'low';
  notes: string;
}

export interface PendingApprovalItem {
  id: number;
  agent_name: string;
  action_type: 'create_calendar_event' | 'create_task' | 'create_reminder' | string;
  summary: string;
  payload: Record<string, unknown>;
  conflict_warning: string;
  priority: 'high' | 'medium' | 'low';
  status: 'pending' | 'executed' | 'rejected' | 'approved' | string;
  execution_result?: string;
  created_at: string;
}

export interface CoordinateResponse {
  run_id: number;
  assistant_reply: string;
  voice_summary: string;
  coordinator_plan: string;
  conflicts_detected: ConflictItem[];
  suggested_schedule: SuggestedScheduleBlock[];
  pending_approvals: PendingApprovalItem[];
  trace: AgentTraceStep[];
  google_connected: boolean;
}

export interface ScheduleEventItem {
  id: number;
  title: string;
  start_time: string;
  end_time: string;
  location: string;
  source_app: string;
  has_conflict: boolean;
  conflict_reason: string;
}

export interface TaskRecord {
  id: number;
  title: string;
  description: string;
  priority: 'high' | 'medium' | 'low';
  status: 'pending' | 'in_progress' | 'completed';
  due_at: string | null;
  source_app: string;
}

export interface ReminderRecord {
  id: number;
  title: string;
  remind_at: string;
  status: string;
  channel: string;
}

export interface AgentRunRecord {
  id: number;
  user_input: string;
  input_mode: 'text' | 'voice';
  coordinator_plan: string;
  assistant_reply: string;
  trace: AgentTraceStep[];
  created_at: string;
}

export interface DashboardResponse {
  google_integration: {
    oauth_configured_on_server: boolean;
    connected: boolean;
    connected_email: string | null;
  };
  events: ScheduleEventItem[];
  tasks: TaskRecord[];
  reminders: ReminderRecord[];
  approvals: PendingApprovalItem[];
  agent_runs: AgentRunRecord[];
}
