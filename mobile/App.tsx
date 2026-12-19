import React, { useCallback, useEffect, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Calendar, CheckSquare, Link2, MessageSquare } from 'lucide-react-native';
import { ApprovalsTasksScreen } from './src/screens/ApprovalsTasksScreen';
import { CommandScreen } from './src/screens/CommandScreen';
import { IntegrationsScreen } from './src/screens/IntegrationsScreen';
import { ScheduleScreen } from './src/screens/ScheduleScreen';
import { fetchDashboard, registerPushToken } from './src/services/api';
import { initializeNotifications } from './src/services/notifications';
import type { DashboardResponse } from './src/types';

type TabKey = 'command' | 'schedule' | 'approvals' | 'connect';

const EMPTY_DASHBOARD: DashboardResponse = {
  google_integration: {
    oauth_configured_on_server: false,
    connected: false,
    connected_email: null,
  },
  events: [],
  tasks: [],
  reminders: [],
  approvals: [],
  agent_runs: [],
};

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('command');
  const [dashboard, setDashboard] = useState<DashboardResponse>(EMPTY_DASHBOARD);
  const [refreshing, setRefreshing] = useState(false);

  const loadDashboard = useCallback(async () => {
    setRefreshing(true);
    try {
      const data = await fetchDashboard();
      setDashboard(data);
    } catch {
      // Backend URL may need to be set on the Connect tab on first launch
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    initializeNotifications().then((token) => {
      registerPushToken(token).catch(() => {});
    });
    loadDashboard();
  }, [loadDashboard]);

  const pendingApprovalsCount = dashboard.approvals.filter((a) => a.status === 'pending').length;

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <StatusBar style="dark" />
        <View style={styles.body}>
          {activeTab === 'command' && <CommandScreen onRefreshDashboard={loadDashboard} />}
          {activeTab === 'schedule' && (
            <ScheduleScreen
              events={dashboard.events}
              refreshing={refreshing}
              onRefresh={loadDashboard}
            />
          )}
          {activeTab === 'approvals' && (
            <ApprovalsTasksScreen
              approvals={dashboard.approvals}
              tasks={dashboard.tasks}
              reminders={dashboard.reminders}
              refreshing={refreshing}
              onRefresh={loadDashboard}
            />
          )}
          {activeTab === 'connect' && (
            <IntegrationsScreen
              googleIntegration={dashboard.google_integration}
              agentRuns={dashboard.agent_runs}
              refreshing={refreshing}
              onRefresh={loadDashboard}
            />
          )}
        </View>

        <View style={styles.tabBar}>
          <TouchableOpacity
            style={styles.tabItem}
            onPress={() => setActiveTab('command')}
          >
            <MessageSquare
              size={22}
              color={activeTab === 'command' ? '#1D4ED8' : '#64748B'}
            />
            <Text style={[styles.tabLabel, activeTab === 'command' && styles.tabLabelActive]}>
              Ask AI
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.tabItem}
            onPress={() => setActiveTab('schedule')}
          >
            <Calendar
              size={22}
              color={activeTab === 'schedule' ? '#1D4ED8' : '#64748B'}
            />
            <Text style={[styles.tabLabel, activeTab === 'schedule' && styles.tabLabelActive]}>
              Schedule
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.tabItem}
            onPress={() => setActiveTab('approvals')}
          >
            <View>
              <CheckSquare
                size={22}
                color={activeTab === 'approvals' ? '#1D4ED8' : '#64748B'}
              />
              {pendingApprovalsCount > 0 && (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{pendingApprovalsCount}</Text>
                </View>
              )}
            </View>
            <Text style={[styles.tabLabel, activeTab === 'approvals' && styles.tabLabelActive]}>
              Approvals
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.tabItem}
            onPress={() => setActiveTab('connect')}
          >
            <Link2
              size={22}
              color={activeTab === 'connect' ? '#1D4ED8' : '#64748B'}
            />
            <Text style={[styles.tabLabel, activeTab === 'connect' && styles.tabLabelActive]}>
              Connect
            </Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#F8FAFC' },
  body: { flex: 1 },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    height: 64,
    alignItems: 'center',
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    height: 56,
  },
  tabLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748B',
    marginTop: 4,
  },
  tabLabelActive: {
    color: '#1D4ED8',
  },
  badge: {
    position: 'absolute',
    right: -8,
    top: -4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#DC2626',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
  },
});
