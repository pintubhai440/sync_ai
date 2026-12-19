import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  RefreshControl,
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
  ArrowUp,
  Check,
  ChevronRight,
  Mic,
  Sparkles,
  Square,
  X,
} from 'lucide-react-native';
import { AgentPipelineCard } from '../components/AgentPipelineCard';
import {
  decideApproval,
  runCoordinator,
  uploadVoiceAndCoordinate,
} from '../services/api';
import { scheduleLocalReminderNotification } from '../services/notifications';
import { colors, radius, spacing } from '../theme/tokens';
import type {
  CoordinateResponse,
  PendingApprovalItem,
  ScheduleEventItem,
  TaskRecord,
} from '../types';

interface Props {
  userName: string;
  events: ScheduleEventItem[];
  tasks: TaskRecord[];
  approvals: PendingApprovalItem[];
  refreshing: boolean;
  onRefreshDashboard: () => Promise<void>;
  onOpenCalendar: () => void;
  onOpenApprovals: () => void;
}

const QUICK_PROMPTS = [
  'Check schedule & conflicts today',
  'Schedule demo prep tomorrow 11 AM & remind 15m before',
  'Prioritize my tasks and trip/email deadlines',
];

function getGreeting(): string {
  const hr = new Date().getHours();
  if (hr < 12) return 'Good morning';
  if (hr < 17) return 'Good afternoon';
  return 'Good evening';
}

function dotColorForEvent(ev: ScheduleEventItem): string {
  if (ev.has_conflict) return colors.warning;
  if (ev.source_app === 'google_calendar') return colors.primary;
  if (ev.source_app === 'gmail') return colors.info;
  return colors.success;
}

