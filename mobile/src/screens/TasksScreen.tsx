import React, { useState } from 'react';
import {
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Bell, CheckSquare, Clock, Plus, Square } from 'lucide-react-native';
import { createQuickTask, updateTaskStatus } from '../services/api';
import { colors, elevation, radius, spacing } from '../theme/tokens';
import type { ReminderRecord, TaskRecord } from '../types';

interface Props {
  tasks: TaskRecord[];
  reminders: ReminderRecord[];
  refreshing: boolean;
  onRefresh: () => Promise<void>;
}

export function TasksScreen({ tasks, reminders, refreshing, onRefresh }: Props) {
  const [segment, setSegment] = useState<'tasks' | 'reminders'>('tasks');
  const [busyId, setBusyId] = useState<number | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState<'high' | 'medium' | 'low'>('medium');
  const [saving, setSaving] = useState(false);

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

  const handleCreateTask = async () => {
    if (!title.trim() || saving) return;
    setSaving(true);
    try {
      await createQuickTask(title.trim(), priority);
      setTitle('');
      setPriority('medium');
      setModalOpen(false);
      await onRefresh();
    } finally {
      setSaving(false);
    }
  };

  const activeCount = tasks.filter((t) => t.status !== 'completed').length;
  const completedCount = tasks.length - activeCount;
  const completionPct = tasks.length > 0 ? Math.round((completedCount / tasks.length) * 100) : 0;

  return (
    <View style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        <View style={styles.headerRow}>
          <View>
            <Text style={styles.title}>Tasks &amp; Reminders</Text>
            <Text style={styles.subtitle}>
              {activeCount} active · {reminders.length} scheduled reminder(s)
            </Text>
          </View>
          <TouchableOpacity style={styles.addBtn} onPress={() => setModalOpen(true)}>
            <Plus size={16} color={colors.onPrimary} />
            <Text style={styles.addBtnText}>New Task</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.progressCard}>
          <View style={styles.progressTop}>
            <Text style={styles.progressLabel}>Completion progress</Text>
            <Text style={styles.progressPct}>
              {completedCount}/{tasks.length} done ({completionPct}%)
            </Text>
          </View>
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${completionPct}%` }]} />
          </View>
        </View>

        <View style={styles.segmentWrap}>
          <TouchableOpacity
            style={[styles.segTab, segment === 'tasks' && styles.segTabActive]}
            onPress={() => setSegment('tasks')}
          >
            <Text style={[styles.segText, segment === 'tasks' && styles.segTextActive]}>
              Tasks ({tasks.length})
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.segTab, segment === 'reminders' && styles.segTabActive]}
            onPress={() => setSegment('reminders')}
          >
            <Text style={[styles.segText, segment === 'reminders' && styles.segTextActive]}>
              Reminders ({reminders.length})
            </Text>
          </TouchableOpacity>
        </View>

        {segment === 'tasks' ? (
          tasks.length === 0 ? (
            <View style={styles.emptyCard}>
              <CheckSquare size={26} color={colors.onSurfaceMuted} />
              <Text style={styles.emptyTitle}>No tasks yet</Text>
              <Text style={styles.emptyText}>
                Tap + New Task, ask Sync AI on Home, or sync Google Tasks in Settings.
              </Text>
            </View>
          ) : (
            <View style={styles.listCard}>
              {tasks.map((task, idx) => {
                const done = task.status === 'completed';
                const pColor =
                  task.priority === 'high'
                    ? colors.warning
                    : task.priority === 'medium'
                      ? colors.primary
                      : colors.info;

                return (
                  <TouchableOpacity
                    key={task.id}
                    style={[styles.taskRow, idx < tasks.length - 1 && styles.rowBorder]}
                    onPress={() => handleCycleTask(task)}
                    disabled={busyId === task.id}
                  >
                    <View style={styles.checkWrap}>
                      {done ? (
                        <CheckSquare size={20} color={colors.success} />
                      ) : (
                        <Square
                          size={20}
                          color={
                            task.status === 'in_progress' ? colors.primary : colors.onSurfaceMuted
                          }
                        />
                      )}
                    </View>
                    <View style={styles.taskBody}>
                      <Text style={[styles.taskTitle, done && styles.taskTitleDone]}>
                        {task.title}
                      </Text>
                      <View style={styles.taskMetaRow}>
                        <View style={[styles.priorityDot, { backgroundColor: pColor }]} />
                        <Text style={styles.taskMeta}>
                          <Text style={{ color: pColor, fontWeight: '600' }}>
                            {task.priority} priority
                          </Text>
                          {' · '}
                          {task.status.replace('_', ' ')}
                          {' · '}
                          {task.source_app.replace('_', ' ')}
                        </Text>
                      </View>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          )
        ) : reminders.length === 0 ? (
          <View style={styles.emptyCard}>
            <Bell size={26} color={colors.onSurfaceMuted} />
            <Text style={styles.emptyTitle}>No reminders scheduled</Text>
            <Text style={styles.emptyText}>
              Ask Sync AI to remind you before any meeting and approve it in Schedule.
            </Text>
          </View>
        ) : (
          <View style={styles.remList}>
            {reminders.map((rem) => (
              <View key={rem.id} style={styles.remCard}>
                <View style={styles.remTop}>
                  <Clock size={14} color={colors.success} />
                  <Text style={styles.remTime}>
                    {new Date(rem.remind_at).toLocaleString()}
                  </Text>
                </View>
                <Text style={styles.remTitle}>{rem.title}</Text>
                <Text style={styles.remMeta}>
                  {rem.channel.replace('_', ' ')} · {rem.status}
                </Text>
              </View>
            ))}
          </View>
        )}
      </ScrollView>

      <Modal visible={modalOpen} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.dragHandle} />
            <Text style={styles.modalTitle}>Create Task</Text>
            <TextInput
              style={styles.input}
              placeholder="What needs to be done?"
              placeholderTextColor={colors.onSurfaceMuted}
              value={title}
              onChangeText={setTitle}
            />
            <View style={styles.priorityPicker}>
              {(['high', 'medium', 'low'] as const).map((p) => (
                <TouchableOpacity
                  key={p}
                  style={[styles.pChoice, priority === p && styles.pChoiceActive]}
                  onPress={() => setPriority(p)}
                >
                  <Text style={[styles.pChoiceText, priority === p && styles.pChoiceTextActive]}>
                    {p.charAt(0).toUpperCase() + p.slice(1)}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setModalOpen(false)}>
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.saveBtn} onPress={handleCreateTask} disabled={saving}>
                <Text style={styles.saveText}>{saving ? 'Saving...' : 'Save Task'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: spacing.page, paddingTop: 12, paddingBottom: 32, gap: 16 },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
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
    fontVariant: ['tabular-nums'],
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.primary,
    borderRadius: radius.sm,
    height: 40,
    paddingHorizontal: 14,
  },
  addBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.onPrimary,
  },
  progressCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: 14,
    gap: 8,
    ...elevation.card,
  },
  progressTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  progressLabel: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.onSurfaceSecondary,
  },
  progressPct: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.primary,
    fontVariant: ['tabular-nums'],
  },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.surfaceSubtle,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
    backgroundColor: colors.primary,
  },
  segmentWrap: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceSubtle,
    borderRadius: radius.md,
    padding: 4,
    gap: 4,
  },
  segTab: {
    flex: 1,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
  },
  segTabActive: {
    backgroundColor: colors.surface,
    ...elevation.card,
  },
  segText: {
    fontSize: 13,
    fontWeight: '500',
    color: colors.onSurfaceMuted,
  },
  segTextActive: {
    color: colors.onSurface,
    fontWeight: '700',
  },
  emptyCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: 28,
    alignItems: 'center',
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.onSurface,
    marginTop: 10,
  },
  emptyText: {
    fontSize: 13,
    color: colors.onSurfaceMuted,
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 19,
  },
  listCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    ...elevation.card,
  },
  taskRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingVertical: 15,
    minHeight: 60,
  },
  rowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  checkWrap: {
    paddingTop: 1,
  },
  taskBody: {
    flex: 1,
    gap: 4,
  },
  taskTitle: {
    fontSize: 14.5,
    fontWeight: '600',
    color: colors.onSurface,
  },
  taskTitleDone: {
    textDecorationLine: 'line-through',
    color: colors.onSurfaceMuted,
  },
  taskMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  priorityDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  taskMeta: {
    fontSize: 12,
    color: colors.onSurfaceMuted,
  },
  remList: {
    gap: 10,
  },
  remCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: 15,
    gap: 4,
    ...elevation.card,
  },
  remTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  remTime: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.success,
    fontVariant: ['tabular-nums'],
  },
  remTitle: {
    fontSize: 14.5,
    fontWeight: '600',
    color: colors.onSurface,
  },
  remMeta: {
    fontSize: 12,
    color: colors.onSurfaceMuted,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.35)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: 22,
    paddingTop: 12,
    paddingBottom: 28,
    gap: 12,
  },
  dragHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.surfaceMuted,
    alignSelf: 'center',
    marginBottom: 4,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.onSurface,
  },
  input: {
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 14,
    height: 48,
    fontSize: 14.5,
    color: colors.onSurface,
  },
  priorityPicker: {
    flexDirection: 'row',
    gap: 8,
  },
  pChoice: {
    flex: 1,
    minHeight: 42,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pChoiceActive: {
    backgroundColor: colors.primaryContainer,
    borderColor: colors.primary,
  },
  pChoiceText: {
    fontSize: 13,
    fontWeight: '500',
    color: colors.onSurfaceMuted,
  },
  pChoiceTextActive: {
    color: colors.primary,
    fontWeight: '700',
  },
  modalActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
  cancelBtn: {
    flex: 1,
    height: 46,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.onSurfaceSecondary,
  },
  saveBtn: {
    flex: 1.4,
    height: 46,
    borderRadius: radius.sm,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.onPrimary,
  },
});
