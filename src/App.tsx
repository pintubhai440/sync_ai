/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  Check,
  CheckCircle2,
  Database,
  GitBranch,
  Play,
  Server,
  Smartphone,
  X,
} from 'lucide-react';

interface TraceStep {
  agent: string;
  status: string;
  duration_ms: number;
  summary: string;
}

interface ApprovalItem {
  id: number;
  agent_name: string;
  action_type: string;
  summary: string;
  conflict_warning: string;
  priority: string;
  status: string;
  execution_result?: string;
}

interface DashboardData {
  google_integration: {
    oauth_configured_on_server: boolean;
    connected: boolean;
    connected_email: string | null;
  };
  events: Array<{
    id: number;
    title: string;
    start_time: string;
    end_time: string;
    source_app: string;
    has_conflict: boolean;
    conflict_reason: string;
  }>;
  tasks: Array<{
    id: number;
    title: string;
    priority: string;
    status: string;
  }>;
  reminders: Array<{
    id: number;
    title: string;
    remind_at: string;
    status: string;
  }>;
  approvals: ApprovalItem[];
  agent_runs: Array<{
    id: number;
    user_input: string;
    input_mode: string;
    coordinator_plan: string;
    assistant_reply: string;
    trace: TraceStep[];
    created_at: string;
  }>;
}

interface HealthInfo {
  status: string;
  service: string;
  gemini_configured: boolean;
  google_oauth_configured: boolean;
  agent_framework: string;
}

const AGENT_NODES = [
  {
    index: '01.',
    name: 'Coordinator Agent',
    role: 'Decomposes text or transcribed voice requests and delegates subtasks across specialized nodes.',
  },
  {
    index: '02.',
    name: 'Information Retrieval Agent',
    role: 'Queries PostgreSQL state alongside authorized Google Calendar, Google Tasks, and Gmail alerts.',
  },
  {
    index: '03.',
    name: 'Scheduling & Conflict Agent',
    role: 'Runs overlap detection on event timestamps, flags transition conflicts, and ranks task priorities.',
  },
  {
    index: '04.',
    name: 'Task-Planning Agent',
    role: 'Stages calendar mutations and structured tasks into the pending approval queue rather than mutating silently.',
  },
  {
    index: '05.',
    name: 'Reminder Agent',
    role: 'Schedules mobile push and local Expo notification triggers once the user confirms.',
  },
];

const DEPLOY_STEPS = [
  {
    step: '01. Push Repository to GitHub',
    detail: 'Commit the full workspace including /backend (FastAPI + LangGraph) and /mobile (React Native Expo).',
  },
  {
    step: '02. Deploy Backend + PostgreSQL on Railway',
    detail: 'Create a Railway project from GitHub with Root Directory set to /backend, attach Managed PostgreSQL, and add GEMINI_API_KEY + DATABASE_URL.',
  },
  {
    step: '03. Run Mobile App in Expo Go',
    detail: 'Execute cd mobile && npm install && npx expo start, scan the QR code in Expo Go, and paste your Railway URL on the Connect tab.',
  },
];

