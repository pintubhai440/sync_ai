import React, { useMemo, useState } from 'react';
import {
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import Svg, { Circle, G, Line, Rect, Text as SvgText } from 'react-native-svg';
import {
  AlertTriangle,
  ArrowUpRight,
  Bell,
  Bot,
  Calendar,
  CheckCircle2,
  ListChecks,
  Mail,
  ShieldCheck,
} from 'lucide-react-native';
import { colors, elevation, radius, spacing } from '../theme/tokens';
import type {
  AgentRunRecord,
  PendingApprovalItem,
  ReminderRecord,
  ScheduleEventItem,
  TaskRecord,
} from '../types';

type TimeRange = 'day' | 'week' | 'month';

interface Props {
  events: ScheduleEventItem[];
  tasks: TaskRecord[];
  reminders: ReminderRecord[];
  approvals: PendingApprovalItem[];
  agentRuns: AgentRunRecord[];
  googleIntegration: {
    connected: boolean;
    connected_email: string | null;
    gmail_error?: string | null;
  };
  refreshing: boolean;
  onRefresh: () => Promise<void>;
  onOpenSchedule: () => void;
  onOpenTasks: () => void;
  onOpenSettings: () => void;
}

interface BucketDatum {
  key: string;
  label: string;
  assigned: number;
  completed: number;
  events: number;
  conflicts: number;
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}

function endOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
}

function parseDateSafe(iso?: string | null): Date | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

function DonutGauge({
  completionPct,
  conflictPct,
}: {
  completionPct: number;
  conflictPct: number;
}) {
  const size = 96;
  const stroke = 9;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const innerR = r - 13;
  const innerC = 2 * Math.PI * innerR;

  const compOffset = c * (1 - Math.min(100, Math.max(0, completionPct)) / 100);
  const confOffset = innerC * (1 - Math.min(100, Math.max(0, conflictPct)) / 100);

  return (
    <View style={styles.gaugeWrap}>
      <Svg width={size} height={size}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={colors.surfaceSubtle}
          strokeWidth={stroke}
          fill="none"
        />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={colors.primary}
          strokeWidth={stroke}
          strokeDasharray={`${c} ${c}`}
          strokeDashoffset={compOffset}
          strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          fill="none"
        />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={innerR}
          stroke={colors.surfaceSubtle}
          strokeWidth={6}
          fill="none"
        />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={innerR}
          stroke={conflictPct > 0 ? colors.warning : colors.success}
          strokeWidth={6}
          strokeDasharray={`${innerC} ${innerC}`}
          strokeDashoffset={confOffset}
          strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          fill="none"
        />
      </Svg>
      <View style={styles.gaugeCenter}>
        <Text style={styles.gaugeValue}>{completionPct}%</Text>
        <Text style={styles.gaugeSub}>Done</Text>
      </View>
    </View>
  );
}

