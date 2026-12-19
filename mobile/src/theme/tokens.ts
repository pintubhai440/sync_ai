import { Platform } from 'react-native';

export const colors = {
  background: '#F8FAFC',
  surface: '#FFFFFF',
  surfaceSubtle: '#F1F5F9',
  surfaceMuted: '#E2E8F0',
  onSurface: '#0F172A',
  onSurfaceSecondary: '#334155',
  onSurfaceMuted: '#64748B',
  border: '#E2E8F0',
  borderSubtle: '#F1F5F9',

  primary: '#4F46E5',
  primaryPressed: '#4338CA',
  onPrimary: '#FFFFFF',
  primaryContainer: '#EEF2FF',
  onPrimaryContainer: '#312E81',
  primaryBorder: 'rgba(79, 70, 229, 0.22)',

  inkDark: '#0F172A',
  onInkDark: '#F8FAFC',

  success: '#059669',
  onSuccess: '#FFFFFF',
  successContainer: '#ECFDF5',
  onSuccessContainer: '#065F46',
  successBorder: 'rgba(5, 150, 105, 0.24)',

  info: '#0284C7',
  onInfo: '#FFFFFF',
  infoContainer: '#F0F9FF',
  onInfoContainer: '#075985',
  infoBorder: 'rgba(2, 132, 199, 0.22)',

  warning: '#D97706',
  onWarning: '#FFFFFF',
  warningContainer: '#FFFBEB',
  onWarningContainer: '#92400E',
  warningBorder: 'rgba(217, 119, 6, 0.28)',

  error: '#DC2626',
  onError: '#FFFFFF',
  errorContainer: '#FEF2F2',
  errorBorder: 'rgba(220, 38, 38, 0.25)',
} as const;

export const radius = {
  none: 0,
  xs: 6,
  sm: 10,
  md: 14,
  lg: 18,
  xl: 24,
  full: 9999,
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
  page: 18,
} as const;

export const elevation = {
  card: Platform.select({
    ios: {
      shadowColor: '#0F172A',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.05,
      shadowRadius: 8,
    },
    android: {
      elevation: 2,
    },
    default: {},
  }),
  floating: Platform.select({
    ios: {
      shadowColor: '#0F172A',
      shadowOffset: { width: 0, height: 6 },
      shadowOpacity: 0.12,
      shadowRadius: 16,
    },
    android: {
      elevation: 6,
    },
    default: {},
  }),
} as const;
