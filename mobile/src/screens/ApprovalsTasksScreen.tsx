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
import { AlertTriangle, Check, ShieldCheck, X } from 'lucide-react-native';
import { decideApproval } from '../services/api';
import { scheduleLocalReminderNotification } from '../services/notifications';
import { colors, elevation, radius, spacing } from '../theme/tokens';
import type { PendingApprovalItem, ScheduleEventItem } from '../types';

interface Props {
  approvals: PendingApprovalItem[];
  events: ScheduleEventItem[];
  refreshing: boolean;
  onRefresh: () => Promise<void>;
}

export function ApprovalsTasksScreen({
  approvals,
  events,
  refreshing,
  onRefresh,
}: Props) {
  const [busyId, setBusyId] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const pending = approvals.filter((a) => a.status === 'pending');
  const history = approvals.filter((a) => a.status !== 'pending');
  const conflicts = events.filter((e) => e.has_conflict);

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

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
    >
      <View>
        <Text style={styles.title}>Schedule &amp; Approvals</Text>
        <Text style={styles.subtitle}>
          {pending.length} awaiting consent · {conflicts.length} conflict alert(s)
        </Text>
      </View>

      {errorMsg && (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{errorMsg}</Text>
        </View>
      )}

      {conflicts.length > 0 && (
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionLabel}>Conflict Radar</Text>
          {conflicts.map((ev) => (
            <View key={ev.id} style={styles.conflictCard}>
              <View style={styles.conflictHead}>
                <AlertTriangle size={16} color={colors.warning} />
                <Text style={styles.conflictTitle}>{ev.title}</Text>
              </View>
              <Text style={styles.conflictReason}>{ev.conflict_reason}</Text>
            </View>
          ))}
        </View>
      )}

      <View style={styles.sectionBlock}>
        <Text style={styles.sectionLabel}>Pending Human-in-the-Loop Approvals</Text>
        {pending.length === 0 ? (
          <View style={styles.emptyCard}>
            <ShieldCheck size={28} color={colors.onSurfaceMuted} />
            <Text style={styles.emptyTitle}>All caught up</Text>
            <Text style={styles.emptyText}>
              Any calendar change, task, or reminder proposed by Sync AI waits here for your consent.
            </Text>
          </View>
        ) : (
          pending.map((item) => {
            const isBusy = busyId === item.id;
            return (
              <View key={item.id} style={styles.approvalCard}>
                <Text style={styles.metaText}>
                  {item.agent_name} · {item.priority} priority
                </Text>
                <Text style={styles.cardTitle}>{item.summary}</Text>
                {!!item.conflict_warning && (
                  <Text style={styles.warnText}>{item.conflict_warning}</Text>
                )}
                <View style={styles.actionRow}>
                  <TouchableOpacity
                    style={styles.rejectBtn}
                    onPress={() => handleDecision(item.id, 'reject')}
                    disabled={isBusy}
                  >
                    <X size={15} color={colors.onSurfaceSecondary} />
                    <Text style={styles.rejectLabel}>Reject</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.approveBtn}
                    onPress={() => handleDecision(item.id, 'approve')}
                    disabled={isBusy}
                  >
                    {isBusy ? (
                      <ActivityIndicator size="small" color={colors.onPrimary} />
                    ) : (
                      <>
                        <Check size={15} color={colors.onPrimary} />
                        <Text style={styles.approveLabel}>Approve &amp; Execute</Text>
                      </>
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            );
          })
        )}
      </View>

      {history.length > 0 && (
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionLabel}>Recent Decisions</Text>
          <View style={styles.historyBox}>
            {history.slice(0, 12).map((item, idx) => (
              <View
                key={item.id}
                style={[styles.historyRow, idx < Math.min(history.length, 12) - 1 && styles.rowBorder]}
              >
                <View style={styles.historyTop}>
                  <Text style={styles.historyTitle} numberOfLines={1}>
                    {item.summary}
                  </Text>
                  <Text
                    style={[
                      styles.historyStatus,
                      item.status === 'rejected'
                        ? { color: colors.error }
                        : { color: colors.success },
                    ]}
                  >
                    {item.status}
                  </Text>
                </View>
                {!!item.execution_result && (
                  <Text style={styles.historyNote}>{item.execution_result}</Text>
                )}
              </View>
            ))}
          </View>
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: spacing.page, paddingTop: 12, paddingBottom: 32, gap: 18 },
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
  errorBox: {
    backgroundColor: colors.errorContainer,
    borderWidth: 1,
    borderColor: colors.errorBorder,
    borderRadius: radius.md,
    padding: 12,
  },
  errorText: { fontSize: 13, color: colors.error },
  sectionBlock: { gap: 10 },
  sectionLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.onSurfaceSecondary,
  },
  conflictCard: {
    backgroundColor: colors.warningContainer,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    borderRadius: radius.md,
    padding: 14,
    gap: 4,
  },
  conflictHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  conflictTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: colors.onWarningContainer,
  },
  conflictReason: {
    fontSize: 12.5,
    lineHeight: 18,
    color: colors.onWarningContainer,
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
  approvalCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: 15,
    gap: 6,
    ...elevation.card,
  },
  metaText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.onSurfaceMuted,
  },
  cardTitle: {
    fontSize: 14.5,
    fontWeight: '600',
    color: colors.onSurface,
    lineHeight: 20,
  },
  warnText: {
    fontSize: 12,
    color: colors.onWarningContainer,
  },
  actionRow: {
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
  rejectLabel: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.onSurfaceSecondary,
  },
  approveBtn: {
    flex: 1.5,
    minHeight: 44,
    borderRadius: radius.sm,
    backgroundColor: colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  approveLabel: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.onPrimary,
  },
  historyBox: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    ...elevation.card,
  },
  historyRow: {
    paddingVertical: 13,
    gap: 3,
  },
  rowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  historyTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  historyTitle: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.onSurface,
  },
  historyStatus: {
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'capitalize',
  },
  historyNote: {
    fontSize: 12,
    color: colors.onSurfaceMuted,
  },
});