function formatClock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function CommandScreen({
  userName,
  events,
  tasks,
  approvals,
  refreshing,
  onRefreshDashboard,
  onOpenCalendar,
  onOpenApprovals,
}: Props) {
  const [instruction, setInstruction] = useState('');
  const [loading, setLoading] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [voiceEnabled] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastTranscript, setLastTranscript] = useState<string | null>(null);
  const [result, setResult] = useState<CoordinateResponse | null>(null);
  const [decidingId, setDecidingId] = useState<number | null>(null);
  const [showTrace, setShowTrace] = useState(false);
  const [insightOpen, setInsightOpen] = useState(false);
  const [inputFocused, setInputFocused] = useState(false);

  const pendingApprovals = useMemo(
    () => approvals.filter((a) => a.status === 'pending'),
    [approvals]
  );

  const stats = useMemo(() => {
    const now = new Date();
    const todayKey = now.toDateString();
    const weekAhead = now.getTime() + 7 * 24 * 60 * 60 * 1000;

    const todayEvents = events.filter((e) => new Date(e.start_time).toDateString() === todayKey);
    const activeTasks = tasks.filter((t) => t.status !== 'completed');
    const completedToday = tasks.filter((t) => t.status === 'completed').length;
    const weeklyItems =
      events.filter((e) => {
        const ts = new Date(e.start_time).getTime();
        return ts >= now.getTime() - 12 * 3600 * 1000 && ts <= weekAhead;
      }).length + activeTasks.length;

    return {
      todayCount: todayEvents.length + activeTasks.length,
      completedCount: completedToday,
      weeklyCount: weeklyItems,
      todaySchedule: (todayEvents.length > 0 ? todayEvents : events).slice(0, 5),
    };
  }, [events, tasks]);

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
      void onRefreshDashboard();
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
      void onRefreshDashboard();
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

  const topInsightApproval = pendingApprovals[0] || result?.pending_approvals.find((a) => a.status === 'pending');
  const topConflict = events.find((e) => e.has_conflict) || result?.conflicts_detected[0];
  const insightCount = pendingApprovals.length;

  return (
    <View style={styles.root}>
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefreshDashboard} />}
      >
        {/* Greeting */}
        <Text style={styles.greeting}>
          {getGreeting()}, {userName}
        </Text>

        {/* Full-width Stitch Input Bar with embedded Send / Mic */}
        <View style={[styles.promptBar, inputFocused && styles.promptBarFocused]}>
          <TextInput
            style={styles.promptInput}
            placeholder="Anything in mind?"
            placeholderTextColor={colors.onSurfaceMuted}
            value={instruction}
            onChangeText={setInstruction}
            onFocus={() => setInputFocused(true)}
            onBlur={() => setInputFocused(false)}
            onSubmitEditing={() => handleRunText()}
            returnKeyType="send"
          />

          <View style={styles.promptControls}>
            {instruction.trim().length > 0 && (
              <TouchableOpacity
                style={styles.sendIconBtn}
                onPress={() => handleRunText()}
                disabled={loading}
                accessibilityLabel="Run AI coordinator"
              >
                {loading ? (
                  <ActivityIndicator size="small" color={colors.onPrimary} />
                ) : (
                  <ArrowUp size={16} color={colors.onPrimary} />
                )}
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={[styles.micIconBtn, isRecording && styles.micIconBtnActive]}
              onPress={isRecording ? stopVoiceRecording : startVoiceRecording}
              disabled={loading}
              accessibilityLabel={isRecording ? 'Stop voice recording' : 'Voice input'}
            >
              {loading && !instruction.trim() ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : isRecording ? (
                <Square size={15} color={colors.onPrimary} />
              ) : (
                <Mic size={17} color={colors.primary} />
              )}
            </TouchableOpacity>
          </View>
        </View>

        {/* Compact Quick Suggestions */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.quickRow}
        >
          {QUICK_PROMPTS.map((q, idx) => (
            <TouchableOpacity
              key={idx}
              style={styles.quickChip}
              onPress={() => handleRunText(q)}
              disabled={loading}
            >
              <Text style={styles.quickChipText} numberOfLines={1}>
                {q}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        {/* 3-Column Horizontal Stat Strip (Verbatim Stitch Design) */}
        <View style={styles.statStrip}>
          <View style={[styles.statCol, styles.statPrimary, styles.statDivider]}>
            <Text style={[styles.statNumber, { color: colors.onPrimaryContainer }]}>
              {stats.todayCount}
            </Text>
            <Text style={[styles.statLabel, { color: colors.onPrimaryContainer }]}>
              Today&apos;s Tasks
            </Text>
          </View>
          <View style={[styles.statCol, styles.statSuccess, styles.statDivider]}>
            <Text style={[styles.statNumber, { color: colors.onSuccessContainer }]}>
              {stats.completedCount}
            </Text>
            <Text style={[styles.statLabel, { color: colors.onSuccessContainer }]}>
              Completed
            </Text>
          </View>
          <View style={[styles.statCol, styles.statInfo]}>
            <Text style={[styles.statNumber, { color: colors.onInfoContainer }]}>
              {stats.weeklyCount}
            </Text>
            <Text style={[styles.statLabel, { color: colors.onInfoContainer }]}>Weekly</Text>
          </View>
        </View>

        {errorMsg && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        )}

        {lastTranscript && (
          <View style={styles.transcriptBox}>
            <Text style={styles.transcriptLabel}>VOICE TRANSCRIPT</Text>
            <Text style={styles.transcriptValue}>“{lastTranscript}”</Text>
          </View>
        )}

        {/* Active Coordinator Output Card */}
        {result && (
          <View style={styles.resultBlock}>
            <View style={styles.replyCard}>
              <View style={styles.replyHeader}>
                <View style={styles.replyTitleRow}>
                  <Sparkles size={15} color={colors.primary} />
                  <Text style={styles.replyTitle}>Coordinator Summary</Text>
                </View>
                <TouchableOpacity onPress={() => setShowTrace((v) => !v)}>
                  <Text style={styles.traceToggle}>
                    {showTrace ? 'Hide Trace' : 'View Trace'}
                  </Text>
                </TouchableOpacity>
              </View>
              <Text style={styles.replyText}>{result.assistant_reply}</Text>
            </View>

            {result.conflicts_detected.length > 0 && (
              <View style={styles.conflictBox}>
                <View style={styles.conflictTop}>
                  <AlertTriangle size={15} color={colors.warning} />
                  <Text style={styles.conflictHeading}>
                    {result.conflicts_detected.length} Conflict(s) Found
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
              <View style={styles.approvalSection}>
                <Text style={styles.sectionSubLabel}>
                  PROPOSED ACTIONS ({result.pending_approvals.length})
                </Text>
                {result.pending_approvals.map((app) => {
                  const isPending = app.status === 'pending';
                  const isBusy = decidingId === app.id;
                  return (
                    <View key={app.id} style={styles.approvalCard}>
                      <Text style={styles.approvalMeta}>
                        {app.agent_name} · {app.priority.toUpperCase()}
                      </Text>
                      <Text style={styles.approvalSummary}>{app.summary}</Text>
                      {!!app.conflict_warning && (
                        <Text style={styles.approvalWarn}>{app.conflict_warning}</Text>
                      )}
                      {isPending ? (
                        <View style={styles.approvalBtns}>
                          <TouchableOpacity
                            style={styles.rejectBtn}
                            onPress={() => handleApproval(app.id, 'reject')}
                            disabled={isBusy}
                          >
                            <X size={15} color={colors.onSurfaceMuted} />
                            <Text style={styles.rejectText}>Reject</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={styles.approveBtn}
                            onPress={() => handleApproval(app.id, 'approve')}
                            disabled={isBusy}
                          >
                            {isBusy ? (
                              <ActivityIndicator size="small" color={colors.onPrimary} />
                            ) : (
                              <>
                                <Check size={15} color={colors.onPrimary} />
                                <Text style={styles.approveText}>Approve &amp; Execute</Text>
                              </>
                            )}
                          </TouchableOpacity>
                        </View>
                      ) : (
                        <Text style={styles.resolvedText}>
                          {app.status.toUpperCase()} — {app.execution_result || 'Saved'}
                        </Text>
                      )}
                    </View>
                  );
                })}
              </View>
            )}

            {showTrace && <AgentPipelineCard trace={result.trace} />}
          </View>
        )}

        {/* Today's Schedule (Hairline Divider List matching Stitch verbatim) */}
        <View style={styles.scheduleSection}>
          <View style={styles.scheduleHeaderRow}>
            <Text style={styles.scheduleHeading}>Today&apos;s Schedule</Text>
            <TouchableOpacity onPress={onOpenCalendar}>
              <Text style={styles.seeAllLink}>See Calendar</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.scheduleList}>
            {stats.todaySchedule.length === 0 ? (
              <View style={styles.emptyRow}>
                <Text style={styles.emptyRowText}>
                  No events synced yet. Ask Sync AI above or connect Calendar in Settings.
                </Text>
              </View>
            ) : (
              stats.todaySchedule.map((ev, index) => (
                <View
                  key={ev.id}
                  style={[
                    styles.scheduleRow,
                    index < stats.todaySchedule.length - 1 && styles.scheduleRowBorder,
                  ]}
                >
                  <View style={[styles.dot, { backgroundColor: dotColorForEvent(ev) }]} />
                  <Text style={styles.scheduleTime}>{formatClock(ev.start_time)}</Text>
                  <Text style={styles.scheduleTitle} numberOfLines={1}>
                    {ev.title}
                  </Text>
                </View>
              ))
            )}
          </View>
        </View>
      </ScrollView>

      {/* Floating AI Insight Pill above Bottom Nav (Verbatim Stitch Design) */}
      <View style={styles.floatingWrap} pointerEvents="box-none">
        <TouchableOpacity
          style={styles.insightPill}
          onPress={() => setInsightOpen(true)}
          activeOpacity={0.88}
        >
          <Sparkles size={15} color={colors.primary} />
          <Text style={styles.insightPillText}>
            AI Insight{insightCount > 0 ? ` (${insightCount})` : ''}
          </Text>
          <ChevronRight size={15} color={colors.onPrimaryContainer} />
        </TouchableOpacity>
      </View>

      {/* Interactive AI Insight Bottom Sheet */}
      <Modal
        visible={insightOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setInsightOpen(false)}
      >
        <View style={styles.sheetBackdrop}>
          <View style={styles.sheetCard}>
            <View style={styles.sheetHeader}>
              <View style={styles.replyTitleRow}>
                <Sparkles size={17} color={colors.primary} />
                <Text style={styles.sheetTitle}>AI Insight</Text>
              </View>
              <TouchableOpacity
                style={styles.sheetCloseBtn}
                onPress={() => setInsightOpen(false)}
              >
                <X size={18} color={colors.onSurfaceMuted} />
              </TouchableOpacity>
            </View>

            {topInsightApproval ? (
              <>
                <Text style={styles.sheetBody}>
                  {topInsightApproval.conflict_warning
                    ? `${topInsightApproval.conflict_warning} Proposed action: ${topInsightApproval.summary}`
                    : `${topInsightApproval.agent_name} recommends: ${topInsightApproval.summary}`}
                </Text>
                <View style={styles.sheetActions}>
                  <TouchableOpacity
                    style={styles.sheetSecondaryBtn}
                    onPress={async () => {
                      await handleApproval(topInsightApproval.id, 'reject');
                      setInsightOpen(false);
                    }}
                    disabled={decidingId === topInsightApproval.id}
                  >
                    <Text style={styles.sheetSecondaryText}>Reject</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.sheetPrimaryBtn}
                    onPress={async () => {
                      await handleApproval(topInsightApproval.id, 'approve');
                      setInsightOpen(false);
                    }}
                    disabled={decidingId === topInsightApproval.id}
                  >
                    <Text style={styles.sheetPrimaryText}>Approve &amp; Execute</Text>
                  </TouchableOpacity>
                </View>
              </>
            ) : topConflict ? (
              <>
                <Text style={styles.sheetBody}>
                  {'conflict_reason' in topConflict
                    ? `${topConflict.title}: ${topConflict.conflict_reason}`
                    : `${topConflict.title}: ${topConflict.reason} ${topConflict.resolution}`}
                </Text>
                <View style={styles.sheetActions}>
                  <TouchableOpacity
                    style={styles.sheetSecondaryBtn}
                    onPress={() => setInsightOpen(false)}
                  >
                    <Text style={styles.sheetSecondaryText}>Dismiss</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.sheetPrimaryBtn}
                    onPress={() => {
                      setInsightOpen(false);
                      onOpenApprovals();
                    }}
                  >
                    <Text style={styles.sheetPrimaryText}>Resolve in Schedule</Text>
                  </TouchableOpacity>
                </View>
              </>
            ) : (
              <>
                <Text style={styles.sheetBody}>
                  Your schedule is clear right now with zero pending conflicts. Ask Sync AI above to plan a meeting, check deadlines, or organize your week.
                </Text>
                <TouchableOpacity
                  style={styles.sheetPrimaryBtn}
                  onPress={() => setInsightOpen(false)}
                >
                  <Text style={styles.sheetPrimaryText}>Got it</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
  },
  container: {
    flex: 1,
  },
  content: {
    paddingHorizontal: spacing.page,
    paddingTop: 4,
    paddingBottom: 88,
    gap: 18,
  },
  greeting: {
    fontSize: 22,
    lineHeight: 28,
    letterSpacing: -0.3,
    fontWeight: '500',
    color: colors.onSurface,
  },
  promptBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.xs,
    paddingLeft: 16,
    paddingRight: 8,
    minHeight: 50,
    gap: 8,
  },
  promptBarFocused: {
    backgroundColor: colors.surface,
    borderColor: colors.primary,
  },
  promptInput: {
    flex: 1,
    fontSize: 14,
    color: colors.onSurface,
    paddingVertical: 12,
  },
  promptControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sendIconBtn: {
    width: 32,
    height: 32,
    borderRadius: radius.xs,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  micIconBtn: {
    width: 32,
    height: 32,
    borderRadius: radius.xs,
    backgroundColor: colors.primaryContainer,
    alignItems: 'center',
    justifyContent: 'center',
  },
  micIconBtnActive: {
    backgroundColor: colors.error,
  },
  quickRow: {
    gap: 8,
  },
  quickChip: {
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.xs,
    paddingHorizontal: 12,
    paddingVertical: 7,
    maxWidth: 230,
  },
  quickChipText: {
    fontSize: 12,
    color: colors.onSurfaceMuted,
    fontWeight: '500',
  },
  statStrip: {
    flexDirection: 'row',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  statCol: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    paddingHorizontal: 6,
    gap: 2,
  },
  statDivider: {
    borderRightWidth: 1,
    borderRightColor: colors.border,
  },
  statPrimary: { backgroundColor: colors.primaryContainer },
  statSuccess: { backgroundColor: colors.successContainer },
  statInfo: { backgroundColor: colors.infoContainer },
  statNumber: {
    fontSize: 18,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  statLabel: {
    fontSize: 11,
    fontWeight: '500',
  },
  errorBox: {
    backgroundColor: colors.errorContainer,
    borderWidth: 1,
    borderColor: colors.errorBorder,
    borderRadius: radius.sm,
    padding: 12,
  },
  errorText: {
    fontSize: 13,
    color: colors.error,
  },
  transcriptBox: {
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    padding: 12,
    gap: 2,
  },
  transcriptLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.onSurfaceMuted,
  },
  transcriptValue: {
    fontSize: 13,
    color: colors.onSurface,
    fontStyle: 'italic',
  },
  resultBlock: {
    gap: 12,
  },
  replyCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: radius.md,
    padding: 14,
    gap: 8,
  },
  replyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  replyTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  replyTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.onPrimaryContainer,
  },
  traceToggle: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.primary,
  },
  replyText: {
    fontSize: 14,
    lineHeight: 20,
    color: colors.onSurface,
  },
  conflictBox: {
    backgroundColor: colors.warningContainer,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    borderRadius: radius.md,
    padding: 14,
    gap: 8,
  },
  conflictTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  conflictHeading: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.onWarningContainer,
  },
  conflictItem: {
    borderTopWidth: 1,
    borderTopColor: colors.warningBorder,
    paddingTop: 6,
    gap: 2,
  },
  conflictName: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.onWarningContainer,
  },
  conflictReason: {
    fontSize: 12,
    color: colors.onWarningContainer,
  },
  conflictFix: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.primary,
  },
  approvalSection: {
    gap: 8,
  },
  sectionSubLabel: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.4,
    color: colors.onSurfaceMuted,
  },
  approvalCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: 14,
    gap: 6,
  },
  approvalMeta: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.onSurfaceMuted,
  },
  approvalSummary: {
    fontSize: 14,
    fontWeight: '500',
    color: colors.onSurface,
  },
  approvalWarn: {
    fontSize: 12,
    color: colors.onWarningContainer,
  },
  approvalBtns: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 6,
  },
  rejectBtn: {
    flex: 1,
    height: 38,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  rejectText: {
    fontSize: 13,
    fontWeight: '500',
    color: colors.onSurfaceMuted,
  },
  approveBtn: {
    flex: 1.6,
    height: 38,
    borderRadius: radius.sm,
    backgroundColor: colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  approveText: {
    fontSize: 13,
    fontWeight: '500',
    color: colors.onPrimary,
  },
  resolvedText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.onSuccessContainer,
    marginTop: 2,
  },
  scheduleSection: {
    gap: 8,
    paddingTop: 2,
  },
  scheduleHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  scheduleHeading: {
    fontSize: 15,
    fontWeight: '500',
    color: colors.onSurface,
  },
  seeAllLink: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.primary,
  },
  scheduleList: {
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.border,
  },
  scheduleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 14,
  },
  scheduleRowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  scheduleTime: {
    width: 68,
    fontSize: 12,
    fontWeight: '500',
    color: colors.onSurfaceMuted,
    fontVariant: ['tabular-nums'],
  },
  scheduleTitle: {
    flex: 1,
    fontSize: 14,
    color: colors.onSurface,
  },
  emptyRow: {
    paddingVertical: 18,
  },
  emptyRowText: {
    fontSize: 13,
    color: colors.onSurfaceMuted,
    lineHeight: 19,
  },
  floatingWrap: {
    position: 'absolute',
    bottom: 14,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  insightPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: radius.xs,
    backgroundColor: colors.primaryContainer,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    paddingHorizontal: 16,
    paddingVertical: 10,
    shadowColor: colors.primary,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 8,
    elevation: 3,
  },
  insightPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.onPrimaryContainer,
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(17, 24, 39, 0.25)',
    justifyContent: 'flex-end',
  },
  sheetCard: {
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    borderTopLeftRadius: radius.md,
    borderTopRightRadius: radius.md,
    padding: 24,
    gap: 16,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sheetTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.onSurface,
  },
  sheetCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: radius.xs,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetBody: {
    fontSize: 14,
    lineHeight: 20,
    color: colors.onSurfaceMuted,
  },
  sheetActions: {
    flexDirection: 'row',
    gap: 10,
    paddingTop: 4,
  },
  sheetSecondaryBtn: {
    flex: 1,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 12,
    alignItems: 'center',
  },
  sheetSecondaryText: {
    fontSize: 13,
    fontWeight: '500',
    color: colors.onSurface,
  },
  sheetPrimaryBtn: {
    flex: 1.3,
    borderRadius: radius.sm,
    backgroundColor: colors.primary,
    paddingVertical: 12,
    alignItems: 'center',
  },
  sheetPrimaryText: {
    fontSize: 13,
    fontWeight: '500',
    color: colors.onPrimary,
  },
});
