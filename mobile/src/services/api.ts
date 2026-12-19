import AsyncStorage from '@react-native-async-storage/async-storage';
import type {
  AssistantAnalyzeResponse,
  AssistantCommitAction,
  CoordinateResponse,
  DashboardResponse,
  ModifiedEventInput,
} from '../types';

const STORAGE_URL_KEY = 'taskpilot_backend_url';
const STORAGE_USER_KEY = 'taskpilot_user_id';
const STORAGE_NAME_KEY = 'syncai_user_name';
const STORAGE_ONBOARDED_KEY = 'syncai_onboarded';
const DEFAULT_API_URL =
  process.env.EXPO_PUBLIC_API_URL || 'https://syncai-production-1b132e52.up.railway.app';

export async function getBackendUrl(): Promise<string> {
  const saved = await AsyncStorage.getItem(STORAGE_URL_KEY);
  return (saved || DEFAULT_API_URL).replace(/\/+$/, '');
}

export async function setBackendUrl(url: string): Promise<string> {
  const cleaned = url.trim().replace(/\/+$/, '');
  await AsyncStorage.setItem(STORAGE_URL_KEY, cleaned);
  return cleaned;
}

export async function getUserId(): Promise<string> {
  const saved = await AsyncStorage.getItem(STORAGE_USER_KEY);
  if (saved) return saved;
  const generated = 'mobile-user-01';
  await AsyncStorage.setItem(STORAGE_USER_KEY, generated);
  return generated;
}

export async function getUserName(): Promise<string> {
  const saved = await AsyncStorage.getItem(STORAGE_NAME_KEY);
  return saved?.trim() || 'Alex';
}

export async function setUserName(name: string): Promise<string> {
  const cleaned = name.trim() || 'Alex';
  await AsyncStorage.setItem(STORAGE_NAME_KEY, cleaned);
  return cleaned;
}

export async function hasCompletedOnboarding(): Promise<boolean> {
  const flag = await AsyncStorage.getItem(STORAGE_ONBOARDED_KEY);
  return flag === 'true';
}

export async function setCompletedOnboarding(done: boolean): Promise<void> {
  await AsyncStorage.setItem(STORAGE_ONBOARDED_KEY, done ? 'true' : 'false');
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const baseUrl = await getBackendUrl();
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { detail: text };
  }
  if (!res.ok) {
    throw new Error(String(data.detail || `Request failed (${res.status})`));
  }
  return data as T;
}

export async function checkHealth(): Promise<{
  status: string;
  gemini_configured: boolean;
  google_oauth_configured: boolean;
  agent_framework: string;
}> {
  return requestJson('/health');
}

export async function fetchDashboard(): Promise<DashboardResponse> {
  const userId = await getUserId();
  return requestJson(`/api/dashboard?user_id=${encodeURIComponent(userId)}`);
}

export async function registerPushToken(token: string | null, displayName?: string): Promise<void> {
  const userId = await getUserId();
  const name = displayName || (await getUserName());
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
  await requestJson('/api/users/session', {
    method: 'POST',
    body: JSON.stringify({
      user_id: userId,
      email: `${userId}@syncai.app`,
      name,
      timezone_name: timezone,
      expo_push_token: token,
    }),
  });
}

export async function runCoordinator(
  instruction: string,
  inputMode: 'text' | 'voice' = 'text'
): Promise<CoordinateResponse> {
  const userId = await getUserId();
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
  return requestJson('/api/agent/coordinate', {
    method: 'POST',
    body: JSON.stringify({
      user_id: userId,
      instruction,
      input_mode: inputMode,
      timezone_name: timezone,
    }),
  });
}

export async function uploadVoiceAndCoordinate(audioUri: string): Promise<{
  transcript: string;
  coordination: CoordinateResponse | null;
}> {
  const baseUrl = await getBackendUrl();
  const userId = await getUserId();
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';

  const formData = new FormData();
  formData.append('audio', {
    uri: audioUri,
    name: 'voice-command.m4a',
    type: 'audio/mp4',
  } as unknown as Blob);
  formData.append('user_id', userId);
  formData.append('timezone_name', timezone);
  formData.append('auto_coordinate', 'true');

  const res = await fetch(`${baseUrl}/api/voice/transcribe`, {
    method: 'POST',
    body: formData,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.detail || `Voice transcription failed (${res.status})`);
  }
  return data;
}

export async function decideApproval(
  approvalId: number,
  decision: 'approve' | 'reject'
): Promise<{
  approval_id: number;
  status: string;
  message?: string;
  reminder?: { id: number; title: string; remind_at: string };
}> {
  const userId = await getUserId();
  return requestJson(`/api/approvals/${approvalId}/decide`, {
    method: 'POST',
    body: JSON.stringify({ user_id: userId, decision }),
  });
}

export async function updateTaskStatus(
  taskId: number,
  status: 'pending' | 'in_progress' | 'completed'
): Promise<void> {
  const userId = await getUserId();
  await requestJson(`/api/tasks/${taskId}`, {
    method: 'PATCH',
    body: JSON.stringify({ user_id: userId, status }),
  });
}

export async function createQuickTask(
  title: string,
  priority: 'high' | 'medium' | 'low' = 'medium',
  description = ''
): Promise<void> {
  const userId = await getUserId();
  await requestJson('/api/tasks', {
    method: 'POST',
    body: JSON.stringify({
      user_id: userId,
      title,
      description,
      priority,
    }),
  });
}

export async function createQuickEvent(
  title: string,
  startIso: string,
  endIso: string,
  location: string
): Promise<void> {
  const userId = await getUserId();
  await requestJson('/api/events', {
    method: 'POST',
    body: JSON.stringify({
      user_id: userId,
      title,
      start_time: startIso,
      end_time: endIso,
      location,
    }),
  });
}

export async function getGoogleAuthUrl(): Promise<string> {
  const userId = await getUserId();
  const data = await requestJson<{ auth_url: string }>(
    `/api/integrations/google/auth-url?user_id=${encodeURIComponent(userId)}`
  );
  return data.auth_url;
}

export async function syncGoogleWorkspace(): Promise<{
  synced: boolean;
  synced_events?: number;
  synced_tasks?: number;
  reason?: string;
}> {
  const userId = await getUserId();
  return requestJson(`/api/integrations/google/sync?user_id=${encodeURIComponent(userId)}`, {
    method: 'POST',
  });
}

export async function disconnectGoogleWorkspace(): Promise<void> {
  const userId = await getUserId();
  await requestJson(`/api/integrations/google/disconnect?user_id=${encodeURIComponent(userId)}`, {
    method: 'POST',
  });
}

export async function analyzeAssistantScreen(
  rawText: string,
  currentTimestamp?: string
): Promise<AssistantAnalyzeResponse> {
  const userId = await getUserId();
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
  return requestJson('/api/assistant/analyze', {
    method: 'POST',
    body: JSON.stringify({
      user_id: userId,
      raw_text: rawText,
      current_timestamp: currentTimestamp || new Date().toISOString(),
      timezone,
    }),
  });
}

export async function commitAssistantProposal(
  approvalId: number,
  action: AssistantCommitAction,
  modifiedEvent?: ModifiedEventInput
): Promise<{
  approval_id: number;
  status: string;
  action: string;
  message: string;
}> {
  const userId = await getUserId();
  return requestJson('/api/assistant/commit', {
    method: 'POST',
    body: JSON.stringify({
      approval_id: approvalId,
      user_id: userId,
      action,
      modified_event: modifiedEvent,
    }),
  });
}
