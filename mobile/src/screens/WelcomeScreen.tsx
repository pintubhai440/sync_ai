import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import Svg, { Path } from 'react-native-svg';
import { SyncAiMark } from '../components/SyncHeader';
import { getGoogleAuthUrl, registerPushToken, setUserName } from '../services/api';
import { colors, radius, spacing } from '../theme/tokens';

interface Props {
  initialName: string;
  googleConnected: boolean;
  googleEmail: string | null;
  oauthConfigured: boolean;
  onContinue: (name: string) => void;
  onRefreshDashboard: () => Promise<void>;
}

function GoogleLogoSvg() {
  return (
    <Svg width={18} height={18} viewBox="0 0 18 18" fill="none">
      <Path
        d="M17.64 9.20455C17.64 8.56636 17.5827 7.95273 17.4764 7.36364H9V10.845H13.8436C13.635 11.97 13.0009 12.9232 12.0477 13.5614V15.8195H14.9564C16.6582 14.2527 17.64 11.9455 17.64 9.20455Z"
        fill="#4285F4"
      />
      <Path
        d="M9 18C11.43 18 13.4673 17.1941 14.9564 15.8195L12.0477 13.5614C11.2418 14.1014 10.2109 14.4205 9 14.4205C6.65591 14.4205 4.67182 12.8373 3.96409 10.71H0.957275V13.0418C2.43818 15.9832 5.48182 18 9 18Z"
        fill="#34A853"
      />
      <Path
        d="M3.96409 10.71C3.78409 10.17 3.68182 9.59318 3.68182 9C3.68182 8.40682 3.78409 7.83 3.96409 7.29V4.95818H0.957275C0.347727 6.17318 0 7.54773 0 9C0 10.4523 0.347727 11.8268 0.957275 13.0418L3.96409 10.71Z"
        fill="#FBBC05"
      />
      <Path
        d="M9 3.57955C10.3214 3.57955 11.5077 4.03364 12.4405 4.92545L15.0218 2.34409C13.4632 0.891818 11.4259 0 9 0C5.48182 0 2.43818 2.01682 0.957275 4.95818L3.96409 7.29C4.67182 5.16273 6.65591 3.57955 9 3.57955Z"
        fill="#EA4335"
      />
    </Svg>
  );
}

export function WelcomeScreen({
  initialName,
  googleConnected,
  googleEmail,
  oauthConfigured,
  onContinue,
  onRefreshDashboard,
}: Props) {
  const [name, setName] = useState(initialName === 'Alex' ? '' : initialName);
  const [focused, setFocused] = useState(false);
  const [busyGoogle, setBusyGoogle] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    if (!oauthConfigured) {
      setStatusNote('Google OAuth can be enabled in Settings anytime.');
      return;
    }
    setBusyGoogle(true);
    setStatusNote(null);
    try {
      const authUrl = await getGoogleAuthUrl();
      await WebBrowser.openBrowserAsync(authUrl);
      await onRefreshDashboard();
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : 'Could not open Google sign-in.');
    } finally {
      setBusyGoogle(false);
    }
  };

  const handleContinue = async () => {
    const saved = await setUserName(name || initialName || 'Alex');
    registerPushToken(null, saved).catch(() => {});
    onContinue(saved);
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.topBrand}>
          <SyncAiMark primaryBg />
          <Text style={styles.brandWordmark}>Sync AI</Text>
        </View>

        <View style={styles.centerBlock}>
          <View style={styles.heroText}>
            <Text style={styles.title}>Welcome</Text>
            <Text style={styles.subtitle}>Your personal AI task coordinator.</Text>
          </View>

          <View style={styles.formBlock}>
            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Name</Text>
              <TextInput
                style={[styles.input, focused && styles.inputFocused]}
                value={name}
                onChangeText={setName}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                placeholder="Enter your name"
                placeholderTextColor={colors.onSurfaceMuted}
                autoCapitalize="words"
                returnKeyType="done"
              />
            </View>

            <TouchableOpacity
              style={[styles.googleBtn, googleConnected && styles.googleBtnConnected]}
              onPress={handleGoogleSignIn}
              disabled={busyGoogle}
              activeOpacity={0.8}
            >
              {busyGoogle ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <>
                  <GoogleLogoSvg />
                  <Text style={styles.googleBtnText}>
                    {googleConnected
                      ? `Connected · ${googleEmail || 'Gmail'}`
                      : 'Continue with Gmail'}
                  </Text>
                </>
              )}
            </TouchableOpacity>

            {!!statusNote && <Text style={styles.noteText}>{statusNote}</Text>}
          </View>
        </View>

        <View style={styles.footer}>
          <TouchableOpacity
            style={styles.primaryBtn}
            onPress={handleContinue}
            activeOpacity={0.9}
          >
            <Text style={styles.primaryBtnText}>Continue</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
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
  topBrand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  brandWordmark: {
    fontSize: 15,
    fontWeight: '600',
    letterSpacing: -0.2,
    color: colors.onSurface,
  },
  centerBlock: {
    flex: 1,
    justifyContent: 'center',
    paddingVertical: 40,
    gap: 32,
  },
  heroText: {
    gap: 8,
  },
  title: {
    fontSize: 30,
    lineHeight: 38,
    letterSpacing: -0.5,
    fontWeight: '600',
    color: colors.onSurface,
  },
  subtitle: {
    fontSize: 16,
    lineHeight: 24,
    color: colors.onSurfaceMuted,
  },
  formBlock: {
    gap: 16,
  },
  fieldGroup: {
    gap: 8,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '500',
    letterSpacing: 0.1,
    color: colors.onSurface,
  },
  input: {
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 14,
    color: colors.onSurface,
  },
  inputFocused: {
    backgroundColor: colors.surface,
    borderColor: colors.primary,
  },
  googleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 20,
    paddingVertical: 14,
  },
  googleBtnConnected: {
    backgroundColor: colors.successContainer,
    borderColor: colors.successBorder,
  },
  googleBtnText: {
    fontSize: 14,
    fontWeight: '500',
    color: colors.onSurface,
  },
  noteText: {
    fontSize: 12,
    color: colors.onSurfaceMuted,
  },
  footer: {
    paddingTop: 12,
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
