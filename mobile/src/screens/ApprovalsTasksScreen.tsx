import React, { useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Bell, Check, CheckSquare, Clock, ShieldCheck, X } from 'lucide-react-native';
import { decideApproval, updateTaskStatus } from '../services/api';
import { scheduleLocalReminderNotification } from '../services/notifications';
import type { PendingApprovalItem, ReminderRecord, TaskRecord } from '../types';

interface Props {
  approvals: PendingApprovalItem[];
  tasks: TaskRecord[];
  reminders: ReminderRecord[];
  refreshing: boolean;
  onRefresh: () => Promise<void>;
}

export function ApprovalsTasksScreen({
  approvals,
  tasks,
  reminders,
  refreshing,
  onRefresh,
}: Props) {
  const [segment, setSegment] = useState<'approvals' | 'tasks' | 'reminders'>('approvals');
  const [busyId, setBusyId] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const pendingCount = approvals.filter((a) => a.status === 'pending').length;

  const handleDecision = async (id: number, decision: 'approve' | 'reject') => {
    setBusyId(id);
    setErrorMsg(null);
    try {
      const res = await decideApproval(id, decision);
      if (decision === 'approve' && res.reminder) {
        await scheduleLocalReminderNotification(res.reminder.title, res.reminder.remind_at);
      }
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCycleTask = async (task: TaskRecord) => {
    const nextStatus =
      task.status === 'pending'
        ? 'in_progress'
        : task.status === 'in_progress'
        ? 'completed'
        : 'pending';
    setBusyId(task.id);
    try {
      await updateTaskStatus(task.id, nextStatus);
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
    >
      <Text style={styles.title}>Approvals & Progress</Text>
      <Text style={styles.subtitle}>
        {pendingCount} pending approval(s) · {tasks.length} tasks · {reminders.length} reminders
      </Text>

      <View style={styles.segmentedBar}>
        <TouchableOpacity
          style={[styles.segBtn, segment === 'approvals' && styles.segBtnActive]}
          onPress={() => setSegment('approvals')}
        >
          <Text style={[styles.segText, segment === 'approvals' && styles.segTextActive]}>
            Approvals ({pendingCount})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.segBtn, segment === 'tasks' && styles.segBtnActive]}
          onPress={() => setSegment('tasks')}
        >
          <Text style={[styles.segText, segment === 'tasks' && styles.segTextActive]}>
            Tasks ({tasks.length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.segBtn, segment === 'reminders' && styles.segBtnActive]}
          onPress={() => setSegment('reminders')}
        >
          <Text style={[styles.segText, segment === 'reminders' && styles.segTextActive]}>
            Reminders ({reminders.length})
          </Text>
        </TouchableOpacity>
      </View>

      {errorMsg && (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{errorMsg}</Text>
        </View>
      )}

      {segment === 'approvals' && (
        <View>
          {approvals.length === 0 ? (
            <View style={styles.emptyCard}>
              <ShieldCheck size={28} color="#94A3B8" />
              <Text style={styles.emptyTitle}>No approvals in queue</Text>
              <Text style={styles.emptyText}>
                Whenever specialized agents propose a calendar change, task, or reminder, it waits here for your consent.
              </Text>
            </View>
          ) : (
            approvals.map((item) => {
              const isPending = item.status === 'pending';
              const isBusy = busyId === item.id;
              return (
                <View key={item.id} style={styles.card}>
                  <Text style={styles.metaText}>
                    {item.agent_name} · {item.priority.toUpperCase()} · {item.status.toUpperCase()}
                  </Text>
                  <Text style={styles.cardTitle}>{item.summary}</Text>
                  {!!item.conflict_warning && (
                    <Text style={styles.warnText}>{item.conflict_warning}</Text>
                  )}
                  {!!item.execution_result && (
                    <Text style={styles.execText}>{item.execution_result}</Text>
                  )}

                  {isPending && (
                    <View style={styles.actionRow}>
                      <TouchableOpacity
                        style={styles.rejectBtn}
                        onPress={() => handleDecision(item.id, 'reject')}
                        disabled={isBusy}
                      >
                        <X size={16} color="#475569" />
                        <Text style={styles.rejectLabel}>Reject</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.approveBtn}
                        onPress={() => handleDecision(item.id, 'approve')}
                        disabled={isBusy}
                      >
                        {isBusy ? (
                          <ActivityIndicator size="small" color="#FFFFFF" />
                        ) : (
                          <>
                            <Check size={16} color="#FFFFFF" />
                            <Text style={styles.approveLabel}>Approve</Text>
                          </>
                        )}
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
              );
            })
          )}
        </View>
      )}

      {segment === 'tasks' && (
        <View>
          {tasks.length === 0 ? (
            <View style={styles.emptyCard}>
              <CheckSquare size={28} color="#94A3B8" />
              <Text style={styles.emptyTitle}>No tasks tracked yet</Text>
              <Text style={styles.emptyText}>
                Approve a task proposal from the Coordinator Agent or sync Google Tasks.
              </Text>
            </View>
          ) : (
            tasks.map((task) => (
              <TouchableOpacity
                key={task.id}
                style={styles.card}
                onPress={() => handleCycleTask(task)}
                disabled={busyId === task.id}
              >
                <View style={styles.taskTop}>
                  <Text style={styles.metaText}>
                    {task.priority.toUpperCase()} · {task.source_app.replace('_', ' ')}
                  </Text>
                  <Text
                    style={[
                      styles.statusLabel,
                      task.status === 'completed' && styles.statusCompleted,
                    ]}
                  >
                    {task.status.replace('_', ' ').toUpperCase()}
                  </Text>
                </View>
                <Text
                  style={[
                    styles.cardTitle,
                    task.status === 'completed' && styles.completedStrike,
                  ]}
                >
                  {task.title}
                </Text>
                {!!task.description && (
                  <Text style={styles.descText}>{task.description}</Text>
                )}
                <Text style={styles.tapHint}>Tap to advance task status</Text>
              </TouchableOpacity>
            ))
          )}
        </View>
      )}

      {segment === 'reminders' && (
        <View>
          {reminders.length === 0 ? (
            <View style={styles.emptyCard}>
              <Bell size={28} color="#94A3B8" />
              <Text style={styles.emptyTitle}>No reminders scheduled</Text>
              <Text style={styles.emptyText}>
                Ask the Coordinator to set a reminder and approve it to schedule a local mobile alert.
              </Text>
            </View>
          ) : (
            reminders.map((rem) => (
              <View key={rem.id} style={styles.card}>
                <View style={styles.remRow}>
                  <Clock size={15} color="#1D4ED8" />
                  <Text style={styles.remTime}>
                    {new Date(rem.remind_at).toLocaleString()} · {rem.channel.replace('_', ' ')}
                  </Text>
                </View>
                <Text style={styles.cardTitle}>{rem.title}</Text>
                <Text style={styles.metaText}>Status: {rem.status.toUpperCase()}</Text>
              </View>
            ))
          )}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  content: { padding: 16, paddingBottom: 32 },
  title: { fontSize: 22, fontWeight: '700', color: '#0F172A' },
  subtitle: { fontSize: 13, color: '#64748B', marginTop: 2, fontVariant: ['tabular-nums'] },
  segmentedBar: {
    flexDirection: 'row',
    backgroundColor: '#E2E8F0',
    borderRadius: 12,
    padding: 4,
    marginTop: 14,
    marginBottom: 14,
  },
  segBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 9,
    alignItems: 'center',
  },
  segBtnActive: { backgroundColor: '#FFFFFF' },
  segText: { fontSize: 12, fontWeight: '600', color: '#475569' },
  segTextActive: { color: '#0F172A' },
  errorBox: {
    backgroundColor: '#FEF2F2',
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  errorText: { fontSize: 13, color: '#B91C1C' },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 28,
    alignItems: 'center',
  },
  emptyTitle: { fontSize: 16, fontWeight: '700', color: '#0F172A', marginTop: 10 },
  emptyText: { fontSize: 13, color: '#64748B', textAlign: 'center', marginTop: 6, lineHeight: 19 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    marginBottom: 10,
  },
  metaText: { fontSize: 11, fontWeight: '600', color: '#64748B', marginBottom: 4 },
  cardTitle: { fontSize: 15, fontWeight: '600', color: '#0F172A' },
  warnText: { fontSize: 12, color: '#B45309', marginTop: 4 },
  execText: { fontSize: 12, color: '#15803D', marginTop: 6, fontWeight: '500' },
  actionRow: { flexDirection: 'row', gap: 10, marginTop: 12 },
  rejectBtn: {
    flex: 1,
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  rejectLabel: { fontSize: 13, fontWeight: '600', color: '#475569' },
  approveBtn: {
    flex: 1.5,
    height: 40,
    borderRadius: 10,
    backgroundColor: '#16A34A',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  approveLabel: { fontSize: 13, fontWeight: '600', color: '#FFFFFF' },
  taskTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  statusLabel: { fontSize: 11, fontWeight: '700', color: '#1D4ED8' },
  statusCompleted: { color: '#16A34A' },
  completedStrike: { textDecorationLine: 'line-through', color: '#64748B' },
  descText: { fontSize: 13, color: '#475569', marginTop: 4 },
  tapHint: { fontSize: 11, color: '#94A3B8', marginTop: 8 },
  remRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 },
  remTime: { fontSize: 12, color: '#1D4ED8', fontWeight: '600', fontVariant: ['tabular-nums'] },
});
