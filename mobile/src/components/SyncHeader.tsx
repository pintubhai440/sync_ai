import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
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

export function SyncAiMark({ size = 28, primaryBg = false }: { size?: number; primaryBg?: boolean }) {
  return (
    <View
      style={[
        styles.logoBox,
        {
          width: size,
          height: size,
          backgroundColor: primaryBg ? colors.primaryContainer : colors.surfaceSubtle,
          borderColor: primaryBg ? colors.primaryBorder : colors.border,
        },
      ]}
    >
      <Svg width={16} height={16} viewBox="0 0 16 16" fill="none">
        <Circle cx={5.5} cy={8} r={3} stroke={colors.onSurface} strokeWidth={1.4} />
        <Circle cx={10.5} cy={8} r={3} stroke={colors.primary} strokeWidth={1.4} />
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
      >
        <SyncAiMark />
        <Text style={styles.brandText}>Sync AI</Text>
      </TouchableOpacity>

      <View style={styles.rightRow}>
        {showVoiceToggle && onToggleVoice && (
          <TouchableOpacity
            style={styles.iconBtn}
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
    paddingTop: 14,
    paddingBottom: spacing.md,
    backgroundColor: colors.background,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  logoBox: {
    borderRadius: radius.xs,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandText: {
    fontSize: 15,
    fontWeight: '600',
    letterSpacing: -0.2,
    color: colors.onSurface,
  },
  rightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconBtn: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarBtn: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    backgroundColor: colors.primaryContainer,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.onPrimaryContainer,
  },
});
