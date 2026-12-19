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
import { CheckCircle2, Cloud, Link2, RefreshCw, Server, Unlink } from 'lucide-react-native';
import { AgentPipelineCard } from '../components/AgentPipelineCard';
import {
  checkHealth,
  disconnectGoogleWorkspace,
  getBackendUrl,
  getGoogleAuthUrl,
  setBackendUrl,
  syncGoogleWorkspace,
} from '../services/api';
import type { AgentRunRecord } from '../types';

interface Props {
  googleIntegration: {
    oauth_configured_on_server: boolean;
    connected: boolean;
    connected_email: string | null;
  };
  agentRuns: AgentRunRecord[];
  refreshing: boolean;
  onRefresh: () => Promise<void>;
}

export function IntegrationsScreen({
  googleIntegration,
  agentRuns,
  refreshing,
  onRefresh,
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
      <Text style={styles.title}>Connected Apps & Trace</Text>
      <Text style={styles.subtitle}>
        Railway FastAPI endpoint, Google Workspace OAuth, and LangGraph audit log
      </Text>

      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Server size={18} color="#1D4ED8" />
          <Text style={styles.cardHeading}>Railway / FastAPI Backend URL</Text>
        </View>
        <TextInput
          style={styles.input}
          value={urlInput}
          onChangeText={setUrlInput}
          placeholder="https://your-app.up.railway.app"
          autoCapitalize="none"
          autoCorrect={false}
        />
        <TouchableOpacity style={styles.primaryBtn} onPress={handleSaveAndTestServer} disabled={busy}>
          {busy ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text style={styles.primaryBtnText}>Save & Verify Connection</Text>
          )}
        </TouchableOpacity>
        {serverStatus && <Text style={styles.statusText}>{serverStatus}</Text>}
      </View>

      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Cloud size={18} color="#1D4ED8" />
          <Text style={styles.cardHeading}>Google Workspace (Calendar, Tasks, Gmail)</Text>
        </View>

        {googleIntegration.connected ? (
          <View>
            <View style={styles.connectedRow}>
              <CheckCircle2 size={16} color="#16A34A" />
              <Text style={styles.connectedText}>
                Connected as {googleIntegration.connected_email || 'Authorized User'}
              </Text>
            </View>
            <View style={styles.rowActions}>
              <TouchableOpacity style={styles.secondaryBtn} onPress={handleSync} disabled={busy}>
                <RefreshCw size={15} color="#1D4ED8" />
                <Text style={styles.secondaryBtnText}>Sync Now</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.dangerBtn} onPress={handleDisconnect} disabled={busy}>
                <Unlink size={15} color="#B91C1C" />
                <Text style={styles.dangerBtnText}>Disconnect</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <View>
            <Text style={styles.helperText}>
              {googleIntegration.oauth_configured_on_server
                ? 'Authorize read/write access so specialized agents can retrieve Calendar events, Gmail alerts, and Google Tasks.'
                : 'Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Railway variables to enable Google Workspace OAuth.'}
            </Text>
            <TouchableOpacity
              style={[
                styles.primaryBtn,
                !googleIntegration.oauth_configured_on_server && styles.disabledBtn,
              ]}
              onPress={handleConnectGoogle}
              disabled={!googleIntegration.oauth_configured_on_server || busy}
            >
              <Link2 size={16} color="#FFFFFF" />
              <Text style={styles.primaryBtnText}>Connect Google Account</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>

      <Text style={styles.sectionTitle}>Recent LangGraph Runs ({agentRuns.length})</Text>
      {agentRuns.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.helperText}>
            No agent runs recorded in PostgreSQL yet. Send a text or voice request from the Ask AI tab.
          </Text>
        </View>
      ) : (
        agentRuns.map((run) => (
          <View key={run.id} style={styles.runCard}>
            <Text style={styles.runMeta}>
              Run #{run.id} · {run.input_mode.toUpperCase()} ·{' '}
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
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  content: { padding: 16, paddingBottom: 32 },
  title: { fontSize: 22, fontWeight: '700', color: '#0F172A' },
  subtitle: { fontSize: 13, color: '#64748B', marginTop: 2, marginBottom: 14 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 16,
    marginBottom: 12,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  cardHeading: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  input: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 44,
    fontSize: 14,
    color: '#0F172A',
    marginBottom: 10,
  },
  primaryBtn: {
    height: 44,
    borderRadius: 10,
    backgroundColor: '#1D4ED8',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  disabledBtn: { backgroundColor: '#94A3B8' },
  primaryBtnText: { fontSize: 14, fontWeight: '600', color: '#FFFFFF' },
  statusText: { marginTop: 10, fontSize: 13, color: '#1E3A8A', fontWeight: '500' },
  helperText: { fontSize: 13, color: '#475569', lineHeight: 19, marginBottom: 12 },
  connectedRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  connectedText: { fontSize: 14, fontWeight: '600', color: '#15803D' },
  rowActions: { flexDirection: 'row', gap: 10 },
  secondaryBtn: {
    flex: 1,
    height: 40,
    borderRadius: 10,
    backgroundColor: '#EFF6FF',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secondaryBtnText: { fontSize: 13, fontWeight: '600', color: '#1D4ED8' },
  dangerBtn: {
    flex: 1,
    height: 40,
    borderRadius: 10,
    backgroundColor: '#FEF2F2',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  dangerBtnText: { fontSize: 13, fontWeight: '600', color: '#B91C1C' },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: '#0F172A', marginTop: 6, marginBottom: 10 },
  runCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    marginBottom: 12,
  },
  runMeta: { fontSize: 11, fontWeight: '600', color: '#64748B', fontVariant: ['tabular-nums'] },
  runPrompt: { fontSize: 14, fontWeight: '600', color: '#0F172A', marginTop: 4 },
  runPlan: { fontSize: 13, color: '#475569', marginTop: 4 },
});
