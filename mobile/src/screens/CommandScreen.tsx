import React, { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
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
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import * as Speech from 'expo-speech';
import Svg, { Circle } from 'react-native-svg';
import {
  AlertTriangle,
  ArrowUp,
  Check,
  ChevronRight,
  Mail,
  Mic,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Volume2,
  X,
} from 'lucide-react-native';
import { AgentPipelineCard } from '../components/AgentPipelineCard';
import {
  decideApproval,
  runCoordinator,
  uploadVoiceAndCoordinate,
} from '../services/api';
import { scheduleLocalReminderNotification } from '../services/notifications';
import { colors, elevation, radius, spacing } from '../theme/tokens';
import type {
  ChatHistoryTurn,
  CoordinateResponse,
  GmailHighlight,
  PendingApprovalItem,
  ScheduleEventItem,
  TaskRecord,
} from '../types';

interface Props {
  userName: string;
  events: ScheduleEventItem[];
  tasks: TaskRecord[];
  approvals: PendingApprovalItem[];
  googleConnected: boolean;
  gmailError: string | null;
  gmailHighlights: GmailHighlight[];
  voiceEnabled: boolean;
  refreshing: boolean;
  onRefreshDashboard: () => Promise<void>;
  onOpenCalendar: () => void;
  onOpenApprovals: () => void;
  onOpenSettings: () => void;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  inputMode?: 'text' | 'voice';
  response?: CoordinateResponse;
}

interface KeywordSuggestion {
  id: string;
  keyword: string;
  hint: string;
  prompt: string;
}

const KEYWORD_SUGGESTIONS: KeywordSuggestion[] = [
  {
    id: 'kw-today-report',
    keyword: 'Today Report',
    hint: 'Aaj ki scheduled meetings aur tasks ka report',
    prompt: 'Aaj ka scheduled meeting report do',
  },
  {
    id: 'kw-gmail-summary',
    keyword: 'Gmail Summary',
    hint: 'Recent inbox emails aur deadlines summarize karo',
    prompt: 'Mere recent Gmail emails ka summary do',
  },
  {
    id: 'kw-conflicts',
    keyword: 'Conflicts',
    hint: 'Schedule overlap check karo aur fix suggest karo',
    prompt: 'Aaj aur kal ke schedule conflicts check karo',
  },
  {
    id: 'kw-add-meetings',
    keyword: 'Add Meetings',
    hint: 'Ek saath multiple meetings schedule karo',
    prompt: 'Kal 11 AM Team Sync aur 4 PM Client Call schedule karo',
  },
  {
    id: 'kw-tasks',
    keyword: 'Tasks',
    hint: 'Pending high-priority tasks aur reminders dikhao',
    prompt: 'Mere pending tasks aur reminders dikhao',
  },
  {
    id: 'kw-reminder',
    keyword: 'Reminder',
    hint: 'Kisi kaam ke liye push reminder lagao',
    prompt: 'Kal subah 10 AM Demo Prep ka reminder lagao',
  },
];

const CHATBOX_EXAMPLES: Array<{ title: string; category: string; prompt: string }> = [
  {
    title: 'Today Meeting Report',
    category: 'Schedule',
    prompt: 'Aaj ka scheduled meeting report do',
  },
  {
    title: 'Summarize Gmail Inbox',
    category: 'Gmail',
    prompt: 'Mere recent Gmail emails ka summary do',
  },
  {
    title: 'Add Multiple Meetings',
    category: 'Multi-Agent',
    prompt: 'Kal 11 AM Design Review aur 4 PM Demo Call add karo',
  },
  {
    title: 'Detect Conflicts & Rank Tasks',
    category: 'Conflict Radar',
    prompt: 'Aaj ke conflicts check karo aur tasks prioritize karo',
  },
];

const QUICK_PROMPTS = [
  'Aaj ka scheduled meeting report do',
  'Mere recent Gmail emails ka summary do',
  'Check schedule & conflicts today',
  'Kal 11 AM Team Sync aur 4 PM Client Call add karo',
];

function getGreeting(): string {
  const hr = new Date().getHours();
  if (hr < 12) return 'Good morning';
  if (hr < 17) return 'Good afternoon';
  return 'Good evening';
}

function getTodayDateLine(): string {
  return new Date().toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });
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

function CompletionRing({ completed, total }: { completed: number; total: number }) {
  const size = 44;
  const strokeWidth = 4;
  const r = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * r;
  const ratio = total > 0 ? Math.min(1, Math.max(0, completed / total)) : 0;
  const strokeDashoffset = circumference * (1 - ratio);

  return (
    <View style={styles.ringWrap}>
      <Svg width={size} height={size}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={colors.surfaceMuted}
          strokeWidth={strokeWidth}
          fill="none"
        />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={colors.primary}
          strokeWidth={strokeWidth}
          strokeDasharray={`${circumference} ${circumference}`}
          strokeDashoffset={strokeDashoffset}
          strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          fill="none"
        />
      </Svg>
      <Text style={styles.ringLabel}>{Math.round(ratio * 100)}%</Text>
    </View>
  );
}

