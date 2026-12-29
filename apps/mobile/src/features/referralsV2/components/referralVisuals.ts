import { colors, radius, spacing } from '../../../design/tokens';

export const referralColors = {
  ink: colors.espressoBrown,
  muted: colors.textSecondary,
  border: colors.border,
  fill: colors.surfaceMuted,
  white: colors.white,
  red: colors.flameRed,
  green: '#22C55E',
} as const;

export const referralFonts = {
  regular: 'CravesReferralRegular',
  semibold: 'CravesReferralSemibold',
  bold: 'CravesReferralBold',
} as const;

export const referralFontAssets = {
  [referralFonts.regular]: require('../../../assets/auth/fonts/Outfit-Regular.ttf'),
  [referralFonts.semibold]: require('../../../assets/auth/fonts/Outfit-SemiBold.ttf'),
  [referralFonts.bold]: require('../../../assets/auth/fonts/Outfit-Bold.ttf'),
};

export const referralLayout = {
  inset: spacing.md,
  sectionGap: spacing.sm,
  sectionRadius: radius.lg,
} as const;
