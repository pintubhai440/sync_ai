import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import {
  CheckCircle2,
  Cloud,
  Layers,
  Link2,
  RefreshCw,
  Server,
  SlidersHorizontal,
  Sparkles,
  Unlink,
} from 'lucide-react-native';
import { AgentPipelineCard } from '../components/AgentPipelineCard';
import {
  checkHealth,
  disconnectGoogleWorkspace,
  getBackendUrl,
  getGoogleAuthUrl,
  setBackendUrl,
  syncGoogleWorkspace,
} from '../services/api';
import {
  checkFloatingPermissions,
  openAccessibilityPermissionSettings,
  openOverlayPermissionSettings,
  startFloatingBubble,
  stopFloatingBubble,
  type FloatingPermissionsState,
} from '../services/floatingAssistant';
import { colors, elevation, radius, spacing } from '../theme/tokens';
import type { AgentRunRecord } from '../types';

interface Props {
  userName: string;
  googleIntegration: {
    oauth_configured_on_server: boolean;
    connected: boolean;
    connected_email: string | null;
    gmail_scope_ok?: boolean;
    gmail_error?: string | null;
  };
  agentRuns: AgentRunRecord[];
  refreshing: boolean;
  onRefresh: () => Promise<void>;
  onOpenOnboarding: () => void;
  onTestFloatingAssistant: (sampleText: string) => void;
}

