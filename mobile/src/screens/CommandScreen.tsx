import React, { useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';
import * as Speech from 'expo-speech';
import {
  AlertTriangle,
  Check,
  Mic,
  Send,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react-native';
import { AgentPipelineCard } from '../components/AgentPipelineCard';
import {
  decideApproval,
  runCoordinator,
  uploadVoiceAndCoordinate,
} from '../services/api';
import { scheduleLocalReminderNotification } from '../services/notifications';
import type { CoordinateResponse } from '../types';

interface Props {
  onRefreshDashboard: () => Promise<void>;
}

const QUICK_PROMPTS = [
  'Check my schedule today, detect any conflicts, and suggest priorities.',
  'Schedule a 45-min Project Demo Prep tomorrow at 11 AM and set a reminder 15 mins before.',
  'Review my tasks and emails and create a focused evening study plan.',
];

export function CommandScreen({ onRefreshDashboard }: Props) {
  const [instruction, setInstruction] = useState('');
  const [loading, setLoading] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastTranscript, setLastTranscript] = useState<string | null>(null);
  const [result, setResult] = useState<CoordinateResponse | null>(null);
  const [decidingId, setDecidingId] = useState<number | null>(null);

  const speakSummary = (text: string) => {
    if (!voiceEnabled || !text) return;
    Speech.stop();
    Speech.speak(text, { language: 'en-US', rate: 1.0 });
  };

  const handleRunText = async (customText?: string) => {
    const query = (customText ?? instruction).trim();
    if (!query || loading) return;
    setErrorMsg(null);
    setLoading(true);
    setLastTranscript(null);
    try {
      const response = await runCoordinator(query, 'text');
      setResult(response);
      if (!customText) setInstruction('');
      speakSummary(response.voice_summary);
      await onRefreshDashboard();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Coordination failed');
    } finally {
      setLoading(false);
    }
  };

  const startVoiceRecording = async () => {
    try {
      setErrorMsg(null);
      const perm = await AudioModule.requestRecordingPermissionsAsync();
      if (!perm.granted) {
        setErrorMsg('Microphone permission is required for voice commands.');
        return;
      }
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });
      await audioRecorder.prepareToRecordAsync();
      audioRecorder.record();
      setIsRecording(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not start microphone.');
    }
  };

  const stopVoiceRecording = async () => {
    if (!isRecording) return;
    setLoading(true);
    setIsRecording(false);
    try {
      await audioRecorder.stop();
      const uri = audioRecorder.uri;
      await setAudioModeAsync({ allowsRecording: false });

      if (!uri) throw new Error('Audio recording failed to save.');
      const res = await uploadVoiceAndCoordinate(uri);
      setLastTranscript(res.transcript);
      if (res.coordination) {
        setResult(res.coordination);
        speakSummary(res.coordination.voice_summary);
      }
      await onRefreshDashboard();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Voice processing failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleApproval = async (approvalId: number, decision: 'approve' | 'reject') => {
    setDecidingId(approvalId);
    setErrorMsg(null);
    try {
      const res = await decideApproval(approvalId, decision);
      if (decision === 'approve' && res.reminder) {
        await scheduleLocalReminderNotification(res.reminder.title, res.reminder.remind_at);
      }
      setResult((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          pending_approvals: prev.pending_approvals.map((item) =>
            item.id === approvalId
              ? {
                  ...item,
                  status: res.status,
                  execution_result: res.message || '',
                }
              : item
          ),
        };
      });
      await onRefreshDashboard();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update approval.');
    } finally {
      setDecidingId(null);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.topRow}>
        <View>
          <Text style={styles.title}>Coordinator Agent</Text>
          <Text style={styles.subtitle}>
            Text or voice planning with conflict checks and approval gates
          </Text>
        </View>
        <TouchableOpacity
          style={styles.ttsToggle}
          onPress={() => {
            if (voiceEnabled) Speech.stop();
            setVoiceEnabled(!voiceEnabled);
          }}
        >
          {voiceEnabled ? (
            <Volume2 size={20} color="#1D4ED8" />
          ) : (
            <VolumeX size={20} color="#64748B" />
          )}
        </TouchableOpacity>
      </View>

      <View style={styles.composerCard}>
        <TextInput
          style={styles.input}
          placeholder="Tell your coordinator what to plan, check, or remind..."
          placeholderTextColor="#94A3B8"
          multiline
          value={instruction}
          onChangeText={setInstruction}
        />
        <View style={styles.composerActions}>
          <TouchableOpacity
            style={[styles.micBtn, isRecording && styles.micBtnActive]}
            onPress={isRecording ? stopVoiceRecording : startVoiceRecording}
            disabled={loading}
          >
            {isRecording ? (
              <Square size={18} color="#FFFFFF" />
            ) : (
              <Mic size={18} color="#1D4ED8" />
            )}
            <Text style={[styles.micLabel, isRecording && styles.micLabelActive]}>
              {isRecording ? 'Stop & Run' : 'Voice'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.sendBtn, (!instruction.trim() || loading) && styles.sendBtnDisabled]}
            onPress={() => handleRunText()}
            disabled={!instruction.trim() || loading}
          >
            {loading ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <>
                <Send size={16} color="#FFFFFF" />
                <Text style={styles.sendLabel}>Coordinate</Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.promptRow}>
        {QUICK_PROMPTS.map((q, idx) => (
          <TouchableOpacity
            key={idx}
            style={styles.promptCard}
            onPress={() => handleRunText(q)}
            disabled={loading}
          >
            <Text style={styles.promptText} numberOfLines={2}>
              {q}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {errorMsg && (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{errorMsg}</Text>
        </View>
      )}

      {lastTranscript && (
        <View style={styles.transcriptBox}>
          <Text style={styles.transcriptLabel}>Voice Transcript</Text>
          <Text style={styles.transcriptValue}>“{lastTranscript}”</Text>
        </View>
      )}

      {result && (
        <View style={styles.resultSection}>
          <View style={styles.replyCard}>
            <Text style={styles.replyLabel}>Coordinator Summary</Text>
            <Text style={styles.replyText}>{result.assistant_reply}</Text>
            <Text style={styles.metaLine}>
              Plan: {result.coordinator_plan}
            </Text>
          </View>

          {result.conflicts_detected.length > 0 && (
            <View style={styles.conflictCard}>
              <View style={styles.conflictHeader}>
                <AlertTriangle size={18} color="#DC2626" />
                <Text style={styles.conflictTitle}>
                  {result.conflicts_detected.length} Scheduling Conflict(s) Detected
                </Text>
              </View>
              {result.conflicts_detected.map((c, idx) => (
                <View key={idx} style={styles.conflictItem}>
                  <Text style={styles.conflictName}>
                    {c.title} · {c.severity.toUpperCase()}
                  </Text>
                  <Text style={styles.conflictReason}>{c.reason}</Text>
                  <Text style={styles.conflictFix}>Suggested fix: {c.resolution}</Text>
                </View>
              ))}
            </View>
          )}

          {result.pending_approvals.length > 0 && (
            <View style={styles.approvalsBlock}>
              <Text style={styles.sectionHeading}>
                Actions Requiring Your Approval ({result.pending_approvals.length})
              </Text>
              {result.pending_approvals.map((app) => {
                const isPending = app.status === 'pending';
                const isBusy = decidingId === app.id;
                return (
                  <View key={app.id} style={styles.approvalCard}>
                    <Text style={styles.approvalMeta}>
                      {app.agent_name} · {app.priority.toUpperCase()} PRIORITY
                    </Text>
                    <Text style={styles.approvalSummary}>{app.summary}</Text>
                    {!!app.conflict_warning && (
                      <Text style={styles.approvalWarn}>{app.conflict_warning}</Text>
                    )}

                    {isPending ? (
                      <View style={styles.approvalActions}>
                        <TouchableOpacity
                          style={styles.rejectBtn}
                          onPress={() => handleApproval(app.id, 'reject')}
                          disabled={isBusy}
                        >
                          <X size={16} color="#475569" />
                          <Text style={styles.rejectText}>Reject</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.approveBtn}
                          onPress={() => handleApproval(app.id, 'approve')}
                          disabled={isBusy}
                        >
                          {isBusy ? (
                            <ActivityIndicator size="small" color="#FFFFFF" />
                          ) : (
                            <>
                              <Check size={16} color="#FFFFFF" />
                              <Text style={styles.approveText}>Approve & Execute</Text>
                            </>
                          )}
                        </TouchableOpacity>
                      </View>
                    ) : (
                      <Text style={styles.resolvedStatus}>
                        Status: {app.status.toUpperCase()} — {app.execution_result || 'Done'}
                      </Text>
                    )}
                  </View>
                );
              })}
            </View>
          )}

          <AgentPipelineCard trace={result.trace} />
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  content: { padding: 16, paddingBottom: 32 },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 14,
  },
  title: { fontSize: 22, fontWeight: '700', color: '#0F172A' },
  subtitle: { fontSize: 13, color: '#64748B', marginTop: 2 },
  ttsToggle: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  composerCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
  },
  input: {
    minHeight: 76,
    fontSize: 15,
    color: '#0F172A',
    textAlignVertical: 'top',
  },
  composerActions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  micBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    height: 42,
    borderRadius: 10,
    backgroundColor: '#EFF6FF',
  },
  micBtnActive: {
    backgroundColor: '#DC2626',
  },
  micLabel: { fontSize: 14, fontWeight: '600', color: '#1D4ED8' },
  micLabelActive: { color: '#FFFFFF' },
  sendBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 18,
    height: 42,
    borderRadius: 10,
    backgroundColor: '#1D4ED8',
  },
  sendBtnDisabled: { backgroundColor: '#94A3B8' },
  sendLabel: { fontSize: 14, fontWeight: '600', color: '#FFFFFF' },
  promptRow: { marginTop: 12, marginBottom: 4 },
  promptCard: {
    width: 230,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    marginRight: 10,
  },
  promptText: { fontSize: 12, color: '#334155', lineHeight: 17 },
  errorBox: {
    marginTop: 12,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 12,
    padding: 12,
  },
  errorText: { fontSize: 13, color: '#B91C1C' },
  transcriptBox: {
    marginTop: 12,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    padding: 12,
  },
  transcriptLabel: { fontSize: 11, fontWeight: '700', color: '#64748B', marginBottom: 2 },
  transcriptValue: { fontSize: 14, color: '#0F172A', fontStyle: 'italic' },
  resultSection: { marginTop: 12 },
  replyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 16,
  },
  replyLabel: { fontSize: 12, fontWeight: '700', color: '#1D4ED8', marginBottom: 6 },
  replyText: { fontSize: 15, lineHeight: 22, color: '#0F172A' },
  metaLine: { fontSize: 12, color: '#64748B', marginTop: 10 },
  conflictCard: {
    marginTop: 12,
    backgroundColor: '#FFFBEB',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#FDE68A',
    padding: 14,
  },
  conflictHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  conflictTitle: { fontSize: 14, fontWeight: '700', color: '#92400E' },
  conflictItem: { marginTop: 6, paddingTop: 6, borderTopWidth: 1, borderTopColor: '#FDE68A' },
  conflictName: { fontSize: 13, fontWeight: '700', color: '#78350F' },
  conflictReason: { fontSize: 13, color: '#78350F', marginTop: 2 },
  conflictFix: { fontSize: 13, fontWeight: '600', color: '#1E3A8A', marginTop: 3 },
  approvalsBlock: { marginTop: 14 },
  sectionHeading: { fontSize: 14, fontWeight: '700', color: '#0F172A', marginBottom: 8 },
  approvalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    padding: 14,
    marginBottom: 10,
  },
  approvalMeta: { fontSize: 11, fontWeight: '600', color: '#64748B', marginBottom: 4 },
  approvalSummary: { fontSize: 15, fontWeight: '600', color: '#0F172A' },
  approvalWarn: { fontSize: 12, color: '#B45309', marginTop: 4 },
  approvalActions: { flexDirection: 'row', gap: 10, marginTop: 12 },
  rejectBtn: {
    flex: 1,
    height: 42,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  rejectText: { fontSize: 14, fontWeight: '600', color: '#475569' },
  approveBtn: {
    flex: 2,
    height: 42,
    borderRadius: 10,
    backgroundColor: '#16A34A',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  approveText: { fontSize: 14, fontWeight: '600', color: '#FFFFFF' },
  resolvedStatus: { marginTop: 10, fontSize: 12, fontWeight: '600', color: '#15803D' },
});
