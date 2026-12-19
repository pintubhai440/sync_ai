import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { CheckCircle2, Clock, MinusCircle } from 'lucide-react-native';
import { colors, radius } from '../theme/tokens';
import type { AgentTraceStep } from '../types';

interface Props {
  trace: AgentTraceStep[];
}

export function AgentPipelineCard({ trace }: Props) {
  if (!trace || trace.length === 0) return null;

  return (
    <View style={styles.card}>
      <Text style={styles.header}>LANGGRAPH EXECUTION TRACE</Text>
      {trace.map((step, index) => {
        const isSkipped = step.status === 'skipped';
        return (
          <View
            key={`${step.agent}-${index}`}
            style={[styles.row, index === trace.length - 1 && styles.lastRow]}
          >
            <View style={styles.iconWrap}>
              {isSkipped ? (
                <MinusCircle size={16} color={colors.onSurfaceMuted} />
              ) : (
                <CheckCircle2 size={16} color={colors.success} />
              )}
            </View>
            <View style={styles.body}>
              <View style={styles.topLine}>
                <Text style={styles.agentName}>{step.agent}</Text>
                <View style={styles.durationWrap}>
                  <Clock size={11} color={colors.onSurfaceMuted} />
                  <Text style={styles.durationText}>{step.duration_ms} ms</Text>
                </View>
              </View>
              <Text style={styles.summary}>{step.summary}</Text>
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surfaceSubtle,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    marginTop: 12,
  },
  header: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.onSurfaceMuted,
    marginBottom: 10,
    letterSpacing: 0.4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingBottom: 10,
    marginBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  lastRow: {
    paddingBottom: 0,
    marginBottom: 0,
    borderBottomWidth: 0,
  },
  iconWrap: {
    marginTop: 2,
    marginRight: 10,
  },
  body: {
    flex: 1,
  },
  topLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 2,
  },
  agentName: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.onSurface,
  },
  durationWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  durationText: {
    fontSize: 11,
    color: colors.onSurfaceMuted,
    fontVariant: ['tabular-nums'],
  },
  summary: {
    fontSize: 12,
    lineHeight: 17,
    color: colors.onSurfaceMuted,
  },
});
