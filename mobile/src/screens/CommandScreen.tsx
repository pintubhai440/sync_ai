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
import {
  AlertTriangle,
  ArrowUp,
  Check,
  ChevronRight,
  Mail,
  Mic,
  RotateCcw,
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
import { colors, radius, spacing } from '../theme/tokens';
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
    keyword: 'Today Meetings',
    hint: 'Aaj ki scheduled meetings ka report',
    prompt: 'Aaj ka scheduled meeting report do',
  },
  {
    id: 'kw-gmail-summary',
    keyword: 'Gmail Summary',
    hint: 'Recent inbox emails aur important alerts summarize karo',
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
    keyword: 'Pending Tasks',
    hint: 'High priority tasks aur reminders dikhao',
    prompt: 'Mere pending tasks aur reminders dikhao',
  },
  {
    id: 'kw-reminder',
    keyword: 'Set Reminder',
    hint: 'Kisi kaam ke liye push reminder lagao',
    prompt: 'Kal subah 10 AM Demo Prep ka reminder lagao',
  },
];

const CHATBOX_EXAMPLES: Array<{ title: string; tag: string; prompt: string }> = [
  {
    title: 'Today Schedule Report',
    tag: 'Report',
    prompt: 'Aaj ka scheduled meeting report do',
  },
  {
    title: 'Summarize Gmail Emails',
    tag: 'Gmail',
    prompt: 'Mere recent Gmail emails ka summary do',
  },
  {
    title: 'Add Multiple Meetings',
    tag: 'Agent',
    prompt: 'Kal 11 AM Design Review aur 4 PM Demo Call add karo',
  },
  {
    title: 'Check Conflicts & Tasks',
    tag: 'Conflict',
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
      const cleanSubj = (em.subject || 'Email').slice(0, 44);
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
        throw new Error('No audio recorded. Please hold/speak for at least 1 second and tap stop.');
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
        {/* Greeting + Optional New Chat */}
        <View style={styles.greetingRow}>
          <Text style={styles.greeting}>
            {getGreeting()}, {userName}
          </Text>
          {messages.length > 0 && (
            <TouchableOpacity
              style={styles.clearBtn}
              onPress={() => {
                Speech.stop();
                setMessages([]);
                setErrorMsg(null);
              }}
            >
              <RotateCcw size={13} color={colors.onSurfaceMuted} />
              <Text style={styles.clearBtnText}>New Chat</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Chatbot Input Bar with embedded Send / Mic */}
        <View style={[styles.promptBar, inputFocused && styles.promptBarFocused]}>
          <TextInput
            style={styles.promptInput}
            placeholder="Search or ask Sync AI (meetings, Gmail, tasks)..."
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
                  <ArrowUp size={16} color={colors.onPrimary} />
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

        {/* Automatic Keyword Suggestions when tapping Search / Input box */}
        {inputFocused && !recordingActive && (
          <View style={styles.suggestionPanel}>
            <View style={styles.suggestionHeader}>
              <View style={styles.replyTitleRow}>
                <Sparkles size={13} color={colors.primary} />
                <Text style={styles.suggestionTitle}>Quick Keywords — Tap for instant answer</Text>
              </View>
              <TouchableOpacity
                onPress={() => {
                  setInputFocused(false);
                  Keyboard.dismiss();
                }}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <X size={15} color={colors.onSurfaceMuted} />
              </TouchableOpacity>
            </View>
            <View style={styles.suggestionList}>
              {filteredSuggestions.map((item) => (
                <TouchableOpacity
                  key={item.id}
                  style={styles.suggestionRow}
                  onPress={() => handleSelectSuggestion(item)}
                  disabled={loading}
                >
                  <View style={styles.keywordBadge}>
                    <Text style={styles.keywordBadgeText}>{item.keyword}</Text>
                  </View>
                  <Text style={styles.suggestionHint} numberOfLines={1}>
                    {item.hint}
                  </Text>
                  <ChevronRight size={14} color={colors.onSurfaceMuted} />
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}

        {/* Live Recording Status Banner */}
        {recordingActive && (
          <TouchableOpacity style={styles.recordingBanner} onPress={stopVoiceRecording}>
            <View style={styles.recordingDot} />
            <Text style={styles.recordingText}>
              Listening ({recordingSecs}s)... Speak now
            </Text>
            <View style={styles.stopChip}>
              <Text style={styles.stopChipText}>Stop &amp; Send</Text>
            </View>
          </TouchableOpacity>
        )}

        {/* Quick Prompts */}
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

        {/* 3-Column Stat Strip */}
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

        {/* Gmail Status Strip */}
        <TouchableOpacity
          style={[
            styles.gmailStrip,
            Boolean(googleConnected && gmailError) && styles.gmailStripWarn,
          ]}
          onPress={onOpenSettings}
          activeOpacity={0.75}
        >
          <Mail
            size={14}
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
              styles.gmailStripText,
              Boolean(googleConnected && gmailError) && styles.gmailStripWarnText,
            ]}
            numberOfLines={2}
          >
            {!googleConnected
              ? 'Connect Gmail & Google Calendar in Settings for email-aware chat'
              : gmailError
                ? `Gmail sync issue: ${gmailError}`
                : `Gmail & Calendar connected · ${gmailHighlights.length} recent email(s) synced for chat`}
          </Text>
          <ChevronRight size={14} color={colors.onSurfaceMuted} />
        </TouchableOpacity>

        {errorMsg && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        )}

        {/* Chatbox Examples Card when Empty OR Multi-Turn Thread */}
        {messages.length === 0 ? (
          loading ? (
            <View style={styles.thinkingBubble}>
              <ActivityIndicator size="small" color={colors.primary} />
              <Text style={styles.thinkingText}>
                Coordinating LangGraph agents &amp; checking schedule...
              </Text>
            </View>
          ) : (
            <View style={styles.examplesBox}>
              <View style={styles.examplesHeader}>
                <Sparkles size={15} color={colors.primary} />
                <Text style={styles.examplesTitle}>Sync AI Chatbox — Try an Example</Text>
              </View>
              <Text style={styles.examplesSubtitle}>
                Tap an example below or click the search bar above for keyword suggestions &amp; mic voice commands:
              </Text>
              <View style={styles.examplesGrid}>
                {CHATBOX_EXAMPLES.map((ex, idx) => (
                  <TouchableOpacity
                    key={idx}
                    style={styles.exampleItem}
                    onPress={() => handleRunText(ex.prompt)}
                    disabled={loading || recordingActive}
                  >
                    <View style={styles.exampleTopRow}>
                      <Text style={styles.exampleItemTitle}>{ex.title}</Text>
                      <View style={styles.exampleTag}>
                        <Text style={styles.exampleTagText}>{ex.tag}</Text>
                      </View>
                    </View>
                    <Text style={styles.examplePromptText}>“{ex.prompt}”</Text>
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
                        <View style={styles.voiceBadge}>
                          <Mic size={11} color={colors.onPrimary} />
                          <Text style={styles.voiceBadgeText}>Voice</Text>
                        </View>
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
                            <Volume2 size={14} color={colors.primary} />
                          </TouchableOpacity>
                        )}
                        {resp && resp.trace.length > 0 && (
                          <TouchableOpacity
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
                        <Mail size={13} color={colors.info} />
                        <Text style={styles.emailToggleText}>
                          {emailsOpen
                            ? 'Hide Gmail Inbox Snippets'
                            : `Gmail Context (${msgEmails.length} email${msgEmails.length > 1 ? 's' : ''})`}
                        </Text>
                      </TouchableOpacity>
                    )}

                    {emailsOpen && msgEmails.length > 0 && (
                      <View style={styles.emailList}>
                        {msgEmails.slice(0, 5).map((em) => (
                          <View key={em.id} style={styles.emailItem}>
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
                        <AlertTriangle size={15} color={colors.warning} />
                        <Text style={styles.conflictHeading}>
                          {resp.conflicts_detected.length} Conflict(s) Found
                        </Text>
                      </View>
                      {resp.conflicts_detected.map((c, idx) => (
                        <View key={idx} style={styles.conflictItem}>
                          <Text style={styles.conflictName}>
                            {c.title} · {c.severity.toUpperCase()}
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
                          PROPOSED ACTIONS ({resp.pending_approvals.length})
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

                  {resp && traceOpen && <AgentPipelineCard trace={resp.trace} />}
                </View>
              );
            })}

            {loading && (
              <View style={styles.thinkingBubble}>
                <ActivityIndicator size="small" color={colors.primary} />
                <Text style={styles.thinkingText}>
                  Coordinating LangGraph agents &amp; checking schedule...
                </Text>
              </View>
            )}
          </View>
        )}

        {/* Today's Schedule */}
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
                  <Text style={styles.scheduleTime} numberOfLines={1}>
                    {formatClock(ev.start_time)}
                  </Text>
                  <Text style={styles.scheduleTitle} numberOfLines={1}>
                    {ev.title}
                  </Text>
                </View>
              ))
            )}
          </View>
        </View>
      </ScrollView>

      {/* Floating AI Insight Pill */}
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
    paddingTop: 4,
    paddingBottom: 96,
    gap: 14,
  },
  greetingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  greeting: {
    fontSize: 22,
    lineHeight: 28,
    letterSpacing: -0.3,
    fontWeight: '500',
    color: colors.onSurface,
    flex: 1,
  },
  clearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.xs,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
  clearBtnText: {
    fontSize: 11,
    fontWeight: '500',
    color: colors.onSurfaceMuted,
  },
  promptBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.xs,
    paddingLeft: 14,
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
  recordingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.errorContainer,
    borderWidth: 1,
    borderColor: colors.errorBorder,
    borderRadius: radius.sm,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  recordingDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.error,
  },
  recordingText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.error,
    flex: 1,
  },
  stopChip: {
    backgroundColor: colors.error,
    borderRadius: radius.xs,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  stopChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.onPrimary,
  },
  suggestionPanel: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: radius.md,
    padding: 12,
    gap: 8,
  },
  suggestionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  suggestionTitle: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.onPrimaryContainer,
  },
  suggestionList: {
    gap: 6,
  },
  suggestionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 7,
    paddingHorizontal: 8,
    borderRadius: radius.xs,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
  },
  keywordBadge: {
    backgroundColor: colors.primaryContainer,
    borderRadius: radius.xs,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  keywordBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.onPrimaryContainer,
  },
  suggestionHint: {
    flex: 1,
    fontSize: 12,
    color: colors.onSurface,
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
    maxWidth: 250,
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
    paddingVertical: 12,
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
  gmailStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  gmailStripWarn: {
    backgroundColor: colors.warningContainer,
    borderColor: colors.warningBorder,
  },
  gmailStripText: {
    flex: 1,
    fontSize: 12,
    color: colors.onSurfaceMuted,
  },
  gmailStripWarnText: {
    color: colors.onWarningContainer,
  },
  examplesBox: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: 14,
    gap: 10,
  },
  examplesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  examplesTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.onSurface,
  },
  examplesSubtitle: {
    fontSize: 12,
    lineHeight: 17,
    color: colors.onSurfaceMuted,
  },
  examplesGrid: {
    gap: 8,
  },
  exampleItem: {
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 4,
  },
  exampleTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  exampleItemTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.onSurface,
  },
  exampleTag: {
    backgroundColor: colors.primaryContainer,
    borderRadius: radius.xs,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  exampleTagText: {
    fontSize: 10,
    fontWeight: '600',
    color: colors.onPrimaryContainer,
  },
  examplePromptText: {
    fontSize: 12,
    color: colors.primary,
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
  chatThread: {
    gap: 12,
  },
  userBubbleWrap: {
    alignItems: 'flex-end',
  },
  userBubble: {
    maxWidth: '88%',
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 4,
  },
  voiceBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    opacity: 0.9,
  },
  voiceBadgeText: {
    fontSize: 10,
    fontWeight: '600',
    color: colors.onPrimary,
    textTransform: 'uppercase',
  },
  userBubbleText: {
    fontSize: 14,
    lineHeight: 20,
    color: colors.onPrimary,
  },
  botBlock: {
    gap: 10,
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
  replyActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  speakBtn: {
    width: 26,
    height: 26,
    borderRadius: radius.xs,
    backgroundColor: colors.primaryContainer,
    alignItems: 'center',
    justifyContent: 'center',
  },
  traceToggle: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.primary,
  },
  replyText: {
    fontSize: 14,
    lineHeight: 21,
    color: colors.onSurface,
  },
  emailToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingTop: 4,
  },
  emailToggleText: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.info,
  },
  emailList: {
    backgroundColor: colors.infoContainer,
    borderWidth: 1,
    borderColor: colors.infoBorder,
    borderRadius: radius.sm,
    padding: 10,
    gap: 6,
  },
  emailItem: {
    gap: 1,
  },
  emailSubject: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.onInfoContainer,
  },
  emailFrom: {
    fontSize: 11,
    color: colors.onSurfaceMuted,
  },
  thinkingBubble: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: 14,
  },
  thinkingText: {
    fontSize: 13,
    color: colors.onSurfaceMuted,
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
  approvalHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionSubLabel: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.4,
    color: colors.onSurfaceMuted,
  },
  approveAllBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.xs,
    backgroundColor: colors.primaryContainer,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
  },
  approveAllText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.onPrimaryContainer,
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
    gap: 12,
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
    width: 80,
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
