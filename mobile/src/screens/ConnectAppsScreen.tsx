import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { Calendar, CheckCircle2, Mail, Search } from 'lucide-react-native';
import { getGoogleAuthUrl, syncGoogleWorkspace } from '../services/api';
import { initializeNotifications } from '../services/notifications';
import { colors, radius } from '../theme/tokens';

interface Props {
  googleConnected: boolean;
  oauthConfigured: boolean;
  onFinish: () => void;
  onRefreshDashboard: () => Promise<void>;
}

type AppKey = 'calendar' | 'gmail' | 'reminders';

export function ConnectAppsScreen({
  googleConnected,
  oauthConfigured,
  onFinish,
  onRefreshDashboard,
}: Props) {
  const [search, setSearch] = useState('');
  const [busyKey, setBusyKey] = useState<AppKey | null>(null);
  const [remindersEnabled, setRemindersEnabled] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const handleToggleApp = async (key: AppKey) => {
    setStatusMessage(null);
    if (key === 'reminders') {
      setBusyKey('reminders');
      try {
        await initializeNotifications();
        setRemindersEnabled(true);
        setStatusMessage('Mobile push & local reminders enabled.');
      } finally {
        setBusyKey(null);
      }
      return;
    }

    if (!oauthConfigured) {
      setStatusMessage('Google OAuth is not configured on backend yet.');
      return;
    }

    setBusyKey(key);
    try {
      if (googleConnected) {
        const res = await syncGoogleWorkspace();
        setStatusMessage(
          res.synced
            ? `Synced ${res.synced_events ?? 0} calendar event(s) & ${res.synced_tasks ?? 0} task(s).`
            : res.reason || 'Synced.'
        );
      } else {
        const url = await getGoogleAuthUrl();
        await WebBrowser.openBrowserAsync(url);
      }
      await onRefreshDashboard();
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Connection failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const apps = useMemo(
    () => [
      {
        key: 'calendar' as AppKey,
        title: 'Google Calendar',
        connected: googleConnected,
        iconBg: colors.primaryContainer,
        iconBorder: colors.primaryBorder,
        icon: <Calendar size={20} color={colors.onPrimaryContainer} />,
      },
      {
        key: 'gmail' as AppKey,
        title: 'Gmail',
        connected: googleConnected,
        iconBg: colors.infoContainer,
        iconBorder: colors.infoBorder,
        icon: <Mail size={20} color={colors.onInfoContainer} />,
      },
      {
        key: 'reminders' as AppKey,
        title: 'Reminders',
        connected: remindersEnabled,
        iconBg: colors.successContainer,
        iconBorder: colors.successBorder,
        icon: <CheckCircle2 size={20} color={colors.onSuccessContainer} />,
      },
    ],
    [googleConnected, remindersEnabled]
  );

  const filteredApps = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return apps;
    return apps.filter((a) => a.title.toLowerCase().includes(q));
  }, [apps, search]);

  return (
    <View style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.topSection}>
          <View style={styles.headerRow}>
            <Text style={styles.heading}>Apps that you want to connect</Text>
            <TouchableOpacity onPress={onFinish} style={styles.skipBtn}>
              <Text style={styles.skipText}>Skip</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.suggestionsBlock}>
            <Text style={styles.sectionLabel}>Suggestions</Text>
            <View style={styles.grid}>
              {filteredApps.map((item) => {
                const isBusy = busyKey === item.key;
                return (
                  <View key={item.key} style={styles.card}>
                    <View
                      style={[
                        styles.iconWrap,
                        { backgroundColor: item.iconBg, borderColor: item.iconBorder },
                      ]}
                    >
                      {item.icon}
                    </View>
                    <Text style={styles.cardTitle}>{item.title}</Text>
                    <TouchableOpacity
                      style={[styles.connectBtn, item.connected && styles.connectedBtn]}
                      onPress={() => handleToggleApp(item.key)}
                      disabled={isBusy}
                    >
                      {isBusy ? (
                        <ActivityIndicator size="small" color={colors.primary} />
                      ) : (
                        <Text
                          style={[
                            styles.connectBtnText,
                            item.connected && styles.connectedBtnText,
                          ]}
                        >
                          {item.connected ? 'Connected' : 'Connect'}
                        </Text>
                      )}
                    </TouchableOpacity>
                  </View>
                );
              })}
            </View>
          </View>

          <View style={styles.searchWrap}>
            <Search size={17} color={colors.onSurfaceMuted} />
            <TextInput
              style={styles.searchInput}
              value={search}
              onChangeText={setSearch}
              placeholder="Search apps..."
              placeholderTextColor={colors.onSurfaceMuted}
            />
          </View>

          {!!statusMessage && <Text style={styles.statusText}>{statusMessage}</Text>}
        </View>

        <View style={styles.footer}>
          <TouchableOpacity style={styles.primaryBtn} onPress={onFinish} activeOpacity={0.9}>
            <Text style={styles.primaryBtnText}>Continue</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingTop: 20,
    paddingBottom: 28,
  },
  topSection: {
    gap: 28,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 16,
  },
  heading: {
    flex: 1,
    fontSize: 28,
    lineHeight: 34,
    letterSpacing: -0.5,
    fontWeight: '600',
    color: colors.onSurface,
  },
  skipBtn: {
    paddingTop: 6,
  },
  skipText: {
    fontSize: 14,
    fontWeight: '500',
    color: colors.onSurfaceMuted,
  },
  suggestionsBlock: {
    gap: 14,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.onSurfaceMuted,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
  },
  card: {
    width: '47%',
    aspectRatio: 1,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 10,
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  iconWrap: {
    width: 42,
    height: 42,
    borderRadius: radius.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: {
    fontSize: 14,
    fontWeight: '500',
    color: colors.onSurface,
    textAlign: 'center',
  },
  connectBtn: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.xs,
    paddingHorizontal: 16,
    paddingVertical: 7,
    minWidth: 92,
    alignItems: 'center',
  },
  connectedBtn: {
    backgroundColor: colors.primaryContainer,
    borderColor: colors.primary,
  },
  connectBtnText: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.onSurface,
  },
  connectedBtnText: {
    color: colors.onPrimaryContainer,
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 14,
    height: 46,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: colors.onSurface,
  },
  statusText: {
    fontSize: 13,
    color: colors.onPrimaryContainer,
  },
  footer: {
    paddingTop: 20,
  },
  primaryBtn: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    backgroundColor: colors.primary,
    paddingVertical: 15,
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '500',
    color: colors.onPrimary,
  },
});
