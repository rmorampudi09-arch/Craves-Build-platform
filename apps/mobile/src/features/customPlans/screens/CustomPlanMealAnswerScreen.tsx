import React from 'react';
import {Alert, ScrollView, StyleSheet, Text, View} from 'react-native';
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
  InfoRow,
  MealPlanPageHeader,
} from '../../customerSubscription/components/MealPlanUi';
import {formatPlanPrice} from '../../customerSubscription/domain/mealPlanPresentation';
import type {PlanRequest, PlanRequestMeal} from '../api/customPlanApi';
import {dayName, formatDeadline, mealSlotTitle, swapPreview} from '../domain/customPlanPresentation';
import {usePlanRequestActions, usePlanRequestQuery} from '../query/customPlanQueries';

type Props = NativeStackScreenProps<CustomerMealPlanStackParamList, 'CustomPlanMealAnswer'>;

const NO_LONGER = 'This meal no longer needs your answer.';

function Line({text, style}: {text: string; style: object}) {
  return (
    <Text allowFontScaling={textDefaults.allowFontScaling} style={style}>
      {text}
    </Text>
  );
}

function MealCard({title, lines}: {title: string; lines: string[]}) {
  return (
    <View style={styles.card}>
      <Line style={styles.cardTitle} text={title} />
      {lines.map((line, i) => (
        <Line key={`${i}-${line}`} style={i === 0 ? styles.rowTitle : styles.secondary} text={line} />
      ))}
    </View>
  );
}

