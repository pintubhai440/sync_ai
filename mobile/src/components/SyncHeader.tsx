import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { Volume2, VolumeX } from 'lucide-react-native';
import { colors, radius, spacing } from '../theme/tokens';

interface Props {
  userName?: string;
  onPressAvatar?: () => void;
  showVoiceToggle?: boolean;
  voiceEnabled?: boolean;
  onToggleVoice?: () => void;
  onPressBrand?: () => void;
}

export function SyncAiMark({ size = 32, primaryBg = false }: { size?: number; primaryBg?: boolean }) {
  return (
    <View
      style={[
        styles.logoBox,
        {
          width: size,
          height: size,
          backgroundColor: primaryBg ? colors.primaryContainer : colors.surface,
          borderColor: primaryBg ? colors.primaryBorder : colors.border,
        },
      ]}
    >
      <Svg width={18} height={18} viewBox="0 0 18 18" fill="none">
        <Circle cx={6.2} cy={9} r={3.4} stroke={colors.onSurface} strokeWidth={1.6} />
        <Circle cx={11.8} cy={9} r={3.4} stroke={colors.primary} strokeWidth={1.6} />
        <Path
          d="M9 6.6V11.4"
          stroke={colors.primary}
          strokeWidth={1.4}
          strokeLinecap="round"
        />
      </Svg>
    </View>
  );
}

export function SyncHeader({
  userName = 'User',
  onPressAvatar,
  showVoiceToggle = false,
  voiceEnabled = true,
  onToggleVoice,
  onPressBrand,
}: Props) {
  const initial = (userName.trim()[0] || 'U').toUpperCase();

  return (
    <View style={styles.header}>
      <TouchableOpacity
        style={styles.brandRow}
        activeOpacity={onPressBrand ? 0.7 : 1}
        onPress={onPressBrand}
        disabled={!onPressBrand}
        hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
      >
        <SyncAiMark />
        <Text style={styles.brandText}>Sync AI</Text>
      </TouchableOpacity>

      <View style={styles.rightRow}>
        {showVoiceToggle && onToggleVoice && (
          <TouchableOpacity
            style={[styles.iconBtn, voiceEnabled && styles.iconBtnActive]}
            onPress={onToggleVoice}
            accessibilityLabel={voiceEnabled ? 'Mute voice summary' : 'Enable voice summary'}
          >
            {voiceEnabled ? (
              <Volume2 size={17} color={colors.primary} />
            ) : (
              <VolumeX size={17} color={colors.onSurfaceMuted} />
            )}
          </TouchableOpacity>
        )}

        <TouchableOpacity
          style={styles.avatarBtn}
          onPress={onPressAvatar}
          accessibilityLabel={`Profile ${userName}`}
        >
          <Text style={styles.avatarText}>{initial}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.page,
    paddingTop: 10,
    paddingBottom: 10,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 40,
  },
  logoBox: {
    borderRadius: radius.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandText: {
    fontSize: 16.5,
    fontWeight: '700',
    letterSpacing: -0.3,
    color: colors.onSurface,
  },
  rightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBtnActive: {
    backgroundColor: colors.primaryContainer,
    borderColor: colors.primaryBorder,
  },
  avatarBtn: {
    width: 38,
    height: 38,
    borderRadius: radius.full,
    backgroundColor: colors.inkDark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.onInkDark,
  },
});
