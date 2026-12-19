import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { AlertTriangle, Calendar, Clock, MapPin, Sparkles, X } from 'lucide-react-native';
import { commitAssistantProposal } from '../services/api';
import { colors, radius } from '../theme/tokens';
import type {
  AssistantAnalyzeResponse,
  AssistantCommitAction,
  ModifiedEventInput,
} from '../types';

interface Props {
  visible: boolean;
  loading: boolean;
  capturedText: string;
  proposal: AssistantAnalyzeResponse | null;
  errorMsg: string | null;
  onClose: () => void;
  onCommitted: (message: string) => void;
}

function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function FloatingApprovalCard({
  visible,
  loading,
  capturedText,
  proposal,
  errorMsg,
  onClose,
  onCommitted,
}: Props) {
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editVenue, setEditVenue] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [localErr, setLocalErr] = useState<string | null>(null);

  useEffect(() => {
    if (proposal) {
      setEditTitle(proposal.extracted_event.title);
      setEditVenue(proposal.extracted_event.venue || '');
      setEditing(false);
      setLocalErr(null);
    }
  }, [proposal]);

  const handleAction = async (action: AssistantCommitAction) => {
    if (!proposal || submitting) return;
    setSubmitting(true);
    setLocalErr(null);
    try {
      const modified: ModifiedEventInput | undefined =
        editing && action !== 'dismiss'
          ? { title: editTitle.trim() || proposal.extracted_event.title, venue: editVenue.trim() }
          : undefined;

      const res = await commitAssistantProposal(proposal.approval_id, action, modified);
      onCommitted(res.message || 'Done');
    } catch (err) {
      setLocalErr(err instanceof Error ? err.message : 'Failed to commit decision.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.brandRow}>
              <View style={styles.badge}>
                <Sparkles size={14} color={colors.primary} />
              </View>
              <Text style={styles.headerTitle}>Sync AI · Floating Assistant</Text>
            </View>
            <TouchableOpacity style={styles.closeBtn} onPress={onClose} accessibilityLabel="Close">
              <X size={17} color={colors.onSurfaceMuted} />
            </TouchableOpacity>
          </View>

          {!!capturedText && (
            <Text style={styles.snippet} numberOfLines={2}>
              “{capturedText}”
            </Text>
          )}

          {loading ? (
            <View style={styles.loadingBox}>
              <ActivityIndicator size="small" color={colors.primary} />
              <Text style={styles.loadingText}>
                Extracting schedule details &amp; checking conflicts...
              </Text>
            </View>
          ) : errorMsg || localErr ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{errorMsg || localErr}</Text>
              <TouchableOpacity style={styles.secondaryBtn} onPress={onClose}>
                <Text style={styles.secondaryBtnText}>Dismiss</Text>
              </TouchableOpacity>
            </View>
          ) : proposal ? (
            <View style={styles.body}>
              {editing ? (
                <View style={styles.editBlock}>
                  <Text style={styles.editLabel}>Event Title</Text>
                  <TextInput
                    style={styles.input}
                    value={editTitle}
                    onChangeText={setEditTitle}
                    placeholder="Title"
                    placeholderTextColor={colors.onSurfaceMuted}
                  />
                  <Text style={styles.editLabel}>Venue</Text>
                  <TextInput
                    style={styles.input}
                    value={editVenue}
                    onChangeText={setEditVenue}
                    placeholder="Venue (optional)"
                    placeholderTextColor={colors.onSurfaceMuted}
                  />
                </View>
              ) : (
                <View style={styles.eventSummary}>
                  <Text style={styles.eventTitle}>{proposal.extracted_event.title}</Text>
                  <View style={styles.metaRow}>
                    <Calendar size={13} color={colors.onSurfaceMuted} />
                    <Text style={styles.metaText}>{proposal.extracted_event.date}</Text>
                    <Clock size={13} color={colors.onSurfaceMuted} style={styles.metaIconGap} />
                    <Text style={styles.metaText}>
                      {fmtTime(proposal.extracted_event.start_time)} –{' '}
                      {fmtTime(proposal.extracted_event.end_time)}
                    </Text>
                  </View>
                  {!!proposal.extracted_event.venue && (
                    <View style={styles.metaRow}>
                      <MapPin size={13} color={colors.onSurfaceMuted} />
                      <Text style={styles.metaText}>{proposal.extracted_event.venue}</Text>
                    </View>
                  )}
                </View>
              )}

              {proposal.has_conflict && proposal.conflict ? (
                <>
                  <View style={styles.conflictBox}>
                    <View style={styles.conflictHead}>
                      <AlertTriangle size={15} color={colors.warning} />
                      <Text style={styles.conflictTitle}>Schedule Conflict Detected</Text>
                    </View>
                    <Text style={styles.conflictBody}>{proposal.conflict.reason}</Text>
                    {proposal.suggested_slot && (
                      <Text style={styles.suggestedSlot}>
                        Suggested free slot: {proposal.suggested_slot.label}
                      </Text>
                    )}
                  </View>

                  <View style={styles.btnStack}>
                    <TouchableOpacity
                      style={styles.primaryBtn}
                      onPress={() => handleAction('postpone_existing')}
                      disabled={submitting}
                    >
                      {submitting ? (
                        <ActivityIndicator size="small" color={colors.onPrimary} />
                      ) : (
                        <Text style={styles.primaryBtnText}>Postpone Existing</Text>
                      )}
                    </TouchableOpacity>

                    <View style={styles.btnRow}>
                      <TouchableOpacity
                        style={[styles.secondaryBtn, styles.flexBtn]}
                        onPress={() => handleAction('reschedule_new')}
                        disabled={submitting}
                      >
                        <Text style={styles.secondaryBtnText}>Reschedule New</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.secondaryBtn, styles.flexBtn]}
                        onPress={() => handleAction('keep_both')}
                        disabled={submitting}
                      >
                        <Text style={styles.secondaryBtnText}>Keep Both</Text>
                      </TouchableOpacity>
                    </View>

                    <TouchableOpacity
                      style={styles.ghostBtn}
                      onPress={() => handleAction('dismiss')}
                      disabled={submitting}
                    >
                      <Text style={styles.ghostBtnText}>Dismiss</Text>
                    </TouchableOpacity>
                  </View>
                </>
              ) : (
                <>
                  <View style={styles.promptBox}>
                    <Text style={styles.promptText}>{proposal.prompt_message}</Text>
                  </View>

                  <View style={styles.btnStack}>
                    <TouchableOpacity
                      style={styles.primaryBtn}
                      onPress={() => handleAction('add')}
                      disabled={submitting}
                    >
                      {submitting ? (
                        <ActivityIndicator size="small" color={colors.onPrimary} />
                      ) : (
                        <Text style={styles.primaryBtnText}>Add to Schedule</Text>
                      )}
                    </TouchableOpacity>

                    <View style={styles.btnRow}>
                      <TouchableOpacity
                        style={[styles.secondaryBtn, styles.flexBtn]}
                        onPress={() => setEditing((v) => !v)}
                        disabled={submitting}
                      >
                        <Text style={styles.secondaryBtnText}>
                          {editing ? 'Done Editing' : 'Edit'}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.secondaryBtn, styles.flexBtn]}
                        onPress={() => handleAction('dismiss')}
                        disabled={submitting}
                      >
                        <Text style={styles.secondaryBtnText}>Dismiss</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                </>
              )}
            </View>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(17, 24, 39, 0.35)',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  card: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: 18,
    gap: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  badge: {
    width: 26,
    height: 26,
    borderRadius: radius.xs,
    backgroundColor: colors.primaryContainer,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.onSurface,
  },
  closeBtn: {
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  snippet: {
    fontSize: 12,
    fontStyle: 'italic',
    color: colors.onSurfaceMuted,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.xs,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  loadingBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 16,
  },
  loadingText: {
    fontSize: 13,
    color: colors.primary,
    fontWeight: '500',
  },
  errorBox: {
    gap: 10,
  },
  errorText: {
    fontSize: 13,
    color: colors.error,
  },
  body: {
    gap: 12,
  },
  eventSummary: {
    gap: 6,
  },
  eventTitle: {
    fontSize: 17,
    fontWeight: '600',
    color: colors.onSurface,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  metaIconGap: {
    marginLeft: 8,
  },
  metaText: {
    fontSize: 13,
    color: colors.onSurfaceMuted,
    fontVariant: ['tabular-nums'],
  },
  editBlock: {
    gap: 8,
  },
  editLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.onSurfaceMuted,
  },
  input: {
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 12,
    height: 40,
    fontSize: 13,
    color: colors.onSurface,
  },
  promptBox: {
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    padding: 12,
  },
  promptText: {
    fontSize: 13,
    color: colors.onSurface,
  },
  conflictBox: {
    backgroundColor: colors.warningContainer,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    borderRadius: radius.sm,
    padding: 12,
    gap: 4,
  },
  conflictHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  conflictTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.onWarningContainer,
  },
  conflictBody: {
    fontSize: 13,
    color: colors.onWarningContainer,
  },
  suggestedSlot: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.primary,
    marginTop: 2,
  },
  btnStack: {
    gap: 8,
  },
  btnRow: {
    flexDirection: 'row',
    gap: 8,
  },
  flexBtn: {
    flex: 1,
  },
  primaryBtn: {
    height: 42,
    borderRadius: radius.sm,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.onPrimary,
  },
  secondaryBtn: {
    height: 38,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: '500',
    color: colors.onSurface,
  },
  ghostBtn: {
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghostBtnText: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.onSurfaceMuted,
  },
});
