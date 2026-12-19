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
import {
  Check,
  ChevronRight,
  LogOut,
  Mail,
  Settings,
  User,
  X,
} from 'lucide-react-native';
import { registerPushToken, setUserName } from '../services/api';
import { colors, elevation, radius } from '../theme/tokens';

interface Props {
  visible: boolean;
  userName: string;
  googleConnected: boolean;
  googleEmail: string | null;
  tasksCount: number;
  eventsCount: number;
  onClose: () => void;
  onUpdateUserName: (name: string) => void;
  onOpenSettings: () => void;
  onLogout: () => Promise<void>;
}

export function ProfileDrawer({
  visible,
  userName,
  googleConnected,
  googleEmail,
  tasksCount,
  eventsCount,
  onClose,
  onUpdateUserName,
  onOpenSettings,
  onLogout,
}: Props) {
  const [editingProfile, setEditingProfile] = useState(false);
  const [draftName, setDraftName] = useState(userName);
  const [savingName, setSavingName] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    if (visible) {
      setDraftName(userName);
      setEditingProfile(false);
      setConfirmLogout(false);
    }
  }, [visible, userName]);

  const handleSaveName = async () => {
    if (!draftName.trim() || savingName) return;
    setSavingName(true);
    try {
      const updated = await setUserName(draftName.trim());
      registerPushToken(null, updated).catch(() => {});
      onUpdateUserName(updated);
      setEditingProfile(false);
    } finally {
      setSavingName(false);
    }
  };

  const handleLogoutPress = async () => {
    if (!confirmLogout) {
      setConfirmLogout(true);
      return;
    }
    setLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setLoggingOut(false);
      setConfirmLogout(false);
    }
  };

  const initial = (userName.trim()[0] || 'U').toUpperCase();

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <TouchableOpacity style={styles.scrimArea} activeOpacity={1} onPress={onClose} />

        <View style={styles.drawer}>
          {/* Top bar */}
          <View style={styles.topRow}>
            <Text style={styles.drawerKicker}>Account</Text>
            <TouchableOpacity style={styles.closeBtn} onPress={onClose} accessibilityLabel="Close">
              <X size={18} color={colors.onSurfaceMuted} />
            </TouchableOpacity>
          </View>

          {/* Circular User Avatar & Summary */}
          <View style={styles.avatarSection}>
            <View style={styles.avatarCircle}>
              <User size={28} color={colors.onInkDark} />
              <View style={styles.initialTag}>
                <Text style={styles.initialTagText}>{initial}</Text>
              </View>
            </View>
            <Text style={styles.userName}>{userName}</Text>
            <Text style={styles.userSub} numberOfLines={1}>
              {googleConnected
                ? googleEmail || 'Google Workspace Connected'
                : 'Local Workspace Account'}
            </Text>

            <View style={styles.miniStats}>
              <Text style={styles.miniStatsText}>
                {eventsCount} meeting(s) · {tasksCount} task(s)
              </Text>
            </View>
          </View>

          {/* Menu Actions: Profile & Setting */}
          <View style={styles.menuList}>
            <TouchableOpacity
              style={styles.menuRow}
              onPress={() => setEditingProfile((prev) => !prev)}
            >
              <View style={styles.menuIconWrap}>
                <User size={18} color={colors.primary} />
              </View>
              <View style={styles.menuTextWrap}>
                <Text style={styles.menuTitle}>Profile</Text>
                <Text style={styles.menuSub}>View account details &amp; edit name</Text>
              </View>
              <ChevronRight size={16} color={colors.onSurfaceMuted} />
            </TouchableOpacity>

            {editingProfile && (
              <View style={styles.profileBox}>
                <Text style={styles.fieldLabel}>Display Name</Text>
                <View style={styles.nameRow}>
                  <TextInput
                    style={styles.nameInput}
                    value={draftName}
                    onChangeText={setDraftName}
                    placeholder="Your name"
                    placeholderTextColor={colors.onSurfaceMuted}
                  />
                  <TouchableOpacity
                    style={styles.saveNameBtn}
                    onPress={handleSaveName}
                    disabled={savingName}
                  >
                    {savingName ? (
                      <ActivityIndicator size="small" color={colors.onPrimary} />
                    ) : (
                      <Check size={16} color={colors.onPrimary} />
                    )}
                  </TouchableOpacity>
                </View>
                <View style={styles.googleMetaRow}>
                  <Mail size={13} color={googleConnected ? colors.success : colors.onSurfaceMuted} />
                  <Text style={styles.googleMetaText} numberOfLines={1}>
                    {googleConnected
                      ? `Gmail: ${googleEmail || 'Connected'}`
                      : 'Gmail not connected yet'}
                  </Text>
                </View>
              </View>
            )}

            <TouchableOpacity
              style={styles.menuRow}
              onPress={() => {
                onClose();
                onOpenSettings();
              }}
            >
              <View style={styles.menuIconWrap}>
                <Settings size={18} color={colors.primary} />
              </View>
              <View style={styles.menuTextWrap}>
                <Text style={styles.menuTitle}>Setting</Text>
                <Text style={styles.menuSub}>Google sync, AI server &amp; floating bubble</Text>
              </View>
              <ChevronRight size={16} color={colors.onSurfaceMuted} />
            </TouchableOpacity>
          </View>

          {/* Bottom Pinned Log Out */}
          <View style={styles.footer}>
            {confirmLogout && (
              <Text style={styles.confirmHint}>
                Tap Log Out again to disconnect &amp; return to Welcome
              </Text>
            )}
            <TouchableOpacity
              style={[styles.logoutBtn, confirmLogout && styles.logoutBtnConfirm]}
              onPress={handleLogoutPress}
              disabled={loggingOut}
            >
              {loggingOut ? (
                <ActivityIndicator
                  size="small"
                  color={confirmLogout ? colors.onError : colors.error}
                />
              ) : (
                <>
                  <LogOut size={17} color={confirmLogout ? colors.onError : colors.error} />
                  <Text style={[styles.logoutText, confirmLogout && styles.logoutTextConfirm]}>
                    {confirmLogout ? 'Confirm Log Out' : 'Log Out'}
                  </Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: 'rgba(15, 23, 42, 0.42)',
  },
  scrimArea: {
    flex: 1,
  },
  drawer: {
    width: '78%',
    maxWidth: 320,
    backgroundColor: colors.surface,
    height: '100%',
    paddingHorizontal: 20,
    paddingTop: 22,
    paddingBottom: 28,
    justifyContent: 'space-between',
    borderLeftWidth: 1,
    borderLeftColor: colors.border,
    ...elevation.floating,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  drawerKicker: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.onSurfaceMuted,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: radius.full,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarSection: {
    alignItems: 'center',
    paddingVertical: 18,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
    gap: 4,
  },
  avatarCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: colors.inkDark,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  initialTag: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.primary,
    borderWidth: 2,
    borderColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  initialTagText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.onPrimary,
  },
  userName: {
    fontSize: 19,
    fontWeight: '700',
    color: colors.onSurface,
  },
  userSub: {
    fontSize: 12.5,
    color: colors.onSurfaceMuted,
  },
  miniStats: {
    marginTop: 6,
    backgroundColor: colors.background,
    borderRadius: radius.xs,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  miniStatsText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.onSurfaceSecondary,
    fontVariant: ['tabular-nums'],
  },
  menuList: {
    flex: 1,
    paddingTop: 18,
    gap: 10,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    minHeight: 58,
  },
  menuIconWrap: {
    width: 36,
    height: 36,
    borderRadius: radius.sm,
    backgroundColor: colors.primaryContainer,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuTextWrap: {
    flex: 1,
    gap: 2,
  },
  menuTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: colors.onSurface,
  },
  menuSub: {
    fontSize: 11.5,
    color: colors.onSurfaceMuted,
  },
  profileBox: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    borderRadius: radius.md,
    padding: 12,
    gap: 8,
  },
  fieldLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.onSurfaceSecondary,
  },
  nameRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  nameInput: {
    flex: 1,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 10,
    height: 40,
    fontSize: 13.5,
    color: colors.onSurface,
  },
  saveNameBtn: {
    width: 40,
    height: 40,
    borderRadius: radius.sm,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  googleMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  googleMetaText: {
    flex: 1,
    fontSize: 11.5,
    color: colors.onSurfaceMuted,
  },
  footer: {
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
    gap: 8,
  },
  confirmHint: {
    fontSize: 11.5,
    color: colors.error,
    textAlign: 'center',
  },
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 46,
    borderRadius: radius.md,
    backgroundColor: colors.errorContainer,
    borderWidth: 1,
    borderColor: colors.errorBorder,
  },
  logoutBtnConfirm: {
    backgroundColor: colors.error,
    borderColor: colors.error,
  },
  logoutText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.error,
  },
  logoutTextConfirm: {
    color: colors.onError,
  },
});
