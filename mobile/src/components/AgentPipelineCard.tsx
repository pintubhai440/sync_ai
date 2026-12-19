import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { CheckCircle2, Clock, MinusCircle } from 'lucide-react-native';
import type { AgentTraceStep } from '../types';

interface Props {
  trace: AgentTraceStep[];
}

export function AgentPipelineCard({ trace }: Props) {
  if (!trace || trace.length === 0) return null;

  return (
    <View style={styles.card}>
      <Text style={styles.header}>Multi-Agent Execution Trace</Text>
      {trace.map((step, index) => {
        const isSkipped = step.status === 'skipped';
        return (
          <View
            key={`${step.agent}-${index}`}
            style={[styles.row, index === trace.length - 1 && styles.lastRow]}
          >
            <View style={styles.iconWrap}>
              {isSkipped ? (
                <MinusCircle size={18} color="#94A3B8" />
              ) : (
                <CheckCircle2 size={18} color="#16A34A" />
              )}
            </View>
            <View style={styles.body}>
              <View style={styles.topLine}>
                <Text style={styles.agentName}>{step.agent}</Text>
                <View style={styles.durationWrap}>
                  <Clock size={12} color="#64748B" />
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
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 16,
    marginTop: 12,
  },
  header: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 12,
    letterSpacing: 0.2,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingBottom: 12,
    marginBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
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
    marginBottom: 3,
  },
  agentName: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0F172A',
  },
  durationWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  durationText: {
    fontSize: 12,
    color: '#64748B',
    fontVariant: ['tabular-nums'],
  },
  summary: {
    fontSize: 13,
    lineHeight: 18,
    color: '#475569',
  },
});
