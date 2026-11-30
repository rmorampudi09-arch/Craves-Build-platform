import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import MaterialDesignIcons from '@react-native-vector-icons/material-design-icons';
import {colors, iconSize, radius, spacing} from '../../../design/tokens';
import {iosType, iosWeight} from '../../../design/iosType';
import {Button} from '../../../shared/components/Button';
import type {CustomerOrderStatus} from '../domain/customerOrderTypes';

const OTHER_STEPS = [
  {label: 'Chef accepted', icon: 'chef-hat'},
  {label: 'Ready for pickup', icon: 'shopping-outline'},
] as const;

function refundCopy(status: CustomerOrderStatus, total: string): {title: string; body: string} {
  if (status === 'REFUNDED') {
    return {title: 'Refunded', body: `${total} has gone back to the way you paid.`};
  }
  if (status === 'REFUND_FAILED') {
    return {title: 'Refund needs attention', body: 'Tap Help and we will sort it out.'};
  }
  return {title: 'Refund in progress', body: `${total} is going back to the way you paid.`};
}

/** Shown in place of the map when the chef did not answer in time. */
export function TimedOutPanel({
  status,
  total,
  onFindKitchen,
}: {
  status: CustomerOrderStatus;
  total: string;
  onFindKitchen: () => void;
}) {
  const refund = refundCopy(status, total);
  return (
    <View style={styles.panel}>
      <View accessible accessibilityLabel="Order progress: no answer from the chef" style={styles.steps}>
        <View style={styles.column}>
          <View style={[styles.line, styles.lineRight]} />
          <View style={[styles.circle, styles.circleFailed]}>
            <MaterialDesignIcons name="close" size={iconSize.xs} color={colors.white} />
          </View>
          <Text style={[iosType.footnote, iosWeight.semibold, styles.primary]}>No answer</Text>
        </View>
        {OTHER_STEPS.map((step, index) => (
          <View key={step.label} style={styles.column}>
            <View style={[styles.line, styles.lineLeft]} />
            {index === 0 ? <View style={[styles.line, styles.lineRight]} /> : null}
            <View style={styles.circle}>
              <MaterialDesignIcons name={step.icon} size={iconSize.xs} color={colors.textSecondary} />
            </View>
            <Text style={[iosType.footnote, styles.secondary]}>{step.label}</Text>
          </View>
        ))}
      </View>
      <View style={styles.divider} />
      <Text style={[iosType.headline, styles.primary]}>{refund.title}</Text>
      <Text style={[iosType.subheadline, styles.secondary]}>{refund.body}</Text>
      <Button label="Find another kitchen" onPress={onFindKitchen} style={styles.button} />
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    padding: spacing.md,
    gap: spacing.xxs,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
    backgroundColor: colors.white,
  },
  steps: {flexDirection: 'row'},
  column: {flex: 1, alignItems: 'center', gap: spacing.xs},
  line: {position: 'absolute', top: 17, height: 2, backgroundColor: colors.border},
  lineLeft: {left: 0, right: '50%'},
  lineRight: {left: '50%', right: 0},
  circle: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 18,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    backgroundColor: colors.white,
  },
  circleFailed: {borderColor: colors.error, backgroundColor: colors.error},
  divider: {height: StyleSheet.hairlineWidth, marginVertical: spacing.sm, backgroundColor: colors.borderStrong},
  primary: {color: colors.textPrimary},
  secondary: {color: colors.textSecondary},
  button: {marginTop: spacing.sm},
});
