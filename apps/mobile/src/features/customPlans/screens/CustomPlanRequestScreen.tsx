import React from 'react';
import {Alert, RefreshControl, ScrollView, StyleSheet, Text, View} from 'react-native';
import {useFocusEffect} from '@react-navigation/native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import type {CustomerMealPlanStackParamList} from '../../../app/navigation/types';
import {toAppApiError} from '../../../core/http/apiError';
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
  MealPlanPageHeader,
  MealPlanPhoto,
} from '../../customerSubscription/components/MealPlanUi';
import type {PlanRequestMeal} from '../api/customPlanApi';
import {
  PLAN_SLOTS,
  formatDeadline,
  mealSlotTitle,
  mealStatusBadge,
  needsCustomerAnswer,
  requestClosedText,
  requestStatusBadge,
} from '../domain/customPlanPresentation';
import {usePlanRequestActions, usePlanRequestQuery} from '../query/customPlanQueries';

type Props = NativeStackScreenProps<CustomerMealPlanStackParamList, 'CustomPlanRequest'>;

const OPEN = ['WAITING', 'READY_TO_PAY'];

function answerLine(meal: PlanRequestMeal): string {
  if (meal.status === 'REJECTED') {
    return `${meal.kitchenName} cannot take this meal`;
  }
  switch (meal.suggestion?.kind) {
    case 'DISH':
      return `${meal.kitchenName} suggests another dish`;
    case 'SWAP':
      return `${meal.kitchenName} asks to swap days`;
    default:
      return `${meal.kitchenName} suggests another day or time`;
  }
}

const byDaySlot = (a: PlanRequestMeal, b: PlanRequestMeal) =>
  a.isoDayOfWeek - b.isoDayOfWeek ||
  PLAN_SLOTS.indexOf(a.mealSlotCode) - PLAN_SLOTS.indexOf(b.mealSlotCode);

export function CustomPlanRequestScreen({navigation, route}: Props) {
  const {requestId} = route.params;
  const query = usePlanRequestQuery(requestId);
  const {cancel, pending} = usePlanRequestActions(requestId);
  const [error, setError] = React.useState<string | null>(null);
  const {refetch} = query;
  // The spinner is for a pull the user made, not for the refetch on every focus.
  const [pulling, setPulling] = React.useState(false);
  useFocusEffect(
    React.useCallback(() => {
      refetch();
    }, [refetch]),
  );

  const request = query.data;
  const header = <MealPlanPageHeader title="Your request" onBack={navigation.goBack} />;
  if (!request) {
    return (
      <ScreenShell edges={['top']} keyboardAvoiding={false} scroll={false} testID="custom-plan-request">
        {header}
        <View style={styles.content}>
          {query.isError ? (
            <RecoverableErrorBanner
              message="Your request could not be loaded. Check your connection and try again."
              onRetry={() => {
                refetch();
              }}
            />
          ) : (
            <ListSkeleton count={2} />
          )}
        </View>
      </ScreenShell>
    );
  }

  const open = OPEN.includes(request.status);
  const badge = requestStatusBadge(request);
  const meals = [...request.meals].sort(byDaySlot);
  // Only a waiting request takes answers; the server refuses them on any other.
  const toAnswer = request.status === 'WAITING' ? meals.filter(needsCustomerAnswer) : [];
  const others = meals.filter(m => !toAnswer.includes(m));
  const nowMs = Date.now();
  const sentLine =
    request.status === 'WAITING'
      ? `Sent ${formatDeadline(request.createdAt)}. You pay after all chefs accept.`
      : request.status === 'READY_TO_PAY'
        ? request.payBy
          ? `All chefs accepted. Pay by ${formatDeadline(request.payBy)}.`
          : 'All chefs accepted.'
        : request.status === 'STARTED'
          ? 'Your plan has started.'
          : requestClosedText(request.closeReason);

  const askCancel = () =>
    Alert.alert('Cancel this request?', 'All chefs will be told. You can build a new plan any time.', [
      {text: 'Keep it', style: 'cancel'},
      {
        text: 'Cancel request',
        style: 'destructive',
        onPress: () => {
          setError(null);
          cancel().catch(e => setError(toAppApiError(e).message));
        },
      },
    ]);

  return (
    <ScreenShell edges={['top']} keyboardAvoiding={false} scroll={false} testID="custom-plan-request">
      {header}
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            onRefresh={() => {
              setPulling(true);
              Promise.resolve(refetch()).finally(() => setPulling(false));
            }}
            refreshing={pulling}
          />
        }
        showsVerticalScrollIndicator={false}>
        <View style={styles.statusBox}>
          <Badge label={badge.label} tone={badge.tone} />
          <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.secondary}>
            {sentLine}
          </Text>
        </View>
        {toAnswer.length > 0 ? (
          <CardSection title="Needs your answer">
            {toAnswer.map(m => {
              const title = mealSlotTitle(m.isoDayOfWeek, m.mealSlotCode, 'long');
              return (
                <View key={m.id} style={styles.row}>
                  <View style={styles.rowText}>
                    <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.rowTitle}>
                      {title}
                    </Text>
                    <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.secondary}>
                      {answerLine(m)}
                    </Text>
                    {m.answerBy ? (
                      <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.secondary}>
                        {`Answer by ${formatDeadline(m.answerBy)}`}
                      </Text>
                    ) : null}
                  </View>
                  <Button
                    accessibilityLabel={`See ${title}`}
                    label="See"
                    onPress={() =>
                      navigation.navigate('CustomPlanMealAnswer', {requestId, mealId: m.id})
                    }
                    variant="outline"
                  />
                </View>
              );
            })}
          </CardSection>
        ) : null}
        {others.length > 0 ? (
          <CardSection title={toAnswer.length > 0 ? 'Other meals' : 'All meals'}>
            {others.map(m => {
              const status = mealStatusBadge(m, nowMs, request.status === 'WAITING');
              return (
                <View key={m.id} style={styles.row}>
                  <MealPlanPhoto size={56} uri={null} />
                  <View style={styles.rowText}>
                    <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.rowTitle}>
                      {mealSlotTitle(m.isoDayOfWeek, m.mealSlotCode, 'short')}
                    </Text>
                    <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.secondary}>
                      {m.itemName}
                    </Text>
                    <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.secondary}>
                      {m.kitchenName}
                    </Text>
                  </View>
                  <Badge label={status.label} tone={status.tone} />
                </View>
              );
            })}
          </CardSection>
        ) : null}
        {error ? <RecoverableErrorBanner message={error} /> : null}
        {request.status === 'READY_TO_PAY' ? (
          <Button
            accessibilityLabel="Pick a date and pay"
            label="Pick a date and pay"
            onPress={() => navigation.navigate('CustomPlanPay', {requestId})}
          />
        ) : null}
        {open ? (
          <Button
            accessibilityLabel="Cancel request"
            disabled={pending}
            label="Cancel request"
            loading={pending}
            onPress={askCancel}
            variant="ghost"
          />
        ) : request.status !== 'STARTED' ? (
          <Button
            accessibilityLabel="Build a new plan"
            label="Build a new plan"
            onPress={() => navigation.navigate('CustomPlanBuilder')}
          />
        ) : null}
      </ScrollView>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  content: {gap: spacing.sm, padding: spacing.md, paddingBottom: spacing.xl},
  statusBox: {gap: spacing.xs, padding: spacing.md, borderRadius: radius.lg, backgroundColor: colors.cream},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xs},
  rowText: {flex: 1, minWidth: 0, gap: 2},
  rowTitle: {color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.bold},
  secondary: {color: colors.textSecondary, fontSize: typography.small},
});
