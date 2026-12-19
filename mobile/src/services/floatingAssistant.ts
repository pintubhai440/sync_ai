import { DeviceEventEmitter, NativeModules, Platform } from 'react-native';
import { getBackendUrl, getUserId } from './api';

interface NativeFloatingAssistant {
  checkPermissions: () => Promise<{
    overlay: boolean;
    accessibility: boolean;
    running: boolean;
  }>;
  requestOverlayPermission: () => void;
  requestAccessibilityPermission: () => void;
  startBubble: (backendUrl: string, userId: string, timezone: string) => Promise<boolean>;
  stopBubble: () => Promise<boolean>;
}

const NativeBridge = NativeModules.FloatingAssistantModule as
  | NativeFloatingAssistant
  | undefined;

export interface FloatingPermissionsState {
  available: boolean;
  overlay: boolean;
  accessibility: boolean;
  running: boolean;
}

export function isFloatingModuleAvailable(): boolean {
  return Platform.OS === 'android' && Boolean(NativeBridge);
}

export async function checkFloatingPermissions(): Promise<FloatingPermissionsState> {
  if (!isFloatingModuleAvailable() || !NativeBridge) {
    return { available: false, overlay: false, accessibility: false, running: false };
  }
  try {
    const res = await NativeBridge.checkPermissions();
    return {
      available: true,
      overlay: Boolean(res.overlay),
      accessibility: Boolean(res.accessibility),
      running: Boolean(res.running),
    };
  } catch {
    return { available: false, overlay: false, accessibility: false, running: false };
  }
}

export function openOverlayPermissionSettings(): void {
  if (isFloatingModuleAvailable() && NativeBridge) {
    NativeBridge.requestOverlayPermission();
  }
}

export function openAccessibilityPermissionSettings(): void {
  if (isFloatingModuleAvailable() && NativeBridge) {
    NativeBridge.requestAccessibilityPermission();
  }
}

export async function startFloatingBubble(): Promise<boolean> {
  if (!isFloatingModuleAvailable() || !NativeBridge) {
    throw new Error(
      'Floating Bubble overlay requires the Android APK build (not supported inside Expo Go).'
    );
  }
  const [backendUrl, userId] = await Promise.all([getBackendUrl(), getUserId()]);
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
  return NativeBridge.startBubble(backendUrl, userId, timezone);
}

export async function stopFloatingBubble(): Promise<boolean> {
  if (!isFloatingModuleAvailable() || !NativeBridge) {
    return true;
  }
  return NativeBridge.stopBubble();
}

export function subscribeScreenTextCaptured(
  callback: (capturedText: string) => void
): () => void {
  if (!isFloatingModuleAvailable()) {
    return () => {};
  }
  const sub = DeviceEventEmitter.addListener(
    'onScreenTextCaptured',
    (payload: { text?: string } | undefined) => {
      const txt = payload?.text?.trim();
      if (txt) callback(txt);
    }
  );
  return () => sub.remove();
}
