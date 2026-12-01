import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {
  borderWidth,
  colors,
  fontWeight,
  radius,
  spacing,
  textDefaults,
  typography,
} from '../../../design/tokens';
import {Badge, Button} from '../../../shared/components';

export function MakeYourOwnPlanCard({
  onStart,
  startLabel = 'Start',
}: {
  onStart: () => void;
  startLabel?: string;
}) {
  return (
    <View style={styles.card} testID="make-your-own-plan-card">
      <View style={styles.titleRow}>
        <Badge label="New" tone="error" />
        <Text accessibilityRole="header" allowFontScaling={textDefaults.allowFontScaling} style={styles.title}>
          Make your own plan
        </Text>
      </View>
      <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.body}>
        Pick a chef and a dish for each day, Monday to Saturday. Chefs accept, then you pay.
      </Text>
      <Button
        accessibilityLabel={startLabel === 'Start' ? 'Start making your own plan' : startLabel}
        label={startLabel}
        onPress={onStart}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.xs,
    padding: spacing.md,
    borderRadius: radius.lg,
    borderWidth: borderWidth.standard,
    // flameRedSoft is a strong red despite its name: grey text on it was unreadable on a phone.
    borderColor: colors.errorSoft,
    backgroundColor: colors.errorSoft,
  },
  titleRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  title: {
    flex: 1,
    color: colors.textPrimary,
    fontSize: typography.heading,
    fontWeight: fontWeight.bold,
  },
  body: {color: colors.textSecondary, fontSize: typography.small, marginBottom: spacing.xs},
});