export function IntegrationsScreen({
  userName,
  googleIntegration,
  agentRuns,
  refreshing,
  onRefresh,
  onOpenOnboarding,
  onTestFloatingAssistant,
}: Props) {
  const [urlInput, setUrlInput] = useState('');
  const [serverStatus, setServerStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [floatingPerms, setFloatingPerms] = useState<FloatingPermissionsState>({
    available: false,
    overlay: false,
    accessibility: false,
    running: false,
  });
  const [floatingNote, setFloatingNote] = useState<string | null>(null);
  const [sampleText, setSampleText] = useState('Meet at the venue tomorrow at 10:40 AM');

  const refreshFloatingPerms = async () => {
    const state = await checkFloatingPermissions();
    setFloatingPerms(state);
  };

  useEffect(() => {
    getBackendUrl().then(setUrlInput);
    void refreshFloatingPerms();
  }, []);

  const handleSaveAndTestServer = async () => {
    setBusy(true);
    setServerStatus(null);
    try {
      await setBackendUrl(urlInput);
      const health = await checkHealth();
      setServerStatus(
        `Connected (${health.agent_framework}) · Gemini: ${
          health.gemini_configured ? 'Ready' : 'Missing Key'
        }`
      );
      await onRefresh();
    } catch (err) {
      setServerStatus(err instanceof Error ? err.message : 'Connection failed');
    } finally {
      setBusy(false);
    }
  };

  const handleConnectGoogle = async () => {
    setBusy(true);
    try {
      const authUrl = await getGoogleAuthUrl();
      await WebBrowser.openBrowserAsync(authUrl);
      await onRefresh();
    } catch (err) {
      setServerStatus(err instanceof Error ? err.message : 'Could not open Google sign-in.');
    } finally {
      setBusy(false);
    }
  };

  const handleSync = async () => {
    setBusy(true);
    try {
      const res = await syncGoogleWorkspace();
      if (!res.synced) {
        setServerStatus(res.reason || 'Sync skipped');
      } else if (res.gmail_error) {
        setServerStatus(
          `Synced ${res.synced_events ?? 0} event(s), ${res.synced_tasks ?? 0} task(s). Gmail note: ${res.gmail_error}`
        );
      } else {
        setServerStatus(
          `Synced ${res.synced_events ?? 0} event(s), ${res.synced_tasks ?? 0} task(s), and ${res.synced_emails ?? 0} Gmail message(s).`
        );
      }
      await onRefresh();
    } catch (err) {
      setServerStatus(err instanceof Error ? err.message : 'Sync failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    setBusy(true);
    try {
      await disconnectGoogleWorkspace();
      setServerStatus('Disconnected Google account.');
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
    >
      <View>
        <Text style={styles.title}>Settings &amp; Integrations</Text>
        <Text style={styles.subtitle}>
          Connected Workspace apps, Railway FastAPI, and LangGraph audit log
        </Text>
      </View>

      {/* Profile & Onboarding Card */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <SlidersHorizontal size={16} color={colors.primary} />
          <Text style={styles.cardHeading}>Profile · {userName}</Text>
        </View>
        <Text style={styles.helperText}>
          Revisit the Welcome setup or connect additional workspace apps anytime.
        </Text>
        <TouchableOpacity style={styles.outlineBtn} onPress={onOpenOnboarding}>
          <Text style={styles.outlineBtnText}>Open Welcome &amp; App Setup</Text>
        </TouchableOpacity>
      </View>

      {/* Floating AI Assistant Overlay Card */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Layers size={16} color={colors.primary} />
          <Text style={styles.cardHeading}>Floating Assistant (Android Overlay)</Text>
        </View>
        <Text style={styles.helperText}>
          Floats a draggable Sync AI bubble over apps like WhatsApp. Reads visible screen text only when you explicitly tap it.
        </Text>

        {floatingPerms.available ? (
          <>
            <View style={styles.permRow}>
              <Text style={styles.permLabel}>
                Display over apps: {floatingPerms.overlay ? 'Granted' : 'Required'}
              </Text>
              {!floatingPerms.overlay && (
                <TouchableOpacity style={styles.miniBtn} onPress={openOverlayPermissionSettings}>
                  <Text style={styles.miniBtnText}>Grant</Text>
                </TouchableOpacity>
              )}
            </View>
            <View style={styles.permRow}>
              <Text style={styles.permLabel}>
                Screen Reader: {floatingPerms.accessibility ? 'Enabled' : 'Required'}
              </Text>
              {!floatingPerms.accessibility && (
                <TouchableOpacity
                  style={styles.miniBtn}
                  onPress={openAccessibilityPermissionSettings}
                >
                  <Text style={styles.miniBtnText}>Enable</Text>
                </TouchableOpacity>
              )}
            </View>

            <View style={styles.rowActions}>
              <TouchableOpacity
                style={floatingPerms.running ? styles.dangerBtn : styles.primaryBtnFlex}
                onPress={async () => {
                  setFloatingNote(null);
                  try {
                    if (floatingPerms.running) {
                      await stopFloatingBubble();
                      setFloatingNote('Floating bubble stopped.');
                    } else {
                      await startFloatingBubble();
                      setFloatingNote('Floating bubble started over other apps.');
                    }
                    await refreshFloatingPerms();
                  } catch (err) {
                    setFloatingNote(err instanceof Error ? err.message : 'Could not toggle bubble.');
                  }
                }}
              >
                <Text
                  style={
                    floatingPerms.running ? styles.dangerBtnText : styles.primaryBtnText
                  }
                >
                  {floatingPerms.running ? 'Stop Floating Bubble' : 'Start Floating Bubble'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.secondaryBtn}
                onPress={() => void refreshFloatingPerms()}
              >
                <RefreshCw size={14} color={colors.onPrimaryContainer} />
                <Text style={styles.secondaryBtnText}>Refresh</Text>
              </TouchableOpacity>
            </View>
          </>
        ) : (
          <Text style={styles.noteBanner}>
            System-wide Android bubble activates inside the EAS APK build. You can preview the live HITL card below right now.
          </Text>
        )}

        {!!floatingNote && <Text style={styles.statusText}>{floatingNote}</Text>}

        <View style={styles.simDivider} />
        <TextInput
          style={styles.input}
          value={sampleText}
          onChangeText={setSampleText}
          placeholder="Sample message text..."
          placeholderTextColor={colors.onSurfaceMuted}
        />
        <TouchableOpacity
          style={styles.outlineBtn}
          onPress={() => {
            if (sampleText.trim()) onTestFloatingAssistant(sampleText.trim());
          }}
        >
          <View style={styles.cardHeader}>
            <Sparkles size={14} color={colors.primary} />
            <Text style={styles.outlineBtnText}>Test Floating Approval Card</Text>
          </View>
        </TouchableOpacity>
      </View>

      {/* Google Workspace Card */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Cloud size={16} color={colors.primary} />
          <Text style={styles.cardHeading}>Google Workspace (Calendar, Tasks, Gmail)</Text>
        </View>

        {googleIntegration.connected ? (
          <View>
            <View style={styles.connectedRow}>
              <CheckCircle2 size={15} color={colors.success} />
              <Text style={styles.connectedText}>
                Connected as {googleIntegration.connected_email || 'Authorized User'}
              </Text>
            </View>
            {!!googleIntegration.gmail_error && (
              <Text style={styles.gmailWarnBanner}>{googleIntegration.gmail_error}</Text>
            )}
            <View style={styles.rowActions}>
              <TouchableOpacity style={styles.secondaryBtn} onPress={handleSync} disabled={busy}>
                <RefreshCw size={14} color={colors.onPrimaryContainer} />
                <Text style={styles.secondaryBtnText}>Sync Now</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.dangerBtn} onPress={handleDisconnect} disabled={busy}>
                <Unlink size={14} color={colors.error} />
                <Text style={styles.dangerBtnText}>Disconnect</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <View>
            <Text style={styles.helperText}>
              {googleIntegration.oauth_configured_on_server
                ? 'Authorize Calendar, Tasks, and Gmail read-sync for live conflict checks and trip/meeting extraction.'
                : 'Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET on Railway to enable Google OAuth.'}
            </Text>
            <TouchableOpacity
              style={[
                styles.primaryBtn,
                !googleIntegration.oauth_configured_on_server && styles.disabledBtn,
              ]}
              onPress={handleConnectGoogle}
              disabled={!googleIntegration.oauth_configured_on_server || busy}
            >
              <Link2 size={15} color={colors.onPrimary} />
              <Text style={styles.primaryBtnText}>Connect Google Account</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>

      {/* Railway FastAPI URL Card */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Server size={16} color={colors.primary} />
          <Text style={styles.cardHeading}>FastAPI Backend Endpoint</Text>
        </View>
        <TextInput
          style={styles.input}
          value={urlInput}
          onChangeText={setUrlInput}
          placeholder="https://your-app.up.railway.app"
          placeholderTextColor={colors.onSurfaceMuted}
          autoCapitalize="none"
          autoCorrect={false}
        />
        <TouchableOpacity style={styles.primaryBtn} onPress={handleSaveAndTestServer} disabled={busy}>
          {busy ? (
            <ActivityIndicator size="small" color={colors.onPrimary} />
          ) : (
            <Text style={styles.primaryBtnText}>Save &amp; Verify Connection</Text>
          )}
        </TouchableOpacity>
        {serverStatus && <Text style={styles.statusText}>{serverStatus}</Text>}
      </View>

      {/* Recent LangGraph Runs */}
      <Text style={styles.sectionLabel}>RECENT LANGGRAPH RUNS ({agentRuns.length})</Text>
      {agentRuns.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.helperText}>
            No agent runs recorded yet. Send a command from Home to inspect execution timing.
          </Text>
        </View>
      ) : (
        agentRuns.map((run) => (
          <View key={run.id} style={styles.card}>
            <Text style={styles.runMeta}>
              RUN #{run.id} · {run.input_mode.toUpperCase()} ·{' '}
              {new Date(run.created_at).toLocaleString()}
            </Text>
            <Text style={styles.runPrompt}>“{run.user_input}”</Text>
            <Text style={styles.runPlan}>{run.coordinator_plan}</Text>
            <AgentPipelineCard trace={run.trace} />
          </View>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: spacing.page, paddingTop: 12, paddingBottom: 32, gap: 14 },
  title: {
    fontSize: 22,
    lineHeight: 28,
    letterSpacing: -0.4,
    fontWeight: '700',
    color: colors.onSurface,
  },
  subtitle: {
    fontSize: 12.5,
    color: colors.onSurfaceMuted,
    marginTop: 2,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    gap: 10,
    ...elevation.card,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cardHeading: {
    fontSize: 14.5,
    fontWeight: '700',
    color: colors.onSurface,
  },
  helperText: {
    fontSize: 13,
    color: colors.onSurfaceMuted,
    lineHeight: 19,
  },
  outlineBtn: {
    minHeight: 44,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  outlineBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.onSurface,
  },
  input: {
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 14,
    height: 46,
    fontSize: 13.5,
    color: colors.onSurface,
  },
  primaryBtn: {
    minHeight: 44,
    borderRadius: radius.sm,
    backgroundColor: colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  disabledBtn: {
    backgroundColor: colors.onSurfaceMuted,
  },
  primaryBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.onPrimary,
  },
  statusText: {
    fontSize: 12.5,
    fontWeight: '500',
    color: colors.onPrimaryContainer,
  },
  connectedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.successContainer,
    borderWidth: 1,
    borderColor: colors.successBorder,
    borderRadius: radius.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 10,
  },
  connectedText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.onSuccessContainer,
    flex: 1,
  },
  gmailWarnBanner: {
    fontSize: 12.5,
    lineHeight: 18,
    color: colors.onWarningContainer,
    backgroundColor: colors.warningContainer,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    borderRadius: radius.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 10,
  },
  rowActions: {
    flexDirection: 'row',
    gap: 8,
  },
  secondaryBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: radius.sm,
    backgroundColor: colors.primaryContainer,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secondaryBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.primary,
  },
  dangerBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: radius.sm,
    backgroundColor: colors.errorContainer,
    borderWidth: 1,
    borderColor: colors.errorBorder,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  dangerBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.error,
  },
  sectionLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.onSurfaceSecondary,
    marginTop: 4,
  },
  runMeta: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.onSurfaceMuted,
    fontVariant: ['tabular-nums'],
  },
  runPrompt: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.onSurface,
  },
  runPlan: {
    fontSize: 12.5,
    color: colors.onSurfaceSecondary,
  },
  permRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  permLabel: {
    fontSize: 12.5,
    fontWeight: '500',
    color: colors.onSurface,
  },
  miniBtn: {
    backgroundColor: colors.primaryContainer,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: radius.xs,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  miniBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.primary,
  },
  primaryBtnFlex: {
    flex: 1.5,
    minHeight: 44,
    borderRadius: radius.sm,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  noteBanner: {
    fontSize: 12.5,
    color: colors.onSurfaceMuted,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    padding: 12,
    lineHeight: 18,
  },
  simDivider: {
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
    marginTop: 2,
  },
});
