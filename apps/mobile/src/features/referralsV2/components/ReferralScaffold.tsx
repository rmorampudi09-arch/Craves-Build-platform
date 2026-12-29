import React, { type PropsWithChildren } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ScrollViewProps,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFonts } from 'expo-font';
import { fontWeight, spacing, typography } from '../../../design/tokens';
import { IconButton } from '../../../shared/components/IconButton';
import {
  referralColors,
  referralFontAssets,
  referralFonts,
  referralLayout,
} from './referralVisuals';

export function ReferralScaffold({
  title,
  subtitle,
  onBack,
  children,
  refreshControl,
}: PropsWithChildren<{
  title: string;
  subtitle: string;
  onBack: () => void;
  refreshControl?: ScrollViewProps['refreshControl'];
}>) {
  const [fontsLoaded, fontError] = useFonts(referralFontAssets);
  return (
    <SafeAreaView
      style={styles.root}
      edges={['top', 'left', 'right', 'bottom']}
    >
      <View style={styles.header}>
        <IconButton accessibilityLabel="Back" icon="arrow-left" onPress={onBack} />
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
      </View>
      {fontsLoaded || fontError ? (
        <ScrollView
          showsVerticalScrollIndicator={false}
          refreshControl={refreshControl}
          contentContainerStyle={styles.content}
        >
          <Text style={styles.subtitle}>{subtitle}</Text>
          {children}
        </ScrollView>
      ) : (
        <ActivityIndicator
          style={styles.loader}
          color={referralColors.red}
          accessibilityLabel="Loading referral screen"
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: referralColors.white },
  header: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  content: {
    paddingHorizontal: referralLayout.inset,
    paddingBottom: 24,
    gap: referralLayout.sectionGap,
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
  },
  title: {
    flex: 1,
    fontWeight: fontWeight.bold,
    fontSize: typography.hero,
    color: referralColors.ink,
  },
  subtitle: {
    fontFamily: referralFonts.regular,
    marginBottom: spacing.xs,
    fontSize: typography.small,
    color: referralColors.muted,
  },
  loader: { flex: 1 },
});
