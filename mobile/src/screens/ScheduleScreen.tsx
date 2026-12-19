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
import { AlertTriangle, Calendar, MapPin, Plus } from 'lucide-react-native';
import { createQuickEvent } from '../services/api';
import type { ScheduleEventItem } from '../types';

interface Props {
  events: ScheduleEventItem[];
  refreshing: boolean;
  onRefresh: () => Promise<void>;
}

function formatWindow(startIso: string, endIso: string): string {
  const s = new Date(startIso);
  const e = new Date(endIso);
  const datePart = s.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const startTime = s.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const endTime = e.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return `${datePart} · ${startTime} – ${endTime}`;
}

export function ScheduleScreen({ events, refreshing, onRefresh }: Props) {
  const [modalOpen, setModalOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [hoursAhead, setHoursAhead] = useState('2');
  const [location, setLocation] = useState('');
  const [saving, setSaving] = useState(false);

  const conflictCount = events.filter((e) => e.has_conflict).length;

  const handleAdd = async () => {
    if (!title.trim() || saving) return;
    setSaving(true);
    try {
      const offsetHrs = Math.max(0, Number(hoursAhead) || 1);
      const start = new Date(Date.now() + offsetHrs * 3600 * 1000);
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
        <View style={styles.headerRow}>
          <View>
            <Text style={styles.title}>Schedule & Conflicts</Text>
            <Text style={styles.subtitle}>
              {events.length} events · {conflictCount} conflict alert(s)
            </Text>
          </View>
          <TouchableOpacity style={styles.addBtn} onPress={() => setModalOpen(true)}>
            <Plus size={18} color="#FFFFFF" />
            <Text style={styles.addBtnText}>Add Event</Text>
          </TouchableOpacity>
        </View>

        {events.length === 0 ? (
          <View style={styles.emptyCard}>
            <Calendar size={28} color="#94A3B8" />
            <Text style={styles.emptyTitle}>No events scheduled yet</Text>
            <Text style={styles.emptyText}>
              Ask the Coordinator Agent to plan your day, connect Google Calendar in the Connect tab, or add a test event.
            </Text>
          </View>
        ) : (
          events.map((ev) => (
            <View
              key={ev.id}
              style={[styles.eventCard, ev.has_conflict && styles.eventCardConflict]}
            >
              <Text style={styles.eventMeta}>
                {formatWindow(ev.start_time, ev.end_time)} · {ev.source_app.replace('_', ' ')}
              </Text>
              <Text style={styles.eventTitle}>{ev.title}</Text>
              {!!ev.location && (
                <View style={styles.locRow}>
                  <MapPin size={13} color="#64748B" />
                  <Text style={styles.locText}>{ev.location}</Text>
                </View>
              )}
              {ev.has_conflict && (
                <View style={styles.conflictBanner}>
                  <AlertTriangle size={14} color="#DC2626" />
                  <Text style={styles.conflictBannerText}>{ev.conflict_reason}</Text>
                </View>
              )}
            </View>
          ))
        )}
      </ScrollView>

      <Modal visible={modalOpen} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <Text style={styles.modalTitle}>Add Calendar Event</Text>
            <TextInput
              style={styles.input}
              placeholder="Event title (e.g. Faculty Review)"
              value={title}
              onChangeText={setTitle}
            />
            <TextInput
              style={styles.input}
              placeholder="Hours from now (e.g. 2)"
              keyboardType="numeric"
              value={hoursAhead}
              onChangeText={setHoursAhead}
            />
            <TextInput
              style={styles.input}
              placeholder="Location (optional)"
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
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  content: { padding: 16, paddingBottom: 32 },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  title: { fontSize: 22, fontWeight: '700', color: '#0F172A' },
  subtitle: { fontSize: 13, color: '#64748B', marginTop: 2, fontVariant: ['tabular-nums'] },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#1D4ED8',
    paddingHorizontal: 14,
    height: 40,
    borderRadius: 10,
  },
  addBtnText: { fontSize: 13, fontWeight: '600', color: '#FFFFFF' },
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
  eventCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    marginBottom: 10,
  },
  eventCardConflict: {
    borderColor: '#FCA5A5',
    backgroundColor: '#FEF2F2',
  },
  eventMeta: { fontSize: 12, color: '#64748B', marginBottom: 4, fontVariant: ['tabular-nums'] },
  eventTitle: { fontSize: 16, fontWeight: '600', color: '#0F172A' },
  locRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 6 },
  locText: { fontSize: 13, color: '#475569' },
  conflictBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#FECACA',
  },
  conflictBannerText: { fontSize: 12, fontWeight: '600', color: '#B91C1C', flex: 1 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    gap: 12,
  },
  modalTitle: { fontSize: 18, fontWeight: '700', color: '#0F172A', marginBottom: 4 },
  input: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 46,
    fontSize: 15,
    color: '#0F172A',
  },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 8 },
  cancelBtn: {
    flex: 1,
    height: 46,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: { fontSize: 14, fontWeight: '600', color: '#475569' },
  saveBtn: {
    flex: 1,
    height: 46,
    borderRadius: 10,
    backgroundColor: '#1D4ED8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveText: { fontSize: 14, fontWeight: '600', color: '#FFFFFF' },
});
