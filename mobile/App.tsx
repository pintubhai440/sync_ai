import React, { useCallback, useEffect, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import * as Speech from 'expo-speech';
import { Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { ArrowLeft, BarChart3, Calendar, CheckSquare, Clock, Home } from 'lucide-react-native';
import { FloatingApprovalCard } from './src/components/FloatingApprovalCard';
import { ProfileDrawer } from './src/components/ProfileDrawer';
import { SyncHeader } from './src/components/SyncHeader';
import { ApprovalsTasksScreen } from './src/screens/ApprovalsTasksScreen';
import { CommandScreen } from './src/screens/CommandScreen';
import { ConnectAppsScreen } from './src/screens/ConnectAppsScreen';
import { DashboardScreen } from './src/screens/DashboardScreen';
import { IntegrationsScreen } from './src/screens/IntegrationsScreen';
import { ScheduleScreen } from './src/screens/ScheduleScreen';
import { TasksScreen } from './src/screens/TasksScreen';
import { WelcomeScreen } from './src/screens/WelcomeScreen';
import {
  analyzeAssistantScreen,
  disconnectGoogleWorkspace,
  fetchDashboard,
  getUserName,
  hasCompletedOnboarding,
  registerPushToken,
  setCompletedOnboarding,
} from './src/services/api';
import { subscribeScreenTextCaptured } from './src/services/floatingAssistant';
import { initializeNotifications } from './src/services/notifications';
import { colors } from './src/theme/tokens';
import type { AssistantAnalyzeResponse, DashboardResponse } from './src/types';

type TabKey = 'tasks' | 'calendar' | 'home' | 'schedule' | 'dashboard';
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
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [profileDrawerOpen, setProfileDrawerOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);

  const [floatingModalOpen, setFloatingModalOpen] = useState(false);
  const [floatingLoading, setFloatingLoading] = useState(false);
  const [floatingCapturedText, setFloatingCapturedText] = useState('');
  const [floatingProposal, setFloatingProposal] = useState<AssistantAnalyzeResponse | null>(null);
  const [floatingError, setFloatingError] = useState<string | null>(null);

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

  const triggerFloatingAnalysis = useCallback(async (rawText: string) => {
    setFloatingCapturedText(rawText);
    setFloatingProposal(null);
    setFloatingError(null);
    setFloatingLoading(true);
    setFloatingModalOpen(true);
    try {
      const res = await analyzeAssistantScreen(rawText);
      setFloatingProposal(res);
    } catch (err) {
      setFloatingError(err instanceof Error ? err.message : 'Failed to analyze screen message.');
    } finally {
      setFloatingLoading(false);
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
    const unsub = subscribeScreenTextCaptured((text) => {
      void triggerFloatingAnalysis(text);
    });
    return unsub;
  }, [loadDashboard, triggerFloatingAnalysis]);

  const pendingApprovalsCount = dashboard.approvals.filter((a) => a.status === 'pending').length;

  const finishOnboarding = async () => {
    await setCompletedOnboarding(true);
    setStage('main');
    setActiveTab('home');
  };

  const handleLogout = async () => {
    Speech.stop();
    try {
      await disconnectGoogleWorkspace();
    } catch {
      // Proceed cleanly even if backend unreachable
    }
    await setCompletedOnboarding(false);
    setProfileDrawerOpen(false);
    setSettingsModalOpen(false);
    setStage('welcome');
    void loadDashboard();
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
          onPressAvatar={() => setProfileDrawerOpen(true)}
          onPressBrand={() => setActiveTab('home')}
          showVoiceToggle={activeTab === 'home'}
          voiceEnabled={voiceEnabled}
          onToggleVoice={() => {
            setVoiceEnabled((prev) => {
              if (prev) Speech.stop();
              return !prev;
            });
          }}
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
              googleConnected={dashboard.google_integration.connected}
              gmailError={dashboard.google_integration.gmail_error || null}
              gmailHighlights={dashboard.gmail_highlights || []}
              voiceEnabled={voiceEnabled}
              refreshing={refreshing}
              onRefreshDashboard={loadDashboard}
              onOpenCalendar={() => setActiveTab('calendar')}
              onOpenApprovals={() => setActiveTab('schedule')}
              onOpenSettings={() => setSettingsModalOpen(true)}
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
          {activeTab === 'dashboard' && (
            <DashboardScreen
              events={dashboard.events}
              tasks={dashboard.tasks}
              reminders={dashboard.reminders}
              approvals={dashboard.approvals}
              agentRuns={dashboard.agent_runs}
              googleIntegration={dashboard.google_integration}
              refreshing={refreshing}
              onRefresh={loadDashboard}
              onOpenSchedule={() => setActiveTab('schedule')}
              onOpenTasks={() => setActiveTab('tasks')}
              onOpenSettings={() => setSettingsModalOpen(true)}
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

          <TouchableOpacity style={styles.tabItem} onPress={() => setActiveTab('dashboard')}>
            <BarChart3
              size={20}
              color={activeTab === 'dashboard' ? colors.primary : colors.onSurfaceMuted}
            />
            <Text style={[styles.tabLabel, activeTab === 'dashboard' && styles.tabLabelActive]}>
              Dashboard
            </Text>
          </TouchableOpacity>
        </View>

        <ProfileDrawer
          visible={profileDrawerOpen}
          userName={userName}
          googleConnected={dashboard.google_integration.connected}
          googleEmail={dashboard.google_integration.connected_email}
          tasksCount={dashboard.tasks.length}
          eventsCount={dashboard.events.length}
          onClose={() => setProfileDrawerOpen(false)}
          onUpdateUserName={(updated) => setUserNameState(updated)}
          onOpenSettings={() => setSettingsModalOpen(true)}
          onLogout={handleLogout}
        />

        <Modal
          visible={settingsModalOpen}
          animationType="slide"
          onRequestClose={() => setSettingsModalOpen(false)}
        >
          <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
            <View style={styles.modalHeader}>
              <TouchableOpacity
                style={styles.backBtn}
                onPress={() => setSettingsModalOpen(false)}
                accessibilityLabel="Back"
              >
                <ArrowLeft size={19} color={colors.onSurface} />
                <Text style={styles.backText}>Back</Text>
              </TouchableOpacity>
              <Text style={styles.modalHeaderTitle}>Settings</Text>
              <View style={styles.headerSpacer} />
            </View>
            <IntegrationsScreen
              userName={userName}
              googleIntegration={dashboard.google_integration}
              agentRuns={dashboard.agent_runs}
              refreshing={refreshing}
              onRefresh={loadDashboard}
              onOpenOnboarding={() => {
                setSettingsModalOpen(false);
                setStage('welcome');
              }}
              onTestFloatingAssistant={(sample) => {
                setSettingsModalOpen(false);
                void triggerFloatingAnalysis(sample);
              }}
            />
          </SafeAreaView>
        </Modal>

        <FloatingApprovalCard
          visible={floatingModalOpen}
          loading={floatingLoading}
          capturedText={floatingCapturedText}
          proposal={floatingProposal}
          errorMsg={floatingError}
          onClose={() => setFloatingModalOpen(false)}
          onCommitted={() => {
            setFloatingModalOpen(false);
            void loadDashboard();
          }}
        />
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
    height: 64,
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
    fontWeight: '700',
  },
  badge: {
    position: 'absolute',
    right: -9,
    top: -4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  badgeText: {
    color: colors.onPrimary,
    fontSize: 9,
    fontWeight: '700',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    height: 52,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minWidth: 74,
    minHeight: 40,
  },
  backText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.onSurface,
  },
  modalHeaderTitle: {
    fontSize: 15.5,
    fontWeight: '700',
    color: colors.onSurface,
  },
  headerSpacer: {
    minWidth: 74,
  },
});