export function CommandScreen({
  userName,
  events,
  tasks,
  approvals,
  googleConnected,
  gmailError,
  gmailHighlights,
  voiceEnabled,
  refreshing,
  onRefreshDashboard,
  onOpenCalendar,
  onOpenApprovals,
  onOpenSettings,
}: Props) {
  const scrollRef = useRef<ScrollView>(null);
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [instruction, setInstruction] = useState('');
  const [loading, setLoading] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recorderState = useAudioRecorderState(audioRecorder, 250);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [decidingId, setDecidingId] = useState<number | null>(null);
  const [bulkApprovingMsgId, setBulkApprovingMsgId] = useState<string | null>(null);
  const [openTraces, setOpenTraces] = useState<Record<string, boolean>>({});
  const [openEmails, setOpenEmails] = useState<Record<string, boolean>>({});
  const [insightOpen, setInsightOpen] = useState(false);
  const [inputFocused, setInputFocused] = useState(false);

  const filteredSuggestions = useMemo(() => {
    const emailSuggestions: KeywordSuggestion[] = gmailHighlights.slice(0, 4).map((em) => {
      const cleanSubj = (em.subject || 'Email').slice(0, 46);
      return {
        id: `em-${em.id}`,
        keyword: 'Gmail',
        hint: cleanSubj,
        prompt: `'${em.subject}' email mere Gmail me hai, eska summary do`,
      };
    });

    const eventSuggestions: KeywordSuggestion[] = events.slice(0, 3).map((ev) => ({
      id: `ev-${ev.id}`,
      keyword: 'Event',
      hint: `${ev.title} (${formatClock(ev.start_time)})`,
      prompt: `'${ev.title}' meeting ke details aur koi conflict ho toh batao`,
    }));

    const combined = [...KEYWORD_SUGGESTIONS, ...emailSuggestions, ...eventSuggestions];
    const q = instruction.trim().toLowerCase();
    if (!q) return combined.slice(0, 7);

    const matched = combined.filter(
      (item) =>
        item.keyword.toLowerCase().includes(q) ||
        item.hint.toLowerCase().includes(q) ||
        item.prompt.toLowerCase().includes(q)
    );
    return (matched.length > 0 ? matched : combined).slice(0, 7);
  }, [instruction, gmailHighlights, events]);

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
    const completedTasks = tasks.filter((t) => t.status === 'completed').length;
    const weeklyItems =
      events.filter((e) => {
        const ts = new Date(e.start_time).getTime();
        return ts >= now.getTime() - 12 * 3600 * 1000 && ts <= weekAhead;
      }).length + activeTasks.length;

    return {
      todayCount: todayEvents.length + activeTasks.length,
      completedCount: completedTasks,
      totalTasks: tasks.length,
      weeklyCount: weeklyItems,
      todaySchedule: (todayEvents.length > 0 ? todayEvents : events).slice(0, 5),
    };
  }, [events, tasks]);

  const speakSummary = (text: string, force = false) => {
    if ((!voiceEnabled && !force) || !text) return;
    Speech.stop();
    Speech.speak(text, { language: 'en-IN', rate: 1.0 });
  };

  const buildHistoryPayload = (currentMessages: ChatMessage[]): ChatHistoryTurn[] =>
    currentMessages.slice(-8).map((m) => ({
      role: m.role,
      text: m.text.slice(0, 1500),
    }));

  const handleRunText = async (customText?: string) => {
    const query = (customText ?? instruction).trim();
    if (!query || loading) return;

    if (blurTimerRef.current) {
      clearTimeout(blurTimerRef.current);
      blurTimerRef.current = null;
    }
    setInputFocused(false);
    Keyboard.dismiss();

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: query,
      inputMode: 'text',
    };
    const priorHistory = buildHistoryPayload(messages);

    setErrorMsg(null);
    setMessages((prev) => [...prev, userMsg]);
    if (!customText) setInstruction('');
    setLoading(true);

    try {
      const response = await runCoordinator(query, 'text', priorHistory);
      const botMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: response.assistant_reply,
        response,
      };
      setMessages((prev) => [...prev, botMsg]);
      speakSummary(response.voice_summary);
      void onRefreshDashboard();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Coordination failed');
    } finally {
      setLoading(false);
    }
  };

  const handleSelectSuggestion = (item: KeywordSuggestion) => {
    if (blurTimerRef.current) {
      clearTimeout(blurTimerRef.current);
      blurTimerRef.current = null;
    }
    setInputFocused(false);
    setInstruction('');
    void handleRunText(item.prompt);
  };

  const startVoiceRecording = async () => {
    if (loading || isRecording) return;
    try {
      setErrorMsg(null);
      setInputFocused(false);
      Keyboard.dismiss();
      Speech.stop();

      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        setErrorMsg('Microphone permission is required. Please enable mic access in device settings.');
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
      setIsRecording(false);
      setErrorMsg(err instanceof Error ? err.message : 'Could not start microphone.');
    }
  };

  const stopVoiceRecording = async () => {
    if (!isRecording) return;
    setIsRecording(false);
    setLoading(true);
    setErrorMsg(null);

    try {
      await audioRecorder.stop();
      const status = audioRecorder.getStatus?.();
      const uri = audioRecorder.uri || status?.url;

      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      });

      if (!uri) {
        throw new Error('No audio recorded. Please speak clearly for at least 1 second and tap stop.');
      }

      const priorHistory = buildHistoryPayload(messages);
      const res = await uploadVoiceAndCoordinate(uri, priorHistory);

      const userMsg: ChatMessage = {
        id: `uv-${Date.now()}`,
        role: 'user',
        text: res.transcript,
        inputMode: 'voice',
      };

      const nextMsgs: ChatMessage[] = [userMsg];
      if (res.coordination) {
        nextMsgs.push({
          id: `av-${Date.now() + 1}`,
          role: 'assistant',
          text: res.coordination.assistant_reply,
          response: res.coordination,
        });
        speakSummary(res.coordination.voice_summary);
      }

      setMessages((prev) => [...prev, ...nextMsgs]);
      void onRefreshDashboard();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Voice processing failed.');
    } finally {
      setLoading(false);
    }
  };

  const updateApprovalInMessages = (
    approvalId: number,
    status: string,
    executionResult: string
  ) => {
    setMessages((prev) =>
      prev.map((msg) => {
        if (!msg.response) return msg;
        return {
          ...msg,
          response: {
            ...msg.response,
            pending_approvals: msg.response.pending_approvals.map((item) =>
              item.id === approvalId
                ? { ...item, status, execution_result: executionResult }
                : item
            ),
          },
        };
      })
    );
  };

  const handleApproval = async (approvalId: number, decision: 'approve' | 'reject') => {
    setDecidingId(approvalId);
    setErrorMsg(null);
    try {
      const res = await decideApproval(approvalId, decision);
      if (decision === 'approve' && res.reminder) {
        await scheduleLocalReminderNotification(res.reminder.title, res.reminder.remind_at);
      }
      updateApprovalInMessages(approvalId, res.status, res.message || '');
      await onRefreshDashboard();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update approval.');
    } finally {
      setDecidingId(null);
    }
  };

  const handleApproveAllForMessage = async (msgId: string, items: PendingApprovalItem[]) => {
    const pendingList = items.filter((a) => a.status === 'pending');
    if (pendingList.length === 0) return;
    setBulkApprovingMsgId(msgId);
    setErrorMsg(null);
    try {
      for (const item of pendingList) {
        const res = await decideApproval(item.id, 'approve');
        if (res.reminder) {
          await scheduleLocalReminderNotification(res.reminder.title, res.reminder.remind_at);
        }
        updateApprovalInMessages(item.id, res.status, res.message || 'Saved');
      }
      await onRefreshDashboard();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not approve all items.');
    } finally {
      setBulkApprovingMsgId(null);
    }
  };

  const lastBotMsg = [...messages].reverse().find((m) => m.role === 'assistant');
  const topInsightApproval =
    pendingApprovals[0] ||
    lastBotMsg?.response?.pending_approvals.find((a) => a.status === 'pending');
  const topConflict =
    events.find((e) => e.has_conflict) || lastBotMsg?.response?.conflicts_detected[0];
  const insightCount = pendingApprovals.length;
  const recordingActive = isRecording || recorderState.isRecording;
  const recordingSecs = Math.max(0, Math.floor((recorderState.durationMillis || 0) / 1000));

  return (
    <View style={styles.root}>
      <ScrollView
        ref={scrollRef}
        style={styles.container}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="always"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefreshDashboard} />}
      >
        {/* Executive Greeting Header */}
        <View style={styles.greetingRow}>
          <View style={styles.greetingTextWrap}>
            <Text style={styles.dateKicker}>{getTodayDateLine()}</Text>
            <Text style={styles.greeting}>
              {getGreeting()}, {userName}
            </Text>
          </View>
          {messages.length > 0 && (
            <TouchableOpacity
              style={styles.clearBtn}
              onPress={() => {
                Speech.stop();
                setMessages([]);
                setErrorMsg(null);
              }}
            >
              <RotateCcw size={14} color={colors.onSurfaceSecondary} />
              <Text style={styles.clearBtnText}>New Chat</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Elevated Command Composer with Search, Send & Voice Mic */}
        <View style={[styles.promptBar, inputFocused && styles.promptBarFocused]}>
          <Search size={17} color={inputFocused ? colors.primary : colors.onSurfaceMuted} />
          <TextInput
            style={styles.promptInput}
            placeholder="Search or ask Sync AI..."
            placeholderTextColor={colors.onSurfaceMuted}
            value={instruction}
            onChangeText={setInstruction}
            onFocus={() => {
              if (blurTimerRef.current) {
                clearTimeout(blurTimerRef.current);
                blurTimerRef.current = null;
              }
              setInputFocused(true);
            }}
            onBlur={() => {
              blurTimerRef.current = setTimeout(() => {
                setInputFocused(false);
              }, 220);
            }}
            onSubmitEditing={() => handleRunText()}
            returnKeyType="send"
            multiline={false}
          />

          <View style={styles.promptControls}>
            {instruction.trim().length > 0 && (
              <TouchableOpacity
                style={styles.sendIconBtn}
                onPress={() => handleRunText()}
                disabled={loading || recordingActive}
                accessibilityLabel="Send message to Sync AI"
              >
                {loading ? (
                  <ActivityIndicator size="small" color={colors.onPrimary} />
                ) : (
                  <ArrowUp size={17} color={colors.onPrimary} />
                )}
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={[styles.micIconBtn, recordingActive && styles.micIconBtnActive]}
              onPress={recordingActive ? stopVoiceRecording : startVoiceRecording}
              disabled={loading}
              accessibilityLabel={recordingActive ? 'Stop voice recording' : 'Voice input'}
            >
              {loading && !instruction.trim() ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : recordingActive ? (
                <Square size={15} color={colors.onPrimary} />
              ) : (
                <Mic size={17} color={colors.primary} />
              )}
            </TouchableOpacity>
          </View>
        </View>

        {/* Automatic Keyword Suggestions Panel */}
        {inputFocused && !recordingActive && (
          <View style={styles.suggestionPanel}>
            <View style={styles.suggestionHeader}>
              <Text style={styles.suggestionTitle}>Suggested Keywords</Text>
              <TouchableOpacity
                style={styles.suggestionClose}
                onPress={() => {
                  setInputFocused(false);
                  Keyboard.dismiss();
                }}
              >
                <X size={16} color={colors.onSurfaceMuted} />
              </TouchableOpacity>
            </View>
            {filteredSuggestions.map((item, idx) => (
              <TouchableOpacity
                key={item.id}
                style={[
                  styles.suggestionRow,
                  idx < filteredSuggestions.length - 1 && styles.rowHairline,
                ]}
                onPress={() => handleSelectSuggestion(item)}
                disabled={loading}
              >
                <Text style={styles.suggestionKeyword}>{item.keyword}</Text>
                <Text style={styles.suggestionHint} numberOfLines={1}>
                  {item.hint}
                </Text>
                <ChevronRight size={15} color={colors.onSurfaceMuted} />
              </TouchableOpacity>
            ))}
          </View>
        )}

        {/* Live Voice Recording Banner */}
        {recordingActive && (
          <TouchableOpacity style={styles.recordingBanner} onPress={stopVoiceRecording}>
            <View style={styles.recordingDot} />
            <Text style={styles.recordingText}>Listening ({recordingSecs}s) · Tap to send</Text>
            <View style={styles.stopChip}>
              <Text style={styles.stopChipText}>Stop &amp; Send</Text>
            </View>
          </TouchableOpacity>
        )}

        {/* Quick Command Scroller */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.quickRow}
          keyboardShouldPersistTaps="always"
        >
          {QUICK_PROMPTS.map((q, idx) => (
            <TouchableOpacity
              key={idx}
              style={styles.quickChip}
              onPress={() => handleRunText(q)}
              disabled={loading || recordingActive}
            >
              <Text style={styles.quickChipText} numberOfLines={1}>
                {q}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        {/* Daily Briefing Card: SVG Progress Ring + Tabular Metrics + Gmail Sync Row */}
        <View style={styles.briefingCard}>
          <View style={styles.briefingTop}>
            <CompletionRing completed={stats.completedCount} total={stats.totalTasks} />
            <View style={styles.metricRow}>
              <View style={styles.metricItem}>
                <Text style={styles.metricVal}>{stats.todayCount}</Text>
                <Text style={styles.metricLabel}>Today</Text>
              </View>
              <View style={styles.metricDivider} />
              <View style={styles.metricItem}>
                <Text style={styles.metricVal}>{stats.completedCount}</Text>
                <Text style={styles.metricLabel}>Done</Text>
              </View>
              <View style={styles.metricDivider} />
              <View style={styles.metricItem}>
                <Text style={styles.metricVal}>{stats.weeklyCount}</Text>
                <Text style={styles.metricLabel}>7 Days</Text>
              </View>
              <View style={styles.metricDivider} />
              <View style={styles.metricItem}>
                <Text
                  style={[
                    styles.metricVal,
                    pendingApprovals.length > 0 && { color: colors.primary },
                  ]}
                >
                  {pendingApprovals.length}
                </Text>
                <Text style={styles.metricLabel}>Approvals</Text>
              </View>
            </View>
          </View>

          <TouchableOpacity
            style={[
              styles.gmailRow,
              Boolean(googleConnected && gmailError) && styles.gmailRowWarn,
            ]}
            onPress={onOpenSettings}
            activeOpacity={0.7}
          >
            <Mail
              size={15}
              color={
                gmailError
                  ? colors.warning
                  : googleConnected
                    ? colors.primary
                    : colors.onSurfaceMuted
              }
            />
            <Text
              style={[
                styles.gmailRowText,
                Boolean(googleConnected && gmailError) && styles.gmailRowWarnText,
              ]}
              numberOfLines={2}
            >
              {!googleConnected
                ? 'Connect Google Workspace in Settings for Calendar & Gmail chat'
                : gmailError
                  ? `Gmail sync issue: ${gmailError}`
                  : `Google Workspace synced · ${gmailHighlights.length} recent email(s) ready`}
            </Text>
            <ChevronRight size={15} color={colors.onSurfaceMuted} />
          </TouchableOpacity>
        </View>

        {errorMsg && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        )}

        {/* Chatbox: Interactive Examples Launcher (empty) OR Multi-Turn Thread */}
        {messages.length === 0 ? (
          loading ? (
            <View style={styles.thinkingBubble}>
              <ActivityIndicator size="small" color={colors.primary} />
              <Text style={styles.thinkingText}>
                Running multi-agent check across calendar, tasks &amp; Gmail...
              </Text>
            </View>
          ) : (
            <View style={styles.examplesBox}>
              <View style={styles.examplesHead}>
                <Text style={styles.examplesTitle}>Ask Sync AI</Text>
                <Text style={styles.examplesKicker}>Tap any example to start</Text>
              </View>
              <View style={styles.examplesList}>
                {CHATBOX_EXAMPLES.map((ex, idx) => (
                  <TouchableOpacity
                    key={idx}
                    style={[
                      styles.exampleRow,
                      idx < CHATBOX_EXAMPLES.length - 1 && styles.rowHairline,
                    ]}
                    onPress={() => handleRunText(ex.prompt)}
                    disabled={loading || recordingActive}
                  >
                    <View style={styles.exampleContent}>
                      <Text style={styles.exampleMeta}>{ex.category}</Text>
                      <Text style={styles.exampleItemTitle}>{ex.title}</Text>
                      <Text style={styles.examplePromptText} numberOfLines={1}>
                        “{ex.prompt}”
                      </Text>
                    </View>
                    <ChevronRight size={16} color={colors.onSurfaceMuted} />
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          )
        ) : (
          <View style={styles.chatThread}>
            {messages.map((msg) => {
              if (msg.role === 'user') {
                return (
                  <View key={msg.id} style={styles.userBubbleWrap}>
                    <View style={styles.userBubble}>
                      {msg.inputMode === 'voice' && (
                        <Text style={styles.voiceMetaLabel}>Voice transcript</Text>
                      )}
                      <Text style={styles.userBubbleText}>{msg.text}</Text>
                    </View>
                  </View>
                );
              }

              const resp = msg.response;
              const traceOpen = Boolean(openTraces[msg.id]);
              const emailsOpen = Boolean(openEmails[msg.id]);
              const msgPendingCount =
                resp?.pending_approvals.filter((a) => a.status === 'pending').length || 0;
              const msgEmails = resp?.gmail_highlights || [];

              return (
                <View key={msg.id} style={styles.botBlock}>
                  <View style={styles.replyCard}>
                    <View style={styles.replyHeader}>
                      <View style={styles.replyTitleRow}>
                        <Sparkles size={15} color={colors.primary} />
                        <Text style={styles.replyTitle}>Sync AI</Text>
                      </View>
                      <View style={styles.replyActions}>
                        {!!resp?.voice_summary && (
                          <TouchableOpacity
                            style={styles.speakBtn}
                            onPress={() => speakSummary(resp.voice_summary, true)}
                            accessibilityLabel="Speak answer"
                          >
                            <Volume2 size={15} color={colors.primary} />
                          </TouchableOpacity>
                        )}
                        {resp && resp.trace.length > 0 && (
                          <TouchableOpacity
                            style={styles.traceBtn}
                            onPress={() =>
                              setOpenTraces((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                            }
                          >
                            <Text style={styles.traceToggle}>
                              {traceOpen ? 'Hide Trace' : 'View Trace'}
                            </Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    </View>

                    <Text style={styles.replyText}>{msg.text}</Text>

                    {msgEmails.length > 0 && (
                      <TouchableOpacity
                        style={styles.emailToggleRow}
                        onPress={() =>
                          setOpenEmails((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                        }
                      >
                        <Mail size={14} color={colors.info} />
                        <Text style={styles.emailToggleText}>
                          {emailsOpen
                            ? 'Hide Gmail Context'
                            : `Referenced Gmail (${msgEmails.length} email${msgEmails.length > 1 ? 's' : ''})`}
                        </Text>
                      </TouchableOpacity>
                    )}

                    {emailsOpen && msgEmails.length > 0 && (
                      <View style={styles.emailList}>
                        {msgEmails.slice(0, 5).map((em, i) => (
                          <View
                            key={em.id}
                            style={[
                              styles.emailItem,
                              i < Math.min(msgEmails.length, 5) - 1 && styles.rowHairline,
                            ]}
                          >
                            <Text style={styles.emailSubject} numberOfLines={1}>
                              {em.subject}
                            </Text>
                            <Text style={styles.emailFrom} numberOfLines={1}>
                              {em.from}
                            </Text>
                          </View>
                        ))}
                      </View>
                    )}
                  </View>

                  {resp && resp.conflicts_detected.length > 0 && (
                    <View style={styles.conflictBox}>
                      <View style={styles.conflictTop}>
                        <AlertTriangle size={16} color={colors.warning} />
                        <Text style={styles.conflictHeading}>
                          {resp.conflicts_detected.length} Conflict(s) Detected
                        </Text>
                      </View>
                      {resp.conflicts_detected.map((c, idx) => (
                        <View key={idx} style={styles.conflictItem}>
                          <Text style={styles.conflictName}>
                            {c.title} · {c.severity} priority
                          </Text>
                          <Text style={styles.conflictReason}>{c.reason}</Text>
                          {!!c.resolution && (
                            <Text style={styles.conflictFix}>Suggested fix: {c.resolution}</Text>
                          )}
                        </View>
                      ))}
                    </View>
                  )}

                  {resp && resp.pending_approvals.length > 0 && (
                    <View style={styles.approvalSection}>
                      <View style={styles.approvalHeaderRow}>
                        <Text style={styles.sectionSubLabel}>
                          Proposed Actions ({resp.pending_approvals.length})
                        </Text>
                        {msgPendingCount > 1 && (
                          <TouchableOpacity
                            style={styles.approveAllBtn}
                            onPress={() =>
                              handleApproveAllForMessage(msg.id, resp.pending_approvals)
                            }
                            disabled={bulkApprovingMsgId === msg.id}
                          >
                            <Text style={styles.approveAllText}>
                              {bulkApprovingMsgId === msg.id
                                ? 'Approving...'
                                : `Approve All (${msgPendingCount})`}
                            </Text>
                          </TouchableOpacity>
                        )}
                      </View>

                      {resp.pending_approvals.map((app) => {
                        const isPending = app.status === 'pending';
                        const isBusy = decidingId === app.id || bulkApprovingMsgId === msg.id;
                        return (
                          <View key={app.id} style={styles.approvalCard}>
                            <Text style={styles.approvalMeta}>
                              {app.agent_name} · {app.priority} priority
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
                                  <X size={15} color={colors.onSurfaceSecondary} />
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
                                {app.status} — {app.execution_result || 'Saved'}
                              </Text>
                            )}
                          </View>
                        );
                      })}
                    </View>
                  )}

                  {resp && traceOpen && <AgentPipelineCard trace={resp.trace} />}
                </View>
              );
            })}

            {loading && (
              <View style={styles.thinkingBubble}>
                <ActivityIndicator size="small" color={colors.primary} />
                <Text style={styles.thinkingText}>
                  Running multi-agent check across calendar, tasks &amp; Gmail...
                </Text>
              </View>
            )}
          </View>
        )}

        {/* Today's Schedule Section */}
        <View style={styles.scheduleSection}>
          <View style={styles.scheduleHeaderRow}>
            <Text style={styles.scheduleHeading}>Today&apos;s Schedule</Text>
            <TouchableOpacity onPress={onOpenCalendar} style={styles.seeAllBtn}>
              <Text style={styles.seeAllLink}>See Calendar</Text>
              <ChevronRight size={14} color={colors.primary} />
            </TouchableOpacity>
          </View>

          <View style={styles.scheduleCard}>
            {stats.todaySchedule.length === 0 ? (
              <View style={styles.emptyRow}>
                <Text style={styles.emptyRowText}>
                  No events synced yet. Ask Sync AI above or connect Google Calendar in Settings.
                </Text>
              </View>
            ) : (
              stats.todaySchedule.map((ev, index) => (
                <View
                  key={ev.id}
                  style={[
                    styles.scheduleRow,
                    index < stats.todaySchedule.length - 1 && styles.rowHairline,
                  ]}
                >
                  <Text style={styles.scheduleTime} numberOfLines={1}>
                    {formatClock(ev.start_time)}
                  </Text>
                  <View
                    style={[
                      styles.timelineBar,
                      { backgroundColor: dotColorForEvent(ev) },
                    ]}
                  />
                  <View style={styles.scheduleInfo}>
                    <Text style={styles.scheduleTitle} numberOfLines={1}>
                      {ev.title}
                    </Text>
                    <Text style={styles.scheduleSub} numberOfLines={1}>
                      {ev.source_app.replace('_', ' ')}
                      {ev.location ? ` · ${ev.location}` : ''}
                    </Text>
                  </View>
                </View>
              ))
            )}
          </View>
        </View>
      </ScrollView>

      {/* Compact Floating Insight Action Bar */}
      <View style={styles.floatingWrap} pointerEvents="box-none">
        <TouchableOpacity
          style={styles.insightBarBtn}
          onPress={() => setInsightOpen(true)}
          activeOpacity={0.88}
        >
          <Sparkles size={15} color={colors.onPrimary} />
          <Text style={styles.insightBarText}>
            AI Insight{insightCount > 0 ? ` · ${insightCount} pending` : ''}
          </Text>
          <ChevronRight size={15} color={colors.onPrimary} />
        </TouchableOpacity>
      </View>

      {/* Ergonomic Bottom Sheet Modal with Grab Handle */}
      <Modal
        visible={insightOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setInsightOpen(false)}
      >
        <View style={styles.sheetBackdrop}>
          <View style={styles.sheetCard}>
            <View style={styles.dragHandle} />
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
                  Your schedule is clear right now with zero pending conflicts. Ask Sync AI above for a schedule report, Gmail summary, or to add meetings.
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
    paddingTop: 12,
    paddingBottom: 96,
    gap: 14,
  },
  greetingRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 10,
  },
  greetingTextWrap: {
    flex: 1,
    gap: 2,
  },
  dateKicker: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.onSurfaceMuted,
  },
  greeting: {
    fontSize: 24,
    lineHeight: 30,
    letterSpacing: -0.4,
    fontWeight: '700',
    color: colors.onSurface,
  },
  clearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    minHeight: 38,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  clearBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.onSurfaceSecondary,
  },
  promptBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingLeft: 14,
    paddingRight: 8,
    minHeight: 54,
    gap: 10,
    ...elevation.card,
  },
  promptBarFocused: {
    borderColor: colors.primary,
    borderWidth: 1.5,
  },
  promptInput: {
    flex: 1,
    fontSize: 15,
    color: colors.onSurface,
    paddingVertical: 12,
  },
  promptControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sendIconBtn: {
    width: 40,
    height: 40,
    borderRadius: radius.sm,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  micIconBtn: {
    width: 40,
    height: 40,
    borderRadius: radius.sm,
    backgroundColor: colors.primaryContainer,
    alignItems: 'center',
    justifyContent: 'center',
  },
  micIconBtnActive: {
    backgroundColor: colors.error,
  },
  suggestionPanel: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 4,
    ...elevation.card,
  },
  suggestionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 6,
  },
  suggestionTitle: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.onSurfaceMuted,
  },
  suggestionClose: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  suggestionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 46,
    paddingVertical: 8,
  },
  suggestionKeyword: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primary,
    minWidth: 82,
  },
  suggestionHint: {
    flex: 1,
    fontSize: 13,
    color: colors.onSurfaceSecondary,
  },
  rowHairline: {
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  recordingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.errorContainer,
    borderWidth: 1,
    borderColor: colors.errorBorder,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    paddingVertical: 10,
    minHeight: 46,
  },
  recordingDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.error,
  },
  recordingText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.error,
    flex: 1,
    fontVariant: ['tabular-nums'],
  },
  stopChip: {
    backgroundColor: colors.error,
    borderRadius: radius.sm,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  stopChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.onPrimary,
  },
  quickRow: {
    gap: 8,
    paddingVertical: 2,
  },
  quickChip: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 14,
    minHeight: 38,
    justifyContent: 'center',
    maxWidth: 260,
  },
  quickChipText: {
    fontSize: 13,
    color: colors.onSurfaceSecondary,
    fontWeight: '500',
  },
  briefingCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    gap: 12,
    ...elevation.card,
  },
  briefingTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  ringWrap: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringLabel: {
    position: 'absolute',
    fontSize: 10,
    fontWeight: '700',
    color: colors.onSurface,
    fontVariant: ['tabular-nums'],
  },
  metricRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  metricItem: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  metricDivider: {
    width: 1,
    height: 24,
    backgroundColor: colors.borderSubtle,
  },
  metricVal: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.onSurface,
    fontVariant: ['tabular-nums'],
  },
  metricLabel: {
    fontSize: 11,
    fontWeight: '500',
    color: colors.onSurfaceMuted,
  },
  gmailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
    paddingTop: 10,
    minHeight: 36,
  },
  gmailRowWarn: {
    backgroundColor: colors.warningContainer,
    marginHorizontal: -14,
    marginBottom: -14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomLeftRadius: radius.md,
    borderBottomRightRadius: radius.md,
  },
  gmailRowText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: colors.onSurfaceSecondary,
  },
  gmailRowWarnText: {
    color: colors.onWarningContainer,
    fontWeight: '500',
  },
  examplesBox: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: 16,
    gap: 6,
    ...elevation.card,
  },
  examplesHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  examplesTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.onSurface,
  },
  examplesKicker: {
    fontSize: 12,
    color: colors.onSurfaceMuted,
  },
  examplesList: {},
  exampleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 11,
    minHeight: 54,
  },
  exampleContent: {
    flex: 1,
    gap: 2,
  },
  exampleMeta: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.primary,
  },
  exampleItemTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.onSurface,
  },
  examplePromptText: {
    fontSize: 12,
    color: colors.onSurfaceMuted,
  },
  errorBox: {
    backgroundColor: colors.errorContainer,
    borderWidth: 1,
    borderColor: colors.errorBorder,
    borderRadius: radius.md,
    padding: 12,
  },
  errorText: {
    fontSize: 13,
    lineHeight: 19,
    color: colors.error,
  },
  chatThread: {
    gap: 14,
  },
  userBubbleWrap: {
    alignItems: 'flex-end',
  },
  userBubble: {
    maxWidth: '86%',
    backgroundColor: colors.inkDark,
    borderRadius: radius.md,
    borderBottomRightRadius: 4,
    paddingHorizontal: 15,
    paddingVertical: 11,
    gap: 3,
  },
  voiceMetaLabel: {
    fontSize: 11,
    fontWeight: '500',
    color: colors.onSurfaceMuted,
  },
  userBubbleText: {
    fontSize: 14,
    lineHeight: 20,
    color: colors.onInkDark,
  },
  botBlock: {
    gap: 10,
  },
  replyCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: 16,
    gap: 10,
    ...elevation.card,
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
    fontWeight: '700',
    color: colors.onSurface,
  },
  replyActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  speakBtn: {
    width: 34,
    height: 34,
    borderRadius: radius.xs,
    backgroundColor: colors.primaryContainer,
    alignItems: 'center',
    justifyContent: 'center',
  },
  traceBtn: {
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  traceToggle: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.primary,
  },
  replyText: {
    fontSize: 14.5,
    lineHeight: 22,
    color: colors.onSurfaceSecondary,
  },
  emailToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
  },
  emailToggleText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.info,
  },
  emailList: {
    paddingTop: 4,
  },
  emailItem: {
    paddingVertical: 8,
    gap: 2,
  },
  emailSubject: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.onSurface,
  },
  emailFrom: {
    fontSize: 11.5,
    color: colors.onSurfaceMuted,
  },
  thinkingBubble: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: 15,
  },
  thinkingText: {
    flex: 1,
    fontSize: 13,
    color: colors.onSurfaceSecondary,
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
    gap: 7,
  },
  conflictHeading: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.onWarningContainer,
  },
  conflictItem: {
    borderTopWidth: 1,
    borderTopColor: colors.warningBorder,
    paddingTop: 8,
    gap: 2,
  },
  conflictName: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.onWarningContainer,
  },
  conflictReason: {
    fontSize: 12.5,
    lineHeight: 18,
    color: colors.onWarningContainer,
  },
  conflictFix: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.primary,
    marginTop: 2,
  },
  approvalSection: {
    gap: 10,
  },
  approvalHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionSubLabel: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.onSurfaceSecondary,
  },
  approveAllBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.sm,
    backgroundColor: colors.primaryContainer,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
  },
  approveAllText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.primary,
  },
  approvalCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: 15,
    gap: 6,
    ...elevation.card,
  },
  approvalMeta: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.onSurfaceMuted,
  },
  approvalSummary: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.onSurface,
    lineHeight: 20,
  },
  approvalWarn: {
    fontSize: 12,
    color: colors.onWarningContainer,
  },
  approvalBtns: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
  rejectBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  rejectText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.onSurfaceSecondary,
  },
  approveBtn: {
    flex: 1.6,
    minHeight: 44,
    borderRadius: radius.sm,
    backgroundColor: colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  approveText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.onPrimary,
  },
  resolvedText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.success,
    marginTop: 2,
  },
  scheduleSection: {
    gap: 10,
    paddingTop: 4,
  },
  scheduleHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  scheduleHeading: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.onSurface,
  },
  seeAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minHeight: 36,
    paddingLeft: 8,
  },
  seeAllLink: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.primary,
  },
  scheduleCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    ...elevation.card,
  },
  scheduleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    minHeight: 58,
  },
  scheduleTime: {
    width: 72,
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.onSurfaceMuted,
    fontVariant: ['tabular-nums'],
  },
  timelineBar: {
    width: 3,
    height: 28,
    borderRadius: 2,
  },
  scheduleInfo: {
    flex: 1,
    gap: 2,
  },
  scheduleTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.onSurface,
  },
  scheduleSub: {
    fontSize: 12,
    color: colors.onSurfaceMuted,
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
  insightBarBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: radius.full,
    backgroundColor: colors.inkDark,
    paddingHorizontal: 18,
    minHeight: 42,
    ...elevation.floating,
  },
  insightBarText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.onInkDark,
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.35)',
    justifyContent: 'flex-end',
  },
  sheetCard: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: 22,
    paddingTop: 12,
    paddingBottom: 28,
    gap: 14,
  },
  dragHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.surfaceMuted,
    alignSelf: 'center',
    marginBottom: 4,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sheetTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.onSurface,
  },
  sheetCloseBtn: {
    width: 38,
    height: 38,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceSubtle,
  },
  sheetBody: {
    fontSize: 14.5,
    lineHeight: 22,
    color: colors.onSurfaceSecondary,
  },
  sheetActions: {
    flexDirection: 'row',
    gap: 10,
    paddingTop: 4,
  },
  sheetSecondaryBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetSecondaryText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.onSurface,
  },
  sheetPrimaryBtn: {
    flex: 1.4,
    minHeight: 46,
    borderRadius: radius.sm,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetPrimaryText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.onPrimary,
  },
});
