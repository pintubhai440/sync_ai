import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type {
  AssistantAnalyzeResponse,
  AssistantCommitAction,
  ChatHistoryTurn,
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
  inputMode: 'text' | 'voice' = 'text',
  chatHistory: ChatHistoryTurn[] = []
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
      chat_history: chatHistory.slice(-8),
    }),
  });
}

function inferAudioFileMeta(audioUri: string): { name: string; type: string } {
  const cleanUri = audioUri.split('?')[0].toLowerCase();
  if (cleanUri.endsWith('.webm')) return { name: 'voice-command.webm', type: 'audio/webm' };
  if (cleanUri.endsWith('.wav')) return { name: 'voice-command.wav', type: 'audio/wav' };
  if (cleanUri.endsWith('.ogg')) return { name: 'voice-command.ogg', type: 'audio/ogg' };
  if (cleanUri.endsWith('.aac')) return { name: 'voice-command.aac', type: 'audio/aac' };
  if (cleanUri.endsWith('.mp3')) return { name: 'voice-command.mp3', type: 'audio/mpeg' };
  if (cleanUri.endsWith('.3gp')) return { name: 'voice-command.3gp', type: 'audio/3gpp' };
  return { name: 'voice-command.m4a', type: 'audio/mp4' };
}

function readUriAsBase64(uri: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.onerror = () => reject(new Error('Could not read recorded audio file from device.'));
    xhr.onload = () => {
      const blob = xhr.response as Blob | null;
      if (!blob) {
        reject(new Error('Recorded audio buffer is empty.'));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Failed to encode recorded audio.'));
      reader.onloadend = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const commaIdx = result.indexOf(',');
        const base64 = commaIdx >= 0 ? result.slice(commaIdx + 1) : result;
        if (!base64) {
          reject(new Error('Encoded voice audio was empty.'));
          return;
        }
        resolve(base64);
      };
      reader.readAsDataURL(blob);
    };
    xhr.responseType = 'blob';
    xhr.open('GET', uri, true);
    xhr.send(null);
  });
}

function uploadMultipartWithXhr(
  url: string,
  formData: FormData
): Promise<{
  transcript: string;
  coordination: CoordinateResponse | null;
}> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);
    xhr.onerror = () => reject(new Error('Network error while uploading voice command.'));
    xhr.onload = () => {
      const rawText = xhr.responseText || '';
      let data: Record<string, unknown> = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        data = { detail: rawText || `Voice transcription failed (${xhr.status})` };
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new Error(String(data.detail || `Voice transcription failed (${xhr.status})`)));
        return;
      }
      resolve(
        data as {
          transcript: string;
          coordination: CoordinateResponse | null;
        }
      );
    };
    xhr.send(formData);
  });
}

export async function uploadVoiceAndCoordinate(
  audioUri: string,
  chatHistory: ChatHistoryTurn[] = []
): Promise<{
  transcript: string;
  coordination: CoordinateResponse | null;
}> {
  const baseUrl = await getBackendUrl();
  const userId = await getUserId();
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
  const { name, type } = inferAudioFileMeta(audioUri);
  const recentHistory = chatHistory.slice(-8);

  if (Platform.OS === 'web' && (audioUri.startsWith('blob:') || audioUri.startsWith('http'))) {
    const formData = new FormData();
    const audioResp = await fetch(audioUri);
    const blob = await audioResp.blob();
    formData.append('audio', blob, name);
    formData.append('user_id', userId);
    formData.append('timezone_name', timezone);
    formData.append('auto_coordinate', 'true');
    formData.append('chat_history_json', JSON.stringify(recentHistory));
    return uploadMultipartWithXhr(`${baseUrl}/api/voice/transcribe`, formData);
  }

  let audioBase64: string | null = null;
  let readErr: unknown = null;
  try {
    audioBase64 = await readUriAsBase64(audioUri);
  } catch (err) {
    readErr = err;
  }

  if (audioBase64) {
    try {
      return await requestJson<{
        transcript: string;
        coordination: CoordinateResponse | null;
      }>('/api/voice/transcribe-base64', {
        method: 'POST',
        body: JSON.stringify({
          user_id: userId,
          audio_base64: audioBase64,
          mime_type: type,
          timezone_name: timezone,
          auto_coordinate: true,
          chat_history: recentHistory,
        }),
      });
    } catch (apiErr) {
      const msg = apiErr instanceof Error ? apiErr.message.toLowerCase() : '';
      if (!msg.includes('404') && !msg.includes('not found') && !msg.includes('405')) {
        throw apiErr;
      }
    }
  }

  // Fallback to React Native native XMLHttpRequest multipart if blob encoding failed or backend lacks base64 route
  const formData = new FormData();
  formData.append('audio', {
    uri: audioUri,
    name,
    type,
  } as unknown as Blob);
  formData.append('user_id', userId);
  formData.append('timezone_name', timezone);
  formData.append('auto_coordinate', 'true');
  formData.append('chat_history_json', JSON.stringify(recentHistory));

  try {
    return await uploadMultipartWithXhr(`${baseUrl}/api/voice/transcribe`, formData);
  } catch (xhrErr) {
    if (xhrErr instanceof Error) {
      throw xhrErr;
    }
    throw readErr instanceof Error ? readErr : new Error('Voice upload failed.');
  }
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
  synced_emails?: number;
  gmail_scope_ok?: boolean;
  gmail_error?: string | null;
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
