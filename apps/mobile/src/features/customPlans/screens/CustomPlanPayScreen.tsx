import React from 'react';
import {ScrollView, StyleSheet, Text, View} from 'react-native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import type {CustomerMealPlanStackParamList} from '../../../app/navigation/types';
import {
  colors,
  fontWeight,
  radius,
  spacing,
  textDefaults,
  typography,
} from '../../../design/tokens';
import {
  Badge,
  Button,
  ListSkeleton,
  RecoverableErrorBanner,
  ScreenShell,
} from '../../../shared/components';
import {
  CardSection,
  InfoRow,
  MealPlanPageHeader,
} from '../../customerSubscription/components/MealPlanUi';
import {formatPlanPrice} from '../../customerSubscription/domain/mealPlanPresentation';
import {CUSTOM_PLAN_PAYMENT_AVAILABLE} from '../api/customPlanApi';
import {
  PLAN_SLOTS,
  formatDeadline,
  lengthLabel,
  mealSlotTitle,
} from '../domain/customPlanPresentation';
import {usePlanRequestQuery} from '../query/customPlanQueries';

type Props = NativeStackScreenProps<CustomerMealPlanStackParamList, 'CustomPlanPay'>;

function Line({text, style}: {text: string; style: object}) {
  return (
    <Text allowFontScaling={textDefaults.allowFontScaling} style={style}>
      {text}
    </Text>
  );
}

export function CustomPlanPayScreen({navigation, route}: Props) {
  const {requestId} = route.params;
  const query = usePlanRequestQuery(requestId);
  const request = query.data;
  const header = <MealPlanPageHeader title="Ready to start" onBack={navigation.goBack} />;

  if (!request) {
    return (
      <ScreenShell edges={['top']} keyboardAvoiding={false} scroll={false} testID="custom-plan-pay">
        {header}
        <View style={styles.content}>
          {query.isError ? (
            <RecoverableErrorBanner
              message="Your request could not be loaded. Check your connection and try again."
              onRetry={() => {
                query.refetch();
              }}
            />
          ) : (
            <ListSkeleton count={2} />
          )}
        </View>
      </ScreenShell>
    );
  }

  if (request.status !== 'READY_TO_PAY') {
    return (
      <ScreenShell edges={['top']} keyboardAvoiding={false} scroll={false} testID="custom-plan-pay">
        {header}
        <View style={styles.content}>
          <Line style={styles.secondary} text="This request is not ready to pay." />
          <Button
            accessibilityLabel="Back to your request"
            label="Back to your request"
            onPress={() => navigation.popTo('CustomPlanRequest', {requestId})}
          />
        </View>
      </ScreenShell>
    );
  }

  const money = (amount: number | string) => formatPlanPrice(amount, request.currency);
  const meals = [...request.meals].sort(
    (a, b) =>
      a.isoDayOfWeek - b.isoDayOfWeek ||
      PLAN_SLOTS.indexOf(a.mealSlotCode) - PLAN_SLOTS.indexOf(b.mealSlotCode),
  );
  const chefCount = new Set(meals.map(m => m.chefIdentityId)).size;

  return (
    <ScreenShell edges={['top']} keyboardAvoiding={false} scroll={false} testID="custom-plan-pay">
      {header}
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.successBox}>
          <Line
            style={styles.successText}
            text={chefCount === 1 ? 'Your chef accepted your plan' : `All ${chefCount} chefs accepted your plan`}
          />
        </View>
        <CardSection title="Your week">
          {meals.map(m => (
            <View key={m.id} style={styles.mealRow}>
              <View style={styles.rowText}>
                <Line
                  style={styles.rowTitle}
                  text={`${mealSlotTitle(m.isoDayOfWeek, m.mealSlotCode, 'short')} · ${m.itemName}`}
                />
                {m.quantity > 1 ? <Line style={styles.secondary} text={`× ${m.quantity}`} /> : null}
                <Line style={styles.secondary} text={m.kitchenName} />
              </View>
              <Text
                accessibilityLabel={`${mealSlotTitle(m.isoDayOfWeek, m.mealSlotCode, 'long')} ${money(Number(m.unitPrice) * m.quantity)}`}
                allowFontScaling={textDefaults.allowFontScaling}
                style={styles.rowTitle}>
                {money(Number(m.unitPrice) * m.quantity)}
              </Text>
            </View>
          ))}
        </CardSection>
        <CardSection>
          <InfoRow first label="Meals per week" value={money(request.weeklyPrice)} />
          <InfoRow label={lengthLabel(request.billingPeriod)} value={money(request.totalPrice)} />
          <InfoRow label="Delivery" value="Included" />
          <InfoRow label="To pay" value={money(request.totalPrice)} />
        </CardSection>
        {request.payBy ? (
          <Badge label={`Pay by ${formatDeadline(request.payBy)} or the request ends`} tone="warning" />
        ) : null}
        {CUSTOM_PLAN_PAYMENT_AVAILABLE ? null : (
          <View style={styles.infoBox}>
            <Line
              style={styles.secondary}
              text="Payment for your own plan is not open yet. Your chefs have accepted; nothing more is needed from you now."
            />
          </View>
        )}
      </ScrollView>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  content: {gap: spacing.sm, padding: spacing.md, paddingBottom: spacing.xl},
  mealRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xs},
  rowText: {flex: 1, minWidth: 0, gap: 2},
  rowTitle: {flexShrink: 1, color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.bold},
  secondary: {color: colors.textSecondary, fontSize: typography.small},
  successBox: {padding: spacing.md, borderRadius: radius.lg, backgroundColor: colors.successSoft},
  successText: {color: colors.successText, fontSize: typography.body, fontWeight: fontWeight.bold},
  infoBox: {padding: spacing.md, borderRadius: radius.lg, backgroundColor: colors.cream},
});
