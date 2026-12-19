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
  Link2,
  RefreshCw,
  Server,
  SlidersHorizontal,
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
import { colors, radius, spacing } from '../theme/tokens';
import type { AgentRunRecord } from '../types';

interface Props {
  userName: string;
  googleIntegration: {
    oauth_configured_on_server: boolean;
    connected: boolean;
    connected_email: string | null;
  };
  agentRuns: AgentRunRecord[];
  refreshing: boolean;
  onRefresh: () => Promise<void>;
  onOpenOnboarding: () => void;
}

export function IntegrationsScreen({
  userName,
  googleIntegration,
  agentRuns,
  refreshing,
  onRefresh,
  onOpenOnboarding,
}: Props) {
  const [urlInput, setUrlInput] = useState('');
  const [serverStatus, setServerStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getBackendUrl().then(setUrlInput);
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
      setServerStatus(
        res.synced
          ? `Synced ${res.synced_events ?? 0} event(s) and ${res.synced_tasks ?? 0} task(s).`
          : res.reason || 'Sync skipped'
      );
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
  content: { paddingHorizontal: spacing.page, paddingTop: 4, paddingBottom: 32, gap: 14 },
  title: {
    fontSize: 22,
    lineHeight: 28,
    letterSpacing: -0.3,
    fontWeight: '500',
    color: colors.onSurface,
  },
  subtitle: {
    fontSize: 12,
    color: colors.onSurfaceMuted,
    marginTop: 2,
  },
  card: {
    backgroundColor: colors.surfaceSubtle,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    gap: 10,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cardHeading: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.onSurface,
  },
  helperText: {
    fontSize: 13,
    color: colors.onSurfaceMuted,
    lineHeight: 19,
  },
  outlineBtn: {
    height: 40,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  outlineBtnText: {
    fontSize: 13,
    fontWeight: '500',
    color: colors.onSurface,
  },
  input: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 12,
    height: 44,
    fontSize: 13,
    color: colors.onSurface,
  },
  primaryBtn: {
    height: 42,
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
    fontSize: 13,
    fontWeight: '500',
    color: colors.onPrimary,
  },
  statusText: {
    fontSize: 12,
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
    borderRadius: radius.xs,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 10,
  },
  connectedText: {
    fontSize: 13,
    fontWeight: '500',
    color: colors.onSuccessContainer,
    flex: 1,
  },
  rowActions: {
    flexDirection: 'row',
    gap: 8,
  },
  secondaryBtn: {
    flex: 1,
    height: 38,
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
    fontSize: 13,
    fontWeight: '500',
    color: colors.onPrimaryContainer,
  },
  dangerBtn: {
    flex: 1,
    height: 38,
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
    fontSize: 13,
    fontWeight: '500',
    color: colors.error,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.4,
    color: colors.onSurfaceMuted,
    marginTop: 4,
  },
  runMeta: {
    fontSize: 11,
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
    fontSize: 12,
    color: colors.onSurfaceMuted,
  },
});
