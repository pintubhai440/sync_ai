import React, { useMemo, useState } from 'react';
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
import { AlertTriangle, ChevronLeft, ChevronRight, Plus } from 'lucide-react-native';
import { createQuickEvent } from '../services/api';
import { colors, radius, spacing } from '../theme/tokens';
import type { ReminderRecord, ScheduleEventItem, TaskRecord } from '../types';

interface Props {
  events: ScheduleEventItem[];
  tasks: TaskRecord[];
  reminders: ReminderRecord[];
  refreshing: boolean;
  onRefresh: () => Promise<void>;
}

type AppFilter = 'all' | 'calendar' | 'tasks' | 'reminders';

interface TimelineEntry {
  id: string;
  app: 'calendar' | 'tasks' | 'reminders';
  timeLabel: string;
  sortMs: number;
  title: string;
  subtitle: string;
  location?: string;
  hasConflict?: boolean;
  conflictReason?: string;
}

const WEEK_INITIALS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

function startOfWeekMonday(base: Date): Date {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d;
}

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function ScheduleScreen({ events, tasks, reminders, refreshing, onRefresh }: Props) {
  const [weekOffset, setWeekOffset] = useState(0);
  const [selectedDate, setSelectedDate] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  });
  const [appFilter, setAppFilter] = useState<AppFilter>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [hoursAhead, setHoursAhead] = useState('2');
  const [location, setLocation] = useState('');
  const [saving, setSaving] = useState(false);

  const weekDays = useMemo(() => {
    const base = new Date();
    base.setDate(base.getDate() + weekOffset * 7);
    const mon = startOfWeekMonday(base);
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(mon);
      d.setDate(mon.getDate() + i);
      return d;
    });
  }, [weekOffset]);

  const monthHeading = useMemo(
    () => selectedDate.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }),
    [selectedDate]
  );

  const dayHeading = useMemo(
    () =>
      selectedDate.toLocaleDateString(undefined, {
        weekday: 'long',
        month: 'short',
        day: 'numeric',
      }),
    [selectedDate]
  );

  const dayDotsMap = useMemo(() => {
    return weekDays.map((day) => {
      const hasCal = events.some((ev) => sameDay(new Date(ev.start_time), day));
      const hasTask = tasks.some((t) => t.due_at && sameDay(new Date(t.due_at), day));
      const hasRem = reminders.some((r) => sameDay(new Date(r.remind_at), day));
      return { hasCal, hasTask, hasRem };
    });
  }, [weekDays, events, tasks, reminders]);

  const entriesForSelectedDay = useMemo(() => {
    const list: TimelineEntry[] = [];

    events.forEach((ev) => {
      const start = new Date(ev.start_time);
      if (sameDay(start, selectedDate)) {
        list.push({
          id: `ev-${ev.id}`,
          app: 'calendar',
          timeLabel: fmtTime(ev.start_time),
          sortMs: start.getTime(),
          title: ev.title,
          subtitle: `${ev.source_app.replace('_', ' ')} · ${fmtTime(ev.start_time)} – ${fmtTime(
            ev.end_time
          )}`,
          location: ev.location,
          hasConflict: ev.has_conflict,
          conflictReason: ev.conflict_reason,
        });
      }
    });

    tasks.forEach((t) => {
      if (t.due_at) {
        const due = new Date(t.due_at);
        if (sameDay(due, selectedDate)) {
          list.push({
            id: `task-${t.id}`,
            app: 'tasks',
            timeLabel: fmtTime(t.due_at),
            sortMs: due.getTime(),
            title: t.title,
            subtitle: `${t.source_app.replace('_', ' ')} · ${t.priority.toUpperCase()}`,
          });
        }
      }
    });

    reminders.forEach((r) => {
      const rem = new Date(r.remind_at);
      if (sameDay(rem, selectedDate)) {
        list.push({
          id: `rem-${r.id}`,
          app: 'reminders',
          timeLabel: fmtTime(r.remind_at),
          sortMs: rem.getTime(),
          title: r.title,
          subtitle: `Reminders · ${r.channel.replace('_', ' ')}`,
        });
      }
    });

    list.sort((a, b) => a.sortMs - b.sortMs);
    if (appFilter === 'all') return list;
    return list.filter((item) => item.app === appFilter);
  }, [events, tasks, reminders, selectedDate, appFilter]);

  const handleAdd = async () => {
    if (!title.trim() || saving) return;
    setSaving(true);
    try {
      const offsetHrs = Math.max(0, Number(hoursAhead) || 1);
      const start = new Date(selectedDate.getTime() + offsetHrs * 3600 * 1000);
      if (sameDay(selectedDate, new Date())) {
        start.setTime(Date.now() + offsetHrs * 3600 * 1000);
      }
      const end = new Date(start.getTime() + 60 * 60 * 1000);
      await createQuickEvent(title.trim(), start.toISOString(), end.toISOString(), location.trim());
      setTitle('');
      setLocation('');
      setModalOpen(false);
      await onRefresh();
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        {/* Month Header & Week Switcher */}
        <View style={styles.monthRow}>
          <Text style={styles.monthTitle}>{monthHeading}</Text>
          <View style={styles.weekArrows}>
            <TouchableOpacity
              style={styles.arrowBtn}
              onPress={() => {
                setWeekOffset((w) => w - 1);
                setSelectedDate((d) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - 7));
              }}
            >
              <ChevronLeft size={17} color={colors.onSurfaceMuted} />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.arrowBtn}
              onPress={() => {
                setWeekOffset((w) => w + 1);
                setSelectedDate((d) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7));
              }}
            >
              <ChevronRight size={17} color={colors.onSurfaceMuted} />
            </TouchableOpacity>
            <TouchableOpacity style={styles.addBtn} onPress={() => setModalOpen(true)}>
              <Plus size={15} color={colors.onPrimary} />
              <Text style={styles.addBtnText}>Add</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* 7-Day Week Strip with Color-Coded App Dots */}
        <View style={styles.weekStrip}>
          {weekDays.map((day, idx) => {
            const selected = sameDay(day, selectedDate);
            const dots = dayDotsMap[idx];
            return (
              <TouchableOpacity
                key={day.toISOString()}
                style={[styles.dayCell, selected && styles.dayCellSelected]}
                onPress={() => setSelectedDate(day)}
              >
                <Text style={[styles.dayLetter, selected && styles.dayTextSelected]}>
                  {WEEK_INITIALS[idx]}
                </Text>
                <Text style={[styles.dayNum, selected && styles.dayTextSelected]}>
                  {day.getDate()}
                </Text>
                <View style={styles.dotsRow}>
                  {dots.hasCal && (
                    <View
                      style={[
                        styles.appDot,
                        { backgroundColor: selected ? colors.onPrimary : colors.primary },
                      ]}
                    />
                  )}
                  {dots.hasTask && (
                    <View
                      style={[
                        styles.appDot,
                        { backgroundColor: selected ? colors.onPrimary : colors.info },
                      ]}
                    />
                  )}
                  {dots.hasRem && (
                    <View
                      style={[
                        styles.appDot,
                        { backgroundColor: selected ? colors.onPrimary : colors.success },
                      ]}
                    />
                  )}
                </View>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Connected App Filter Chips */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterRow}
        >
          <TouchableOpacity
            style={[
              styles.filterChip,
              styles.filterAll,
              appFilter === 'all' && styles.filterActiveRing,
            ]}
            onPress={() => setAppFilter('all')}
          >
            <Text style={styles.filterAllText}>All</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.filterChip,
              { backgroundColor: colors.primaryContainer, borderColor: colors.primaryBorder },
              appFilter === 'calendar' && styles.filterActiveRing,
            ]}
            onPress={() => setAppFilter('calendar')}
          >
            <View style={[styles.legendDot, { backgroundColor: colors.primary }]} />
            <Text style={[styles.filterText, { color: colors.onPrimaryContainer }]}>
              Google Calendar
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.filterChip,
              { backgroundColor: colors.infoContainer, borderColor: colors.infoBorder },
              appFilter === 'tasks' && styles.filterActiveRing,
            ]}
            onPress={() => setAppFilter('tasks')}
          >
            <View style={[styles.legendDot, { backgroundColor: colors.info }]} />
            <Text style={[styles.filterText, { color: colors.onInfoContainer }]}>
              Gmail &amp; Tasks
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.filterChip,
              { backgroundColor: colors.successContainer, borderColor: colors.successBorder },
              appFilter === 'reminders' && styles.filterActiveRing,
            ]}
            onPress={() => setAppFilter('reminders')}
          >
            <View style={[styles.legendDot, { backgroundColor: colors.success }]} />
            <Text style={[styles.filterText, { color: colors.onSuccessContainer }]}>
              Reminders
            </Text>
          </TouchableOpacity>
        </ScrollView>

        {/* Agenda Header */}
        <View style={styles.agendaHead}>
          <Text style={styles.agendaTitle}>{dayHeading}</Text>
          <Text style={styles.agendaCount}>
            {entriesForSelectedDay.length} item(s)
          </Text>
        </View>

        {/* Color-Coded Timeline */}
        {entriesForSelectedDay.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>Nothing scheduled on {dayHeading}</Text>
            <Text style={styles.emptyText}>
              Select another date above, ask Sync AI from Home, or tap + Add.
            </Text>
          </View>
        ) : (
          <View style={styles.timelineList}>
            {entriesForSelectedDay.map((entry) => {
              const cardTheme =
                entry.hasConflict
                  ? {
                      bg: colors.warningContainer,
                      border: colors.warningBorder,
                      fg: colors.onWarningContainer,
                      dot: colors.warning,
                    }
                  : entry.app === 'calendar'
                  ? {
                      bg: colors.primaryContainer,
                      border: colors.primaryBorder,
                      fg: colors.onPrimaryContainer,
                      dot: colors.primary,
                    }
                  : entry.app === 'tasks'
                  ? {
                      bg: colors.infoContainer,
                      border: colors.infoBorder,
                      fg: colors.onInfoContainer,
                      dot: colors.info,
                    }
                  : {
                      bg: colors.successContainer,
                      border: colors.successBorder,
                      fg: colors.onSuccessContainer,
                      dot: colors.success,
                    };

              return (
                <View key={entry.id} style={styles.timelineRow}>
                  <Text style={styles.leftTime}>{entry.timeLabel}</Text>
                  <View
                    style={[
                      styles.timelineCard,
                      { backgroundColor: cardTheme.bg, borderColor: cardTheme.border },
                    ]}
                  >
                    <View style={styles.cardTop}>
                      <Text style={[styles.cardTitle, { color: cardTheme.fg }]}>
                        {entry.title}
                      </Text>
                      <View style={[styles.legendDot, { backgroundColor: cardTheme.dot }]} />
                    </View>
                    <Text style={[styles.cardMeta, { color: cardTheme.fg }]}>
                      {entry.subtitle}
                    </Text>
                    {!!entry.location && (
                      <Text style={[styles.cardLoc, { color: cardTheme.fg }]}>
                        {entry.location}
                      </Text>
                    )}
                    {entry.hasConflict && (
                      <View style={styles.conflictRow}>
                        <AlertTriangle size={13} color={colors.error} />
                        <Text style={styles.conflictText}>{entry.conflictReason}</Text>
                      </View>
                    )}
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>

      <Modal visible={modalOpen} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <Text style={styles.modalTitle}>Add Calendar Event</Text>
            <TextInput
              style={styles.input}
              placeholder="Event title (e.g. Faculty Review)"
              placeholderTextColor={colors.onSurfaceMuted}
              value={title}
              onChangeText={setTitle}
            />
            <TextInput
              style={styles.input}
              placeholder="Hours from now (e.g. 2)"
              placeholderTextColor={colors.onSurfaceMuted}
              keyboardType="numeric"
              value={hoursAhead}
              onChangeText={setHoursAhead}
            />
            <TextInput
              style={styles.input}
              placeholder="Location (optional)"
              placeholderTextColor={colors.onSurfaceMuted}
              value={location}
              onChangeText={setLocation}
            />
            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setModalOpen(false)}>
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.saveBtn} onPress={handleAdd} disabled={saving}>
                <Text style={styles.saveText}>{saving ? 'Saving...' : 'Save Event'}</Text>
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
  content: { paddingHorizontal: spacing.page, paddingTop: 4, paddingBottom: 32, gap: 18 },
  monthRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  monthTitle: {
    fontSize: 22,
    lineHeight: 28,
    letterSpacing: -0.3,
    fontWeight: '500',
    color: colors.onSurface,
  },
  weekArrows: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  arrowBtn: {
    width: 32,
    height: 32,
    borderRadius: radius.xs,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.primary,
    borderRadius: radius.xs,
    height: 32,
    paddingHorizontal: 10,
    marginLeft: 4,
  },
  addBtnText: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.onPrimary,
  },
  weekStrip: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: 6,
    gap: 2,
  },
  dayCell: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: radius.sm,
    gap: 4,
  },
  dayCellSelected: {
    backgroundColor: colors.primary,
  },
  dayLetter: {
    fontSize: 11,
    fontWeight: '500',
    color: colors.onSurfaceMuted,
  },
  dayNum: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.onSurface,
    fontVariant: ['tabular-nums'],
  },
  dayTextSelected: {
    color: colors.onPrimary,
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    height: 6,
  },
  appDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
  },
  filterRow: {
    gap: 8,
  },
  filterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: radius.xs,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  filterAll: {
    backgroundColor: colors.onSurface,
    borderColor: colors.onSurface,
  },
  filterAllText: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.surface,
  },
  filterActiveRing: {
    borderWidth: 1.5,
    borderColor: colors.primary,
  },
  legendDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  filterText: {
    fontSize: 12,
    fontWeight: '500',
  },
  agendaHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  agendaTitle: {
    fontSize: 15,
    fontWeight: '500',
    color: colors.onSurface,
  },
  agendaCount: {
    fontSize: 12,
    color: colors.onSurfaceMuted,
    fontVariant: ['tabular-nums'],
  },
  emptyCard: {
    backgroundColor: colors.surfaceSubtle,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 24,
    alignItems: 'center',
  },
  emptyTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.onSurface,
  },
  emptyText: {
    fontSize: 13,
    color: colors.onSurfaceMuted,
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 19,
  },
  timelineList: {
    gap: 10,
  },
  timelineRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  leftTime: {
    width: 66,
    paddingTop: 12,
    fontSize: 12,
    fontWeight: '500',
    color: colors.onSurfaceMuted,
    fontVariant: ['tabular-nums'],
  },
  timelineCard: {
    flex: 1,
    borderRadius: radius.sm,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 4,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardTitle: {
    flex: 1,
    fontSize: 14,
    fontWeight: '500',
  },
  cardMeta: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  cardLoc: {
    fontSize: 12,
    opacity: 0.85,
  },
  conflictRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 4,
  },
  conflictText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '500',
    color: colors.error,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(17, 24, 39, 0.3)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    borderTopLeftRadius: radius.md,
    borderTopRightRadius: radius.md,
    padding: 24,
    gap: 12,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '600',
    color: colors.onSurface,
    marginBottom: 4,
  },
  input: {
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 14,
    height: 46,
    fontSize: 14,
    color: colors.onSurface,
  },
  modalActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 8,
  },
  cancelBtn: {
    flex: 1,
    height: 44,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: {
    fontSize: 14,
    fontWeight: '500',
    color: colors.onSurfaceMuted,
  },
  saveBtn: {
    flex: 1,
    height: 44,
    borderRadius: radius.sm,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveText: {
    fontSize: 14,
    fontWeight: '500',
    color: colors.onPrimary,
  },
});