export function DashboardScreen({
  events,
  tasks,
  reminders,
  approvals,
  agentRuns,
  googleIntegration,
  refreshing,
  onRefresh,
  onOpenSchedule,
  onOpenTasks,
  onOpenSettings,
}: Props) {
  const [range, setRange] = useState<TimeRange>('week');
  const [selectedBucketIdx, setSelectedBucketIdx] = useState<number | null>(null);

  const analytics = useMemo(() => {
    const now = new Date();
    let windowStart: Date;
    let windowEnd: Date;

    if (range === 'day') {
      windowStart = startOfDay(now);
      windowEnd = endOfDay(now);
    } else if (range === 'week') {
      const dayOfWeek = now.getDay(); // 0=Sun..6=Sat
      const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
      const mon = new Date(now);
      mon.setDate(now.getDate() + mondayOffset);
      windowStart = startOfDay(mon);
      const sun = new Date(mon);
      sun.setDate(mon.getDate() + 6);
      windowEnd = endOfDay(sun);
    } else {
      windowStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
      windowEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
    }

    const inWindow = (d: Date | null) =>
      d !== null && d.getTime() >= windowStart.getTime() && d.getTime() <= windowEnd.getTime();

    const rangeEvents = events.filter((ev) => inWindow(parseDateSafe(ev.start_time)));
    const rangeTasks = tasks.filter((t) => {
      const refDate = parseDateSafe(t.due_at) || parseDateSafe(t.created_at);
      return inWindow(refDate);
    });

    // If user selects 1-Day or Week and has active unscheduled tasks without due_at created earlier, include pending backlog note
    const effectiveTasks = rangeTasks.length > 0 ? rangeTasks : range === 'month' ? tasks : rangeTasks;
    const assignedCount = effectiveTasks.length;
    const completedCount = effectiveTasks.filter((t) => t.status === 'completed').length;
    const inProgressCount = effectiveTasks.filter((t) => t.status === 'in_progress').length;
    const pendingCount = effectiveTasks.filter((t) => t.status === 'pending').length;

    const conflictingEvents = rangeEvents.filter((e) => e.has_conflict);
    const conflictPercent =
      rangeEvents.length > 0
        ? Math.round((conflictingEvents.length / rangeEvents.length) * 100)
        : 0;
    const completionPercent =
      assignedCount > 0 ? Math.round((completedCount / assignedCount) * 100) : 0;

    // Build SVG bar chart buckets
    let buckets: BucketDatum[] = [];
    if (range === 'day') {
      const labels = ['Morning', 'Midday', 'Afternoon', 'Evening'];
      buckets = labels.map((label, idx) => ({
        key: `day-${idx}`,
        label,
        assigned: 0,
        completed: 0,
        events: 0,
        conflicts: 0,
      }));
      const slotForHour = (h: number) => (h < 12 ? 0 : h < 16 ? 1 : h < 20 ? 2 : 3);
      rangeEvents.forEach((ev) => {
        const d = parseDateSafe(ev.start_time);
        if (!d) return;
        const s = slotForHour(d.getHours());
        buckets[s].events += 1;
        if (ev.has_conflict) buckets[s].conflicts += 1;
      });
      effectiveTasks.forEach((t) => {
        const d = parseDateSafe(t.due_at) || parseDateSafe(t.created_at);
        if (!d) return;
        const s = slotForHour(d.getHours());
        buckets[s].assigned += 1;
        if (t.status === 'completed') buckets[s].completed += 1;
      });
    } else if (range === 'week') {
      const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
      buckets = dayNames.map((label, idx) => ({
        key: `wk-${idx}`,
        label,
        assigned: 0,
        completed: 0,
        events: 0,
        conflicts: 0,
      }));
      const monMs = windowStart.getTime();
      const idxForDate = (d: Date) => {
        const diffDays = Math.floor((startOfDay(d).getTime() - monMs) / (24 * 3600 * 1000));
        return Math.min(6, Math.max(0, diffDays));
      };
      rangeEvents.forEach((ev) => {
        const d = parseDateSafe(ev.start_time);
        if (!d) return;
        const idx = idxForDate(d);
        buckets[idx].events += 1;
        if (ev.has_conflict) buckets[idx].conflicts += 1;
      });
      effectiveTasks.forEach((t) => {
        const d = parseDateSafe(t.due_at) || parseDateSafe(t.created_at);
        if (!d) return;
        const idx = idxForDate(d);
        buckets[idx].assigned += 1;
        if (t.status === 'completed') buckets[idx].completed += 1;
      });
    } else {
      buckets = ['Wk 1', 'Wk 2', 'Wk 3', 'Wk 4'].map((label, idx) => ({
        key: `mo-${idx}`,
        label,
        assigned: 0,
        completed: 0,
        events: 0,
        conflicts: 0,
      }));
      const weekIdxForDate = (d: Date) => Math.min(3, Math.floor((d.getDate() - 1) / 7));
      rangeEvents.forEach((ev) => {
        const d = parseDateSafe(ev.start_time);
        if (!d) return;
        const idx = weekIdxForDate(d);
        buckets[idx].events += 1;
        if (ev.has_conflict) buckets[idx].conflicts += 1;
      });
      effectiveTasks.forEach((t) => {
        const d = parseDateSafe(t.due_at) || parseDateSafe(t.created_at);
        if (!d) return;
        const idx = weekIdxForDate(d);
        buckets[idx].assigned += 1;
        if (t.status === 'completed') buckets[idx].completed += 1;
      });
    }

    const highPriorityCount = effectiveTasks.filter((t) => t.priority === 'high').length;
    const medPriorityCount = effectiveTasks.filter((t) => t.priority === 'medium').length;
    const lowPriorityCount = effectiveTasks.filter((t) => t.priority === 'low').length;

    const pendingApprovals = approvals.filter((a) => a.status === 'pending').length;
    const approvedCount = approvals.filter((a) => a.status === 'approved').length;
    const decidedApprovals = approvals.filter((a) => a.status !== 'pending').length;
    const approvalRate =
      decidedApprovals > 0 ? Math.round((approvedCount / decidedApprovals) * 100) : 100;

    return {
      assignedCount,
      completedCount,
      inProgressCount,
      pendingCount,
      eventsCount: rangeEvents.length,
      conflictsCount: conflictingEvents.length,
      conflictingEvents,
      conflictPercent,
      completionPercent,
      buckets,
      highPriorityCount,
      medPriorityCount,
      lowPriorityCount,
      pendingApprovals,
      approvalRate,
      overallTasksTotal: tasks.length,
      overallCompleted: tasks.filter((t) => t.status === 'completed').length,
      activeReminders: reminders.filter((r) => r.status !== 'completed').length,
    };
  }, [events, tasks, reminders, approvals, range]);

  const maxBarValue = useMemo(() => {
    const vals = analytics.buckets.flatMap((b) => [b.assigned, b.completed, b.events, b.conflicts]);
    return Math.max(2, ...vals);
  }, [analytics.buckets]);

  const activeBucket =
    selectedBucketIdx !== null && analytics.buckets[selectedBucketIdx]
      ? analytics.buckets[selectedBucketIdx]
      : null;

  const chartWidth = 320;
  const chartHeight = 164;
  const padLeft = 24;
  const padRight = 10;
  const padTop = 14;
  const padBottom = 26;
  const plotW = chartWidth - padLeft - padRight;
  const plotH = chartHeight - padTop - padBottom;

  const rangeSubtitle =
    range === 'day'
      ? 'Today live activity & schedule health'
      : range === 'week'
        ? 'Current week productivity & conflict trend'
        : 'Monthly overview of tasks, events & conflicts';

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
    >
      {/* Header */}
      <View style={styles.headerRow}>
        <View>
          <Text style={styles.title}>Analytics Dashboard</Text>
          <Text style={styles.subtitle}>{rangeSubtitle}</Text>
        </View>
      </View>

      {/* Timeframe Segmented Switcher */}
      <View style={styles.segmentWrap}>
        {(
          [
            { key: 'day', label: '1 Day' },
            { key: 'week', label: 'Weekly' },
            { key: 'month', label: 'Monthly' },
          ] as const
        ).map((tab) => {
          const active = range === tab.key;
          return (
            <TouchableOpacity
              key={tab.key}
              style={[styles.segTab, active && styles.segTabActive]}
              onPress={() => {
                setRange(tab.key);
                setSelectedBucketIdx(null);
              }}
            >
              <Text style={[styles.segText, active && styles.segTextActive]}>{tab.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Hero KPI Ring + Metrics Card */}
      <View style={styles.heroCard}>
        <View style={styles.heroTop}>
          <DonutGauge
            completionPct={analytics.completionPercent}
            conflictPct={analytics.conflictPercent}
          />

          <View style={styles.kpiGrid}>
            <View style={styles.kpiCell}>
              <Text
                style={[
                  styles.kpiVal,
                  { color: analytics.conflictPercent > 0 ? colors.warning : colors.success },
                ]}
              >
                {analytics.conflictPercent}%
              </Text>
              <Text style={styles.kpiLbl}>Conflict Rate</Text>
            </View>
            <View style={styles.kpiCell}>
              <Text style={styles.kpiVal}>{analytics.assignedCount}</Text>
              <Text style={styles.kpiLbl}>Assigned Tasks</Text>
            </View>
            <View style={styles.kpiCell}>
              <Text style={[styles.kpiVal, { color: colors.success }]}>
                {analytics.completedCount}
              </Text>
              <Text style={styles.kpiLbl}>Completed</Text>
            </View>
            <View style={styles.kpiCell}>
              <Text style={[styles.kpiVal, { color: colors.primary }]}>
                {analytics.eventsCount}
              </Text>
              <Text style={styles.kpiLbl}>Meetings</Text>
            </View>
          </View>
        </View>

        <View style={styles.legendStrip}>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: colors.primary }]} />
            <Text style={styles.legendText}>Outer: Task Done ({analytics.completionPercent}%)</Text>
          </View>
          <View style={styles.legendItem}>
            <View
              style={[
                styles.legendDot,
                {
                  backgroundColor:
                    analytics.conflictPercent > 0 ? colors.warning : colors.success,
                },
              ]}
            />
            <Text style={styles.legendText}>
              Inner: Conflicts ({analytics.conflictsCount}/{analytics.eventsCount})
            </Text>
          </View>
        </View>
      </View>

      {/* Main Sundar SVG Grouped Bar Chart */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View>
            <Text style={styles.cardTitle}>Tasks, Meetings &amp; Conflicts Graph</Text>
            <Text style={styles.cardSub}>Tap any bar group to inspect numbers</Text>
          </View>
        </View>

        <View style={styles.svgContainer}>
          <Svg width="100%" height={chartHeight} viewBox={`0 0 ${chartWidth} ${chartHeight}`}>
            {[0, 0.5, 1].map((step, i) => {
              const y = padTop + plotH * (1 - step);
              const val = Math.round(maxBarValue * step);
              return (
                <G key={i}>
                  <Line
                    x1={padLeft}
                    y1={y}
                    x2={chartWidth - padRight}
                    y2={y}
                    stroke={colors.border}
                    strokeDasharray={i === 0 ? undefined : '3,3'}
                    strokeWidth={1}
                  />
                  <SvgText
                    x={padLeft - 6}
                    y={y + 3}
                    fontSize={9}
                    fill={colors.onSurfaceMuted}
                    textAnchor="end"
                  >
                    {val}
                  </SvgText>
                </G>
              );
            })}

            {analytics.buckets.map((bucket, idx) => {
              const groupWidth = plotW / analytics.buckets.length;
              const centerX = padLeft + groupWidth * idx + groupWidth / 2;
              const barW = Math.min(10, Math.max(6, (groupWidth - 14) / 3));
              const gap = 2.5;
              const totalBarsW = barW * 3 + gap * 2;
              const startX = centerX - totalBarsW / 2;

              const hAssigned = Math.max(
                bucket.assigned > 0 ? 4 : 1.5,
                (bucket.assigned / maxBarValue) * plotH
              );
              const hDone = Math.max(
                bucket.completed > 0 ? 4 : 1.5,
                (bucket.completed / maxBarValue) * plotH
              );
              const hConflict = Math.max(
                bucket.conflicts > 0 ? 4 : 1.5,
                (bucket.conflicts / maxBarValue) * plotH
              );

              const isSelected = selectedBucketIdx === idx;

              return (
                <G key={bucket.key} onPress={() => setSelectedBucketIdx(isSelected ? null : idx)}>
                  {isSelected && (
                    <Rect
                      x={centerX - groupWidth * 0.44}
                      y={padTop - 4}
                      width={groupWidth * 0.88}
                      height={plotH + 8}
                      rx={6}
                      fill={colors.primaryContainer}
                    />
                  )}
                  <Rect
                    x={startX}
                    y={padTop + plotH - hAssigned}
                    width={barW}
                    height={hAssigned}
                    rx={3}
                    fill={colors.primary}
                  />
                  <Rect
                    x={startX + barW + gap}
                    y={padTop + plotH - hDone}
                    width={barW}
                    height={hDone}
                    rx={3}
                    fill={colors.success}
                  />
                  <Rect
                    x={startX + (barW + gap) * 2}
                    y={padTop + plotH - hConflict}
                    width={barW}
                    height={hConflict}
                    rx={3}
                    fill={colors.warning}
                  />
                  <SvgText
                    x={centerX}
                    y={chartHeight - 7}
                    fontSize={10}
                    fontWeight={isSelected ? '700' : '500'}
                    fill={isSelected ? colors.primary : colors.onSurfaceMuted}
                    textAnchor="middle"
                  >
                    {bucket.label}
                  </SvgText>
                </G>
              );
            })}
          </Svg>
        </View>

        <View style={styles.barLegendRow}>
          <View style={styles.legendItem}>
            <View style={[styles.legendSq, { backgroundColor: colors.primary }]} />
            <Text style={styles.legendText}>Assigned</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendSq, { backgroundColor: colors.success }]} />
            <Text style={styles.legendText}>Completed</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendSq, { backgroundColor: colors.warning }]} />
            <Text style={styles.legendText}>Conflicts</Text>
          </View>
        </View>

        {activeBucket && (
          <View style={styles.inspectBanner}>
            <Text style={styles.inspectTitle}>{activeBucket.label} Breakdown</Text>
            <Text style={styles.inspectMeta}>
              {activeBucket.assigned} assigned · {activeBucket.completed} completed ·{' '}
              {activeBucket.events} meeting(s) · {activeBucket.conflicts} conflict(s)
            </Text>
          </View>
        )}
      </View>

      {/* Task Distribution & Priority Breakdown */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.titleIconRow}>
            <ListChecks size={17} color={colors.primary} />
            <Text style={styles.cardTitle}>Task Completion &amp; Priority Mix</Text>
          </View>
          <TouchableOpacity onPress={onOpenTasks} style={styles.linkBtn}>
            <Text style={styles.linkText}>Tasks</Text>
            <ArrowUpRight size={14} color={colors.primary} />
          </TouchableOpacity>
        </View>

        {[
          {
            label: 'Completed',
            count: analytics.completedCount,
            total: Math.max(1, analytics.assignedCount),
            color: colors.success,
          },
          {
            label: 'In Progress',
            count: analytics.inProgressCount,
            total: Math.max(1, analytics.assignedCount),
            color: colors.primary,
          },
          {
            label: 'Pending',
            count: analytics.pendingCount,
            total: Math.max(1, analytics.assignedCount),
            color: colors.info,
          },
        ].map((row) => {
          const pct =
            analytics.assignedCount > 0 ? Math.round((row.count / row.total) * 100) : 0;
          return (
            <View key={row.label} style={styles.progressRow}>
              <View style={styles.progressMetaRow}>
                <Text style={styles.progressName}>{row.label}</Text>
                <Text style={styles.progressNum}>
                  {row.count} ({pct}%)
                </Text>
              </View>
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${pct}%`, backgroundColor: row.color }]} />
              </View>
            </View>
          );
        })}

        <View style={styles.prioritySplitRow}>
          <Text style={styles.priorityNote}>
            High priority: {analytics.highPriorityCount} · Medium: {analytics.medPriorityCount} · Low:{' '}
            {analytics.lowPriorityCount}
          </Text>
        </View>
      </View>

      {/* AI Coordinator & Workspace Insights */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.titleIconRow}>
            <Bot size={17} color={colors.primary} />
            <Text style={styles.cardTitle}>Sync AI Coordinator Insights</Text>
          </View>
        </View>

        <View style={styles.insightGrid}>
          <TouchableOpacity style={styles.insightTile} onPress={onOpenSchedule}>
            <ShieldCheck size={16} color={colors.primary} />
            <Text style={styles.insightVal}>{analytics.pendingApprovals}</Text>
            <Text style={styles.insightLbl}>Pending Approvals</Text>
          </TouchableOpacity>
          <View style={styles.insightTile}>
            <CheckCircle2 size={16} color={colors.success} />
            <Text style={styles.insightVal}>{analytics.approvalRate}%</Text>
            <Text style={styles.insightLbl}>HITL Acceptance</Text>
          </View>
          <View style={styles.insightTile}>
            <Bell size={16} color={colors.info} />
            <Text style={styles.insightVal}>{analytics.activeReminders}</Text>
            <Text style={styles.insightLbl}>Active Reminders</Text>
          </View>
          <View style={styles.insightTile}>
            <Calendar size={16} color={colors.onSurfaceSecondary} />
            <Text style={styles.insightVal}>{agentRuns.length}</Text>
            <Text style={styles.insightLbl}>Agent Runs</Text>
          </View>
        </View>

        <TouchableOpacity style={styles.workspaceStrip} onPress={onOpenSettings}>
          <Mail
            size={15}
            color={
              googleIntegration.gmail_error
                ? colors.warning
                : googleIntegration.connected
                  ? colors.success
                  : colors.onSurfaceMuted
            }
          />
          <Text style={styles.workspaceText} numberOfLines={1}>
            {googleIntegration.connected
              ? `Synced: ${googleIntegration.connected_email || 'Google Workspace'}`
              : 'Connect Google Calendar & Gmail in Profile → Setting'}
          </Text>
          <ArrowUpRight size={14} color={colors.onSurfaceMuted} />
        </TouchableOpacity>
      </View>

      {/* Conflict Radar Summary */}
      <View
        style={[
          styles.conflictCard,
          analytics.conflictsCount === 0 && styles.conflictCardClear,
        ]}
      >
        <View style={styles.cardHeader}>
          <View style={styles.titleIconRow}>
            <AlertTriangle
              size={17}
              color={analytics.conflictsCount > 0 ? colors.warning : colors.success}
            />
            <Text style={styles.cardTitle}>
              {analytics.conflictsCount > 0
                ? `${analytics.conflictsCount} Conflict(s) in ${
                    range === 'day' ? 'Today' : range === 'week' ? 'This Week' : 'This Month'
                  }`
                : 'Zero Schedule Conflicts'}
            </Text>
          </View>
          {analytics.conflictsCount > 0 && (
            <TouchableOpacity onPress={onOpenSchedule} style={styles.linkBtn}>
              <Text style={styles.linkText}>Resolve</Text>
              <ArrowUpRight size={14} color={colors.primary} />
            </TouchableOpacity>
          )}
        </View>

        {analytics.conflictingEvents.length > 0 ? (
          analytics.conflictingEvents.slice(0, 3).map((ev) => (
            <View key={ev.id} style={styles.conflictItem}>
              <Text style={styles.conflictItemTitle}>{ev.title}</Text>
              <Text style={styles.conflictItemSub}>
                {new Date(ev.start_time).toLocaleString()} ·{' '}
                {ev.conflict_reason || 'Overlapping event'}
              </Text>
            </View>
          ))
        ) : (
          <Text style={styles.clearSub}>
            Overall across all tasks: {analytics.overallCompleted}/{analytics.overallTasksTotal}{' '}
            completed. Schedule looks balanced for this timeframe.
          </Text>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: spacing.page, paddingTop: 12, paddingBottom: 36, gap: 14 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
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
  heroCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: 16,
    gap: 14,
    ...elevation.card,
  },
  heroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  gaugeWrap: {
    width: 96,
    height: 96,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gaugeCenter: {
    position: 'absolute',
    alignItems: 'center',
  },
  gaugeValue: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.onSurface,
    fontVariant: ['tabular-nums'],
  },
  gaugeSub: {
    fontSize: 10.5,
    fontWeight: '600',
    color: colors.onSurfaceMuted,
  },
  kpiGrid: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  kpiCell: {
    width: '46%',
    backgroundColor: colors.background,
    borderRadius: radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  kpiVal: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.onSurface,
    fontVariant: ['tabular-nums'],
  },
  kpiLbl: {
    fontSize: 11.5,
    color: colors.onSurfaceMuted,
    marginTop: 1,
  },
  legendStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendSq: {
    width: 10,
    height: 10,
    borderRadius: 3,
  },
  legendText: {
    fontSize: 12,
    color: colors.onSurfaceSecondary,
  },
  card: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: 16,
    gap: 12,
    ...elevation.card,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  titleIconRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.onSurface,
  },
  cardSub: {
    fontSize: 12,
    color: colors.onSurfaceMuted,
    marginTop: 2,
  },
  svgContainer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  barLegendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 18,
  },
  inspectBanner: {
    backgroundColor: colors.primaryContainer,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: radius.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 2,
  },
  inspectTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.onPrimaryContainer,
  },
  inspectMeta: {
    fontSize: 12,
    color: colors.onSurfaceSecondary,
    fontVariant: ['tabular-nums'],
  },
  linkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    minHeight: 32,
  },
  linkText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.primary,
  },
  progressRow: {
    gap: 5,
  },
  progressMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  progressName: {
    fontSize: 13,
    fontWeight: '500',
    color: colors.onSurfaceSecondary,
  },
  progressNum: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.onSurface,
    fontVariant: ['tabular-nums'],
  },
  progressTrack: {
    height: 7,
    borderRadius: 4,
    backgroundColor: colors.surfaceSubtle,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 4,
  },
  prioritySplitRow: {
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
  },
  priorityNote: {
    fontSize: 12,
    color: colors.onSurfaceMuted,
    fontVariant: ['tabular-nums'],
  },
  insightGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  insightTile: {
    width: '48%',
    backgroundColor: colors.background,
    borderRadius: radius.md,
    padding: 12,
    gap: 4,
  },
  insightVal: {
    fontSize: 19,
    fontWeight: '700',
    color: colors.onSurface,
    fontVariant: ['tabular-nums'],
    marginTop: 2,
  },
  insightLbl: {
    fontSize: 12,
    color: colors.onSurfaceMuted,
  },
  workspaceStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.background,
    borderRadius: radius.sm,
    paddingHorizontal: 12,
    minHeight: 42,
  },
  workspaceText: {
    flex: 1,
    fontSize: 12.5,
    color: colors.onSurfaceSecondary,
  },
  conflictCard: {
    backgroundColor: colors.warningContainer,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    borderRadius: radius.lg,
    padding: 16,
    gap: 10,
  },
  conflictCardClear: {
    backgroundColor: colors.successContainer,
    borderColor: colors.successBorder,
  },
  conflictItem: {
    backgroundColor: colors.surface,
    borderRadius: radius.sm,
    padding: 10,
    gap: 3,
  },
  conflictItemTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.onSurface,
  },
  conflictItemSub: {
    fontSize: 12,
    color: colors.onSurfaceSecondary,
    lineHeight: 17,
  },
  clearSub: {
    fontSize: 13,
    lineHeight: 19,
    color: colors.onSuccessContainer,
  },
});
