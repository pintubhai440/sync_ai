export const colors = {
  background: '#FFFFFF',
  surface: '#FFFFFF',
  surfaceSubtle: '#F7F7F8',
  onSurface: '#111827',
  onSurfaceMuted: '#575E70',
  border: '#E5E7EB',
  borderSubtle: '#F3F4F6',

  primary: '#4F46E5',
  onPrimary: '#FFFFFF',
  primaryContainer: '#F2EFFF',
  onPrimaryContainer: '#3323CC',
  primaryBorder: 'rgba(79, 70, 229, 0.22)',

  success: '#059669',
  onSuccess: '#FFFFFF',
  successContainer: '#ECFDF5',
  onSuccessContainer: '#065F46',
  successBorder: 'rgba(5, 150, 105, 0.22)',

  info: '#0284C7',
  onInfo: '#FFFFFF',
  infoContainer: '#F0F9FF',
  onInfoContainer: '#075985',
  infoBorder: 'rgba(2, 132, 199, 0.22)',

  warning: '#D97706',
  onWarning: '#FFFFFF',
  warningContainer: '#FFFBEB',
  onWarningContainer: '#92400E',
  warningBorder: 'rgba(217, 119, 6, 0.25)',

  error: '#BA1A1A',
  onError: '#FFFFFF',
  errorContainer: '#FEF2F2',
  errorBorder: 'rgba(186, 26, 26, 0.25)',
} as const;

export const radius = {
  none: 0,
  xs: 2,
  sm: 4,
  md: 6,
  lg: 8,
  full: 9999,
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
  page: 20,
} as const;
