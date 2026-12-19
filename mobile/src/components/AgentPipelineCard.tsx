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

  const totalMs = trace.reduce((acc, s) => acc + (s.duration_ms || 0), 0);

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <Text style={styles.header}>Agent Execution Pipeline</Text>
        <Text style={styles.totalTime}>{totalMs} ms total</Text>
      </View>

      {trace.map((step, index) => {
        const isSkipped = step.status === 'skipped';
        const isLast = index === trace.length - 1;
        return (
          <View key={`${step.agent}-${index}`} style={styles.row}>
            <View style={styles.railCol}>
              <View style={styles.iconWrap}>
                {isSkipped ? (
                  <MinusCircle size={15} color={colors.onSurfaceMuted} />
                ) : (
                  <CheckCircle2 size={15} color={colors.success} />
                )}
              </View>
              {!isLast && <View style={styles.railLine} />}
            </View>
            <View style={[styles.body, !isLast && styles.bodySpaced]}>
              <View style={styles.topLine}>
                <Text style={styles.agentName} numberOfLines={1}>
                  {step.agent}
                </Text>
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
    marginTop: 8,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  header: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.onSurface,
  },
  totalTime: {
    fontSize: 11,
    fontWeight: '500',
    color: colors.onSurfaceMuted,
    fontVariant: ['tabular-nums'],
  },
  row: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  railCol: {
    width: 20,
    alignItems: 'center',
    marginRight: 10,
  },
  iconWrap: {
    paddingTop: 2,
  },
  railLine: {
    flex: 1,
    width: 1.5,
    backgroundColor: colors.border,
    marginTop: 4,
    marginBottom: 2,
  },
  body: {
    flex: 1,
  },
  bodySpaced: {
    paddingBottom: 12,
  },
  topLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 2,
  },
  agentName: {
    flex: 1,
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
    color: colors.onSurfaceSecondary,
  },
});
