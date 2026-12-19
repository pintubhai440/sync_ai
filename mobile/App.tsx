import React, { useCallback, useEffect, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Calendar, CheckSquare, Clock, Home, Settings } from 'lucide-react-native';
import { SyncHeader } from './src/components/SyncHeader';
import { ApprovalsTasksScreen } from './src/screens/ApprovalsTasksScreen';
import { CommandScreen } from './src/screens/CommandScreen';
import { ConnectAppsScreen } from './src/screens/ConnectAppsScreen';
import { IntegrationsScreen } from './src/screens/IntegrationsScreen';
import { ScheduleScreen } from './src/screens/ScheduleScreen';
import { TasksScreen } from './src/screens/TasksScreen';
import { WelcomeScreen } from './src/screens/WelcomeScreen';
import {
  fetchDashboard,
  getUserName,
  hasCompletedOnboarding,
  registerPushToken,
  setCompletedOnboarding,
} from './src/services/api';
import { initializeNotifications } from './src/services/notifications';
import { colors } from './src/theme/tokens';
import type { DashboardResponse } from './src/types';

type TabKey = 'tasks' | 'calendar' | 'home' | 'schedule' | 'settings';
type FlowStage = 'loading' | 'welcome' | 'connect_apps' | 'main';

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
  const [stage, setStage] = useState<FlowStage>('loading');
  const [activeTab, setActiveTab] = useState<TabKey>('home');
  const [userName, setUserNameState] = useState('Alex');
  const [dashboard, setDashboard] = useState<DashboardResponse>(EMPTY_DASHBOARD);
  const [refreshing, setRefreshing] = useState(false);

  const loadDashboard = useCallback(async () => {
    setRefreshing(true);
    try {
      const data = await fetchDashboard();
      setDashboard(data);
    } catch {
      // Backend URL can be adjusted in Settings tab
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    Promise.all([hasCompletedOnboarding(), getUserName()]).then(([onboarded, savedName]) => {
      setUserNameState(savedName);
      setStage(onboarded ? 'main' : 'welcome');
      initializeNotifications().then((token) => {
        registerPushToken(token, savedName).catch(() => {});
      });
    });
    loadDashboard();
  }, [loadDashboard]);

  const pendingApprovalsCount = dashboard.approvals.filter((a) => a.status === 'pending').length;

  const finishOnboarding = async () => {
    await setCompletedOnboarding(true);
    setStage('main');
    setActiveTab('home');
  };

  if (stage === 'loading') {
    return (
      <SafeAreaProvider>
        <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
          <StatusBar style="dark" />
        </SafeAreaView>
      </SafeAreaProvider>
    );
  }

  if (stage === 'welcome') {
    return (
      <SafeAreaProvider>
        <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
          <StatusBar style="dark" />
          <WelcomeScreen
            initialName={userName}
            googleConnected={dashboard.google_integration.connected}
            googleEmail={dashboard.google_integration.connected_email}
            oauthConfigured={dashboard.google_integration.oauth_configured_on_server}
            onContinue={(savedName) => {
              setUserNameState(savedName);
              setStage('connect_apps');
            }}
            onRefreshDashboard={loadDashboard}
          />
        </SafeAreaView>
      </SafeAreaProvider>
    );
  }

  if (stage === 'connect_apps') {
    return (
      <SafeAreaProvider>
        <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
          <StatusBar style="dark" />
          <ConnectAppsScreen
            googleConnected={dashboard.google_integration.connected}
            oauthConfigured={dashboard.google_integration.oauth_configured_on_server}
            onFinish={finishOnboarding}
            onRefreshDashboard={loadDashboard}
          />
        </SafeAreaView>
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <StatusBar style="dark" />

        <SyncHeader
          userName={userName}
          onPressAvatar={() => setActiveTab('settings')}
          onPressBrand={() => setActiveTab('home')}
        />

        <View style={styles.body}>
          {activeTab === 'tasks' && (
            <TasksScreen
              tasks={dashboard.tasks}
              reminders={dashboard.reminders}
              refreshing={refreshing}
              onRefresh={loadDashboard}
            />
          )}
          {activeTab === 'calendar' && (
            <ScheduleScreen
              events={dashboard.events}
              tasks={dashboard.tasks}
              reminders={dashboard.reminders}
              refreshing={refreshing}
              onRefresh={loadDashboard}
            />
          )}
          {activeTab === 'home' && (
            <CommandScreen
              userName={userName}
              events={dashboard.events}
              tasks={dashboard.tasks}
              approvals={dashboard.approvals}
              refreshing={refreshing}
              onRefreshDashboard={loadDashboard}
              onOpenCalendar={() => setActiveTab('calendar')}
              onOpenApprovals={() => setActiveTab('schedule')}
            />
          )}
          {activeTab === 'schedule' && (
            <ApprovalsTasksScreen
              approvals={dashboard.approvals}
              events={dashboard.events}
              refreshing={refreshing}
              onRefresh={loadDashboard}
            />
          )}
          {activeTab === 'settings' && (
            <IntegrationsScreen
              userName={userName}
              googleIntegration={dashboard.google_integration}
              agentRuns={dashboard.agent_runs}
              refreshing={refreshing}
              onRefresh={loadDashboard}
              onOpenOnboarding={() => setStage('welcome')}
            />
          )}
        </View>

        <View style={styles.tabBar}>
          <TouchableOpacity style={styles.tabItem} onPress={() => setActiveTab('tasks')}>
            <CheckSquare
              size={20}
              color={activeTab === 'tasks' ? colors.primary : colors.onSurfaceMuted}
            />
            <Text style={[styles.tabLabel, activeTab === 'tasks' && styles.tabLabelActive]}>
              Tasks
            </Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.tabItem} onPress={() => setActiveTab('calendar')}>
            <Calendar
              size={20}
              color={activeTab === 'calendar' ? colors.primary : colors.onSurfaceMuted}
            />
            <Text style={[styles.tabLabel, activeTab === 'calendar' && styles.tabLabelActive]}>
              Calendar
            </Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.tabItem} onPress={() => setActiveTab('home')}>
            <Home
              size={20}
              color={activeTab === 'home' ? colors.primary : colors.onSurfaceMuted}
            />
            <Text style={[styles.tabLabel, activeTab === 'home' && styles.tabLabelActive]}>
              Home
            </Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.tabItem} onPress={() => setActiveTab('schedule')}>
            <View>
              <Clock
                size={20}
                color={activeTab === 'schedule' ? colors.primary : colors.onSurfaceMuted}
              />
              {pendingApprovalsCount > 0 && (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{pendingApprovalsCount}</Text>
                </View>
              )}
            </View>
            <Text style={[styles.tabLabel, activeTab === 'schedule' && styles.tabLabelActive]}>
              Schedule
            </Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.tabItem} onPress={() => setActiveTab('settings')}>
            <Settings
              size={20}
              color={activeTab === 'settings' ? colors.primary : colors.onSurfaceMuted}
            />
            <Text style={[styles.tabLabel, activeTab === 'settings' && styles.tabLabelActive]}>
              Settings
            </Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  body: { flex: 1, backgroundColor: colors.background },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    height: 62,
    alignItems: 'center',
    paddingHorizontal: 6,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    height: 54,
  },
  tabLabel: {
    fontSize: 11,
    fontWeight: '500',
    color: colors.onSurfaceMuted,
    marginTop: 4,
  },
  tabLabelActive: {
    color: colors.primary,
    fontWeight: '600',
  },
  badge: {
    position: 'absolute',
    right: -8,
    top: -4,
    minWidth: 15,
    height: 15,
    borderRadius: 8,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  badgeText: {
    color: colors.onPrimary,
    fontSize: 9,
    fontWeight: '700',
  },
});
