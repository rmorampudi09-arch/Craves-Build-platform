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
import type {PlanRequest} from '../api/customPlanApi';
import {formatDeadline, lengthLabel, progressOf, requestStatusBadge} from '../domain/customPlanPresentation';

function Line({children, strong}: {children: string; strong?: boolean}) {
  return (
    <Text
      allowFontScaling={textDefaults.allowFontScaling}
      style={strong ? styles.strong : styles.secondary}>
      {children}
    </Text>
  );
}

export function PlanRequestCard({request, onView}: {request: PlanRequest; onView: () => void}) {
  const {accepted, total, needYou, earliestAnswerBy} = progressOf(request);
  const badge = requestStatusBadge(request);
  const chefs = new Set(request.meals.map(m => m.chefIdentityId)).size;
  const chefWord = chefs === 1 ? 'chef' : 'chefs';
  return (
    <View style={styles.card} testID={`plan-request-card-${request.id}`}>
      <View style={styles.titleRow}>
        <Text accessibilityRole="header" allowFontScaling={textDefaults.allowFontScaling} style={styles.title}>
          Your own plan
        </Text>
        <Badge label={badge.label} tone={badge.tone} />
      </View>
      <Line>{`${lengthLabel(request.billingPeriod)} · ${total} ${total === 1 ? 'meal' : 'meals'} a week · ${chefs} ${chefWord}`}</Line>
      <View
        accessibilityLabel={`${accepted} of ${total} ${total === 1 ? 'meal' : 'meals'} accepted`}
        accessibilityRole="progressbar"
        accessibilityValue={{min: 0, max: total, now: accepted}}
        style={styles.track}>
        <View style={[styles.fill, {width: `${total > 0 ? (accepted / total) * 100 : 0}%`}]} />
      </View>
      <Line>{`${accepted} of ${total} ${total === 1 ? 'meal' : 'meals'} accepted`}</Line>
      {needYou > 0 ? (
        <View style={styles.highlight}>
          <Line strong>{`${needYou} ${needYou === 1 ? 'chef needs' : 'chefs need'} your answer`}</Line>
          {earliestAnswerBy ? <Line>{`Answer by ${formatDeadline(earliestAnswerBy)}`}</Line> : null}
        </View>
      ) : null}
      {request.status === 'READY_TO_PAY' ? (
        <View style={styles.highlight}>
          <Line strong>All chefs accepted</Line>
          {request.payBy ? <Line>{`Pay by ${formatDeadline(request.payBy)}`}</Line> : null}
        </View>
      ) : null}
      <Button accessibilityLabel="View request" label="View request" onPress={onView} variant="outline" />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.xs,
    padding: spacing.md,
    borderRadius: radius.lg,
    borderWidth: borderWidth.standard,
    borderColor: colors.border,
    backgroundColor: colors.white,
  },
  titleRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs},
  title: {
    flexShrink: 1,
    color: colors.textPrimary,
    fontSize: typography.heading,
    fontWeight: fontWeight.bold,
  },
  secondary: {color: colors.textSecondary, fontSize: typography.small},
  strong: {color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.bold},
  track: {height: 6, borderRadius: radius.pill, backgroundColor: colors.surfaceMuted, overflow: 'hidden'},
  fill: {height: 6, borderRadius: radius.pill, backgroundColor: colors.success},
  highlight: {
    gap: 2,
    padding: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.cream,
  },
});