export default function App() {
  const [backendUrl, setBackendUrl] = useState('https://syncai-production-1b132e52.up.railway.app');
  const [userId, setUserId] = useState('mobile-user-01');
  const [instruction, setInstruction] = useState(
    'Check my schedule today, identify any conflicts, and suggest a 45-minute demo prep slot tomorrow at 11 AM.'
  );
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [latestReply, setLatestReply] = useState<string | null>(null);
  const [latestTrace, setLatestTrace] = useState<TraceStep[]>([]);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const normalizedUrl = backendUrl.trim().replace(/\/+$/, '');

  const verifyAndLoadDashboard = async () => {
    if (!normalizedUrl.startsWith('http')) {
      setErrorMsg('Enter a valid Railway or local FastAPI URL starting with http:// or https://');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const healthRes = await fetch(`${normalizedUrl}/health`);
      if (!healthRes.ok) {
        throw new Error(`Health check returned HTTP ${healthRes.status}`);
      }
      const healthJson = (await healthRes.json()) as HealthInfo;
      setHealth(healthJson);

      const dashRes = await fetch(
        `${normalizedUrl}/api/dashboard?user_id=${encodeURIComponent(userId.trim() || 'mobile-user-01')}`
      );
      if (dashRes.ok) {
        const dashJson = (await dashRes.json()) as DashboardData;
        setDashboard(dashJson);
      }
    } catch (err) {
      setHealth(null);
      setErrorMsg(
        err instanceof Error
          ? `${err.message}. Ensure your Railway FastAPI service is live and reachable.`
          : 'Could not reach backend.'
      );
    } finally {
      setBusy(false);
    }
  };

  const runLiveCoordinator = async () => {
    if (!instruction.trim() || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`${normalizedUrl}/api/agent/coordinate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: userId.trim() || 'mobile-user-01',
          instruction: instruction.trim(),
          input_mode: 'text',
          timezone_name: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.detail || `Coordination failed (${res.status})`);
      }
      setLatestReply(data.assistant_reply);
      setLatestTrace(data.trace || []);
      await verifyAndLoadDashboard();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Coordination request failed.');
    } finally {
      setBusy(false);
    }
  };

  const decideApproval = async (approvalId: number, decision: 'approve' | 'reject') => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`${normalizedUrl}/api/approvals/${approvalId}/decide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: userId.trim() || 'mobile-user-01',
          decision,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.detail || 'Could not update approval.');
      }
      await verifyAndLoadDashboard();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Approval update failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-white text-[#111827]">
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-[#E5E7EB]">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="flex items-center gap-2.5 text-base font-semibold tracking-tight text-[#111827] whitespace-nowrap shrink-0"
          >
            <span className="w-7 h-7 rounded-[4px] bg-[#F2EFFF] border border-indigo-200 flex items-center justify-center">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <circle cx="5.5" cy="8" r="3" stroke="#111827" strokeWidth="1.4" />
                <circle cx="10.5" cy="8" r="3" stroke="#4F46E5" strokeWidth="1.4" />
              </svg>
            </span>
            <span>Sync AI</span>
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#575E70]">
            <a
              href="#architecture"
              className="hover:text-[#111827] transition-colors whitespace-nowrap shrink-0"
            >
              Architecture
            </a>
            <a
              href="#deployment"
              className="hover:text-[#111827] transition-colors whitespace-nowrap shrink-0"
            >
              Deployment
            </a>
            <a
              href="#inspector"
              className="hover:text-[#111827] transition-colors whitespace-nowrap shrink-0"
            >
              Inspector
            </a>
            <a
              href="#stack"
              className="hover:text-[#111827] transition-colors whitespace-nowrap shrink-0"
            >
              Tech Stack
            </a>
          </nav>

          <div className="shrink-0">
            <a
              href="#inspector"
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#4F46E5] rounded-[4px] hover:bg-indigo-700 transition-colors whitespace-nowrap shrink-0"
            >
              <span>Inspect Backend</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      </header>

      <main id="top" className="max-w-6xl mx-auto px-6 py-12 space-y-16">
        <section className="grid lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-7 flex flex-col justify-center">
            <p className="text-xs font-medium text-slate-500 mb-3">
              React Native (Expo Go) · Python FastAPI · LangGraph · PostgreSQL
            </p>
            <h1 className="text-4xl lg:text-5xl font-bold tracking-tight text-slate-900 leading-tight text-balance">
              Personal AI Task Coordination Agent
            </h1>
            <p className="mt-4 text-base text-slate-600 leading-relaxed max-w-2xl">
              A complete mobile-first multi-agent workspace ready for GitHub, Railway, and Expo Go.
              Specialized LangGraph agents retrieve connected calendar, email, and task context,
              flag scheduling conflicts, and wait for user approval before executing changes.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-4 text-sm text-slate-600">
              <span>Voice STT &amp; TTS</span>
              <span aria-hidden="true">·</span>
              <span>Google Calendar, Gmail &amp; Tasks OAuth</span>
              <span aria-hidden="true">·</span>
              <span>Human-in-the-Loop Approvals</span>
            </div>
          </div>

          <div className="lg:col-span-5 bg-[#F7F7F8] border border-[#E5E7EB] rounded-[6px] p-6 flex flex-col justify-between">
            <div>
              <h2 className="text-sm font-semibold text-[#111827] mb-4">
                Repository Deliverables
              </h2>
              <div className="divide-y divide-[#E5E7EB] text-sm">
                <div className="py-3 flex items-start gap-3">
                  <Smartphone className="w-4 h-4 text-[#4F46E5] mt-0.5 shrink-0" />
                  <div>
                    <p className="font-semibold text-[#111827] font-mono text-xs">/mobile</p>
                    <p className="text-[#575E70] mt-0.5">
                      React Native Expo app with Sync AI onboarding, live Home insights, color-coded calendar, and voice capture.
                    </p>
                  </div>
                </div>
                <div className="py-3 flex items-start gap-3">
                  <Server className="w-4 h-4 text-[#4F46E5] mt-0.5 shrink-0" />
                  <div>
                    <p className="font-semibold text-[#111827] font-mono text-xs">/backend</p>
                    <p className="text-[#575E70] mt-0.5">
                      FastAPI + LangGraph 6-node graph + Gemini STT + parallel Google Workspace APIs + Dockerfile.
                    </p>
                  </div>
                </div>
                <div className="py-3 flex items-start gap-3">
                  <Database className="w-4 h-4 text-[#4F46E5] mt-0.5 shrink-0" />
                  <div>
                    <p className="font-semibold text-[#111827] font-mono text-xs">PostgreSQL Schema</p>
                    <p className="text-[#575E70] mt-0.5">
                      7 SQLAlchemy tables persisting users, OAuth tokens, events, tasks, reminders, approvals, and traces.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-4 mt-4 border-t border-[#E5E7EB] text-xs text-[#575E70]">
              Notice: AI Studio previews web code only. Run the Sync AI mobile app via Expo Go and the Python server on Railway.
            </div>
          </div>
        </section>

        <section id="architecture" className="space-y-6">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight text-[#111827]">
              LangGraph Multi-Agent Pipeline
            </h2>
            <p className="text-sm text-[#575E70] mt-1">
              Every instruction flows through a deterministic stateful graph with millisecond latency tracking.
            </p>
          </div>

          <div className="grid md:grid-cols-5 gap-4">
            {AGENT_NODES.map((node) => (
              <div
                key={node.name}
                className="bg-[#F7F7F8] border border-[#E5E7EB] rounded-[6px] p-5 flex flex-col justify-between"
              >
                <div>
                  <p className="text-xs font-mono text-[#575E70] tabular-nums">{node.index}</p>
                  <h3 className="text-sm font-semibold text-[#111827] mt-2">{node.name}</h3>
                  <p className="text-xs text-[#575E70] mt-2 leading-relaxed">{node.role}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section id="deployment" className="space-y-6">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight text-[#111827]">
              GitHub, Railway, and Expo Go Workflow
            </h2>
            <p className="text-sm text-[#575E70] mt-1">
              Follow these three steps to launch your backend and showcase the live mobile app.
            </p>
          </div>

          <div className="grid md:grid-cols-3 gap-6">
            {DEPLOY_STEPS.map((item) => (
              <div key={item.step} className="bg-[#F7F7F8] border border-[#E5E7EB] rounded-[6px] p-6">
                <div className="flex items-center gap-2 text-[#4F46E5] mb-3">
                  <GitBranch className="w-4 h-4" />
                  <span className="text-sm font-semibold text-[#111827]">{item.step}</span>
                </div>
                <p className="text-sm text-[#575E70] leading-relaxed">{item.detail}</p>
              </div>
            ))}
          </div>
        </section>

        <section id="inspector" className="bg-white border border-slate-200 rounded-xl p-6 lg:p-8 space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-100 pb-6">
            <div>
              <h2 className="text-xl font-bold text-slate-900">
                Live Railway Backend &amp; Judge Inspector
              </h2>
              <p className="text-sm text-slate-600 mt-1">
                Paste your deployed Railway HTTPS URL (or local FastAPI URL) to test agents and inspect PostgreSQL records live.
              </p>
            </div>
            {health && (
              <div className="text-xs font-mono text-emerald-700 flex items-center gap-2 shrink-0">
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {health.agent_framework} · Gemini {health.gemini_configured ? 'Ready' : 'Missing'}
                </span>
              </div>
            )}
          </div>

          <div className="grid md:grid-cols-12 gap-4 items-end">
            <div className="md:col-span-6">
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                FastAPI Base URL
              </label>
              <input
                type="url"
                value={backendUrl}
                onChange={(e) => setBackendUrl(e.target.value)}
                placeholder="https://your-app.up.railway.app"
                className="w-full h-10 px-3 text-sm font-mono bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div className="md:col-span-3">
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Workspace User ID
              </label>
              <input
                type="text"
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
                className="w-full h-10 px-3 text-sm font-mono bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div className="md:col-span-3">
              <button
                type="button"
                onClick={verifyAndLoadDashboard}
                disabled={busy}
                className="w-full h-10 px-4 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
              >
                {busy ? 'Checking...' : 'Verify & Sync'}
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
              {errorMsg}
            </div>
          )}

          <div className="pt-2 space-y-3">
            <label className="block text-xs font-medium text-slate-700">
              Test Coordinator Instruction
            </label>
            <div className="flex flex-col sm:flex-row gap-3">
              <input
                type="text"
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                className="flex-1 h-11 px-3.5 text-sm bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <button
                type="button"
                onClick={runLiveCoordinator}
                disabled={busy || !instruction.trim()}
                className="h-11 px-5 inline-flex items-center justify-center gap-2 text-sm font-medium text-white bg-[#4F46E5] rounded-[4px] hover:bg-indigo-700 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Play className="w-4 h-4" />
                <span>Run Agents</span>
              </button>
            </div>
          </div>

          {latestReply && (
            <div className="border-t border-slate-100 pt-6 space-y-4">
              <div>
                <h3 className="text-xs font-semibold text-slate-500 mb-1">Coordinator Reply</h3>
                <p className="text-sm text-slate-800 leading-relaxed">{latestReply}</p>
              </div>
              {latestTrace.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs text-slate-500">
                        <th className="py-2 pr-4 font-medium">Agent</th>
                        <th className="py-2 pr-4 font-medium">Status</th>
                        <th className="py-2 pr-4 font-medium">Summary</th>
                        <th className="py-2 text-right font-medium">Duration</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {latestTrace.map((step, idx) => (
                        <tr key={idx}>
                          <td className="py-2.5 pr-4 font-medium text-slate-900 whitespace-nowrap">
                            {step.agent}
                          </td>
                          <td className="py-2.5 pr-4 text-slate-600 font-mono text-xs">
                            {step.status}
                          </td>
                          <td className="py-2.5 pr-4 text-slate-600">{step.summary}</td>
                          <td className="py-2.5 text-right font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                            {step.duration_ms} ms
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {dashboard && (
            <div className="border-t border-slate-200 pt-6 grid lg:grid-cols-2 gap-8">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 mb-3">
                  Pending Approvals ({dashboard.approvals.length})
                </h3>
                {dashboard.approvals.length === 0 ? (
                  <p className="text-sm text-slate-500">
                    No proposed actions queued yet. Run the Coordinator above to stage events, tasks, or reminders.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                    {dashboard.approvals.map((app) => (
                      <div key={app.id} className="p-3.5 space-y-2">
                        <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                          <span>
                            {app.agent_name} · {app.priority} priority
                          </span>
                          <span className="font-mono uppercase">{app.status}</span>
                        </div>
                        <p className="text-sm font-medium text-slate-900">{app.summary}</p>
                        {app.conflict_warning && (
                          <p className="text-xs text-amber-700 flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>{app.conflict_warning}</span>
                          </p>
                        )}
                        {app.status === 'pending' && (
                          <div className="flex items-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => decideApproval(app.id, 'approve')}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 rounded-md hover:bg-emerald-800 cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Approve</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => decideApproval(app.id, 'reject')}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>Reject</span>
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h3 className="text-sm font-semibold text-slate-900 mb-3">
                  PostgreSQL Schedule Events ({dashboard.events.length})
                </h3>
                {dashboard.events.length === 0 ? (
                  <p className="text-sm text-slate-500">
                    No calendar events persisted yet. Approve a scheduled event or sync Google Calendar.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                    {dashboard.events.map((ev) => (
                      <div key={ev.id} className="p-3.5">
                        <div className="flex items-center justify-between text-xs text-slate-500 font-mono tabular-nums">
                          <span>{new Date(ev.start_time).toLocaleString()}</span>
                          <span>{ev.source_app}</span>
                        </div>
                        <p className="text-sm font-medium text-slate-900 mt-1 flex items-center gap-2">
                          <Calendar className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                          <span>{ev.title}</span>
                        </p>
                        {ev.has_conflict && (
                          <p className="text-xs text-red-700 mt-1">{ev.conflict_reason}</p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>

        <section id="stack" className="border-t border-slate-200 pt-10">
          <h2 className="text-lg font-bold text-slate-900 mb-4">
            Section 12.4 Technology Stack Verification
          </h2>
          <div className="overflow-x-auto bg-white border border-slate-200 rounded-xl">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-3 px-4 font-medium">Layer</th>
                  <th className="py-3 px-4 font-medium">Required Stack</th>
                  <th className="py-3 px-4 font-medium">Implemented Location</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr>
                  <td className="py-3 px-4 font-medium text-slate-900">Mobile Frontend</td>
                  <td className="py-3 px-4 text-slate-600">React Native (Expo Go)</td>
                  <td className="py-3 px-4 font-mono text-xs text-slate-700">/mobile/App.tsx</td>
                </tr>
                <tr>
                  <td className="py-3 px-4 font-medium text-slate-900">Backend API</td>
                  <td className="py-3 px-4 text-slate-600">Python, FastAPI</td>
                  <td className="py-3 px-4 font-mono text-xs text-slate-700">/backend/app/main.py</td>
                </tr>
                <tr>
                  <td className="py-3 px-4 font-medium text-slate-900">Agentic AI</td>
                  <td className="py-3 px-4 text-slate-600">LangGraph + Gemini</td>
                  <td className="py-3 px-4 font-mono text-xs text-slate-700">/backend/app/agents/graph.py</td>
                </tr>
                <tr>
                  <td className="py-3 px-4 font-medium text-slate-900">Database</td>
                  <td className="py-3 px-4 text-slate-600">PostgreSQL, SQLAlchemy</td>
                  <td className="py-3 px-4 font-mono text-xs text-slate-700">/backend/app/models.py</td>
                </tr>
                <tr>
                  <td className="py-3 px-4 font-medium text-slate-900">Integrations &amp; Voice</td>
                  <td className="py-3 px-4 text-slate-600">Google Calendar/Tasks/Gmail, STT/TTS, Push</td>
                  <td className="py-3 px-4 font-mono text-xs text-slate-700">
                    /backend/app/services/google_workspace.py
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