export function CustomPlanMealAnswerScreen({navigation, route}: Props) {
  const {requestId, mealId} = route.params;
  const query = usePlanRequestQuery(requestId);
  const {cancel, answerSuggestion, pending} = usePlanRequestActions(requestId);
  const [error, setError] = React.useState<string | null>(null);
  const {refetch} = query;
  useFocusEffect(
    React.useCallback(() => {
      refetch();
    }, [refetch]),
  );

  const request: PlanRequest | undefined = query.data;
  const meal: PlanRequestMeal | undefined = request?.meals.find(m => m.id === mealId);
  const backToRequest = () => navigation.popTo('CustomPlanRequest', {requestId});

  if (!request) {
    return (
      <ScreenShell edges={['top']} keyboardAvoiding={false} scroll={false} testID="custom-plan-meal-answer">
        <MealPlanPageHeader title="Your request" onBack={navigation.goBack} />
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

  const sug = meal?.suggestion ?? null;
  const swap = meal && sug?.kind === 'SWAP' ? swapPreview(request, meal) : null;
  const rejected = request.status === 'WAITING' && meal?.status === 'REJECTED';
  const suggested =
    request.status === 'WAITING' &&
    meal?.status === 'SUGGESTED' &&
    sug?.status === 'WAITING_CUSTOMER' &&
    (sug.kind !== 'SWAP' || swap !== null);

  if (!meal || !(rejected || suggested)) {
    return (
      <ScreenShell edges={['top']} keyboardAvoiding={false} scroll={false} testID="custom-plan-meal-answer">
        <MealPlanPageHeader title="Your request" onBack={navigation.goBack} />
        <View style={styles.content}>
          <Line style={styles.secondary} text={NO_LONGER} />
          <Button accessibilityLabel="Back to your request" label="Back to your request" onPress={backToRequest} />
        </View>
      </ScreenShell>
    );
  }

  const slotTitle = mealSlotTitle(meal.isoDayOfWeek, meal.mealSlotCode, 'long');
  const longDay = dayName(meal.isoDayOfWeek, 'long');
  const currency = request.currency;
  const money = (amount: number | string) => formatPlanPrice(amount, currency);

  const run = async (act: () => Promise<void>) => {
    setError(null);
    try {
      await act();
      backToRequest();
    } catch (e) {
      const failure = toAppApiError(e);
      setError(failure.message);
      if (failure.status === 409) {
        refetch();
      }
    }
  };
  const answer = (value: 'ACCEPT' | 'DECLINE') => run(() => answerSuggestion(meal.id, value));
  const chooseAnotherChef = () =>
    navigation.navigate('CustomPlanPickChef', {
      isoDayOfWeek: meal.isoDayOfWeek,
      replace: {requestId, mealId: meal.id, mealSlotCode: meal.mealSlotCode},
    });
  const askCancel = () =>
    Alert.alert('Cancel this request?', 'All chefs will be told. You can build a new plan any time.', [
      {text: 'Keep it', style: 'cancel'},
      {
        text: 'Cancel request',
        style: 'destructive',
        onPress: () => {
          run(cancel);
        },
      },
    ]);

  const tag = meal.answerBy ? (
    <Badge label={`Answer by ${formatDeadline(meal.answerBy)}`} tone="warning" />
  ) : null;
  const cancelButton = (
    <Button
      accessibilityLabel="Cancel whole request"
      disabled={pending}
      label="Cancel whole request"
      onPress={askCancel}
      variant="ghost"
    />
  );
  // After one replacement a second rejection ends the request, so the server offers no second pick.
  const anotherChefButton = (label: string, primary: boolean) =>
    meal.replacementUsed ? null : (
      <Button
        accessibilityLabel={label}
        disabled={pending}
        label={label}
        onPress={chooseAnotherChef}
        variant={primary ? 'primary' : 'outline'}
      />
    );

  let title = slotTitle;
  let body: React.ReactNode;
  if (rejected) {
    const others = request.meals.length - 1;
    body = (
      <>
        <View style={styles.errorBox}>
          <Line style={styles.errorText} text={`${meal.kitchenName} cannot take this meal.`} />
        </View>
        <CardSection>
          <View style={styles.mealRow}>
            <View style={styles.rowText}>
              <Line style={styles.rowTitle} text={meal.itemName} />
              <Line style={styles.secondary} text={meal.kitchenName} />
            </View>
            <Badge label="Said no" tone="error" />
          </View>
        </CardSection>
        <Line style={styles.heading} text="Pick another chef for this meal" />
        <Line
          style={styles.secondary}
          text={`You can replace the chef once. Your ${others} other ${others === 1 ? 'meal' : 'meals'} stay as they are while you choose.`}
        />
        {meal.answerBy ? (
          <Line
            style={styles.secondary}
            text={`If you do not choose by ${formatDeadline(meal.answerBy)}, the whole request is cancelled and all chefs are told.`}
          />
        ) : null}
      </>
    );
  } else if (swap && sug) {
    title = 'Swap days?';
    const other = swap.now[1];
    const newDish = sug.menuItemId !== null && sug.menuItemId !== meal.menuItemId;
    const offeredDish = sug.itemName ?? meal.itemName;
    const unit = Number(meal.unitPrice);
    const offeredUnit = sug.unitPrice === null ? unit : Number(sug.unitPrice);
    body = (
      <>
        <Line style={styles.heading} text={`${meal.kitchenName} cannot cook on ${longDay}`} />
        <Line style={styles.secondary} text={`They ask to cook on ${swap.after[0].slot} instead.`} />
        <View style={styles.cards}>
          <MealCard
            lines={swap.now.flatMap(m => [
              mealSlotTitle(m.isoDayOfWeek, m.mealSlotCode, 'long'),
              m.itemName,
              m.kitchenName,
            ])}
            title="Your plan now"
          />
          <MealCard
            lines={swap.after.flatMap((a, i) => [
              a.slot,
              i === 0 ? offeredDish : a.meal.itemName,
              a.meal.kitchenName,
            ])}
            title="After swap"
          />
        </View>
        <View style={styles.infoBox}>
          <Line
            style={styles.secondary}
            text={
              newDish
                ? `${meal.kitchenName} also changes the dish to ${offeredDish}. If you agree, we ask ${other.kitchenName} to move. If they say no, your plan stays as it is and ${meal.kitchenName} must accept ${longDay} or say no.`
                : `Same dishes, same price. If you agree, we ask ${other.kitchenName} to move. If they say no, your plan stays as it is and ${meal.kitchenName} must accept ${longDay} or say no.`
            }
          />
        </View>
        {newDish && offeredUnit !== unit ? (
          <CardSection>
            <InfoRow first label="Plan price now" value={`${money(request.weeklyPrice)} a week`} />
            <InfoRow
              label={`With ${offeredDish}`}
              value={`${money(Number(request.weeklyPrice) + (offeredUnit - unit) * meal.quantity)} a week`}
            />
          </CardSection>
        ) : null}
      </>
    );
  } else if (sug) {
    const offeredDish = sug.itemName ?? meal.itemName;
    const slotChanged =
      (sug.isoDayOfWeek !== null && sug.isoDayOfWeek !== meal.isoDayOfWeek) ||
      (sug.mealSlotCode !== null && sug.mealSlotCode !== meal.mealSlotCode);
    const newSlot = mealSlotTitle(
      sug.isoDayOfWeek ?? meal.isoDayOfWeek,
      sug.mealSlotCode ?? meal.mealSlotCode,
      'long',
    );
    const unit = Number(meal.unitPrice);
    const offeredUnit = sug.unitPrice === null ? unit : Number(sug.unitPrice);
    const priceChanged = offeredUnit !== unit;
    body = (
      <>
        <Line style={styles.heading} text={`${meal.kitchenName} suggests a change`} />
        {sug.note ? <Line style={styles.secondary} text={`"${sug.note}"`} /> : null}
        <View style={styles.cards}>
          <MealCard
            lines={[
              meal.itemName,
              ...(slotChanged ? [slotTitle] : []),
              money(unit * meal.quantity),
            ]}
            title="You asked"
          />
          <MealCard
            lines={[
              offeredDish,
              ...(slotChanged ? [newSlot] : []),
              money(offeredUnit * meal.quantity),
            ]}
            title="Chef offers"
          />
        </View>
        {priceChanged ? (
          <CardSection>
            <InfoRow first label="Plan price now" value={`${money(request.weeklyPrice)} a week`} />
            <InfoRow
              label={`With ${offeredDish}`}
              value={`${money(Number(request.weeklyPrice) + (offeredUnit - unit) * meal.quantity)} a week`}
            />
          </CardSection>
        ) : null}
      </>
    );
  }

  const acceptLabel =
    sug?.itemName ? `Accept ${sug.itemName}` : `Accept ${mealSlotTitle(sug?.isoDayOfWeek ?? meal.isoDayOfWeek, sug?.mealSlotCode ?? meal.mealSlotCode, 'long')}`;

  return (
    <ScreenShell edges={['top']} keyboardAvoiding={false} scroll={false} testID="custom-plan-meal-answer">
      <MealPlanPageHeader title={title} onBack={navigation.goBack} />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {tag}
        {body}
        {error ? <RecoverableErrorBanner message={error} /> : null}
        {rejected ? (
          <>
            {anotherChefButton('Choose another chef', true)}
            {cancelButton}
          </>
        ) : swap ? (
          <>
            <Button
              accessibilityLabel={`Agree and ask ${swap.now[1].kitchenName}`}
              disabled={pending}
              label={`Agree and ask ${swap.now[1].kitchenName}`}
              loading={pending}
              onPress={() => {
                answer('ACCEPT');
              }}
            />
            <Button
              accessibilityLabel="Keep my plan as it is"
              disabled={pending}
              label="Keep my plan as it is"
              onPress={() => {
                answer('DECLINE');
              }}
              variant="outline"
            />
          </>
        ) : (
          <>
            <Button
              accessibilityLabel={acceptLabel}
              disabled={pending}
              label={acceptLabel}
              loading={pending}
              onPress={() => {
                answer('ACCEPT');
              }}
            />
            {anotherChefButton(`Choose another chef for ${longDay}`, false)}
            {cancelButton}
          </>
        )}
      </ScrollView>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  content: {gap: spacing.sm, padding: spacing.md, paddingBottom: spacing.xl},
  cards: {flexDirection: 'row', gap: spacing.sm},
  card: {
    flex: 1,
    minWidth: 0,
    gap: 2,
    padding: spacing.sm,
    borderRadius: radius.lg,
    backgroundColor: colors.cream,
  },
  cardTitle: {color: colors.textSecondary, fontSize: typography.small, fontWeight: fontWeight.bold},
  heading: {color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.bold},
  mealRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xs},
  rowText: {flex: 1, minWidth: 0, gap: 2},
  rowTitle: {color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.bold},
  secondary: {color: colors.textSecondary, fontSize: typography.small},
  errorBox: {padding: spacing.md, borderRadius: radius.lg, backgroundColor: colors.errorSoft},
  errorText: {color: colors.error, fontSize: typography.body, fontWeight: fontWeight.bold},
  infoBox: {padding: spacing.md, borderRadius: radius.lg, backgroundColor: colors.cream},
});
