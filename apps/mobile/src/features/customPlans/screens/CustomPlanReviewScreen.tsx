import React from 'react';
import {ScrollView, StyleSheet, Text, View} from 'react-native';
import {useQueryClient} from '@tanstack/react-query';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import type {CustomerMealPlanStackParamList} from '../../../app/navigation/types';
import {toAppApiError} from '../../../core/http/apiError';
import {
  colors,
  fontWeight,
  spacing,
  textDefaults,
  typography,
} from '../../../design/tokens';
import {Button, RecoverableErrorBanner, ScreenShell} from '../../../shared/components';
import {
  CardSection,
  InfoRow,
  MealPlanPageHeader,
} from '../../customerSubscription/components/MealPlanUi';
import {
  addressAreaLine,
  formatPlanPrice,
} from '../../customerSubscription/domain/mealPlanPresentation';
import {useCustomerAddressesQuery} from '../../customerAddresses/query/customerAddressQueries';
import {useSelectedDeliveryAddress} from '../../customerSubscription/state/MealPlanCheckoutContext';
import {customPlanApi} from '../api/customPlanApi';
import {
  PLAN_SLOTS,
  draftTotalPrice,
  draftWeeklyPrice,
  lengthLabel,
  mealSlotTitle,
} from '../domain/customPlanPresentation';
import {invalidateCustomPlanQueries, useCustomPlansConfig} from '../query/customPlanQueries';
import {useCustomPlanDraft} from '../state/CustomPlanDraftContext';

type Props = NativeStackScreenProps<CustomerMealPlanStackParamList, 'CustomPlanReview'>;

// Same one-liner as useSubscriptionCheckout.newIdempotencyKey (not exported there).
const newIdempotencyKey = () =>
  `mobile-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export function CustomPlanReviewScreen({navigation}: Props) {
  const {length, meals, clear, sendAttempt} = useCustomPlanDraft();
  const {address, loading: addressLoading, isError: addressError} = useSelectedDeliveryAddress();
  const addressesQuery = useCustomerAddressesQuery();
  const {config} = useCustomPlansConfig();
  const queryClient = useQueryClient();
  const [sending, setSending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const inFlight = React.useRef(false);

  const sorted = [...meals].sort(
    (a, b) =>
      a.isoDayOfWeek - b.isoDayOfWeek ||
      PLAN_SLOTS.indexOf(a.mealSlotCode) - PLAN_SLOTS.indexOf(b.mealSlotCode),
  );
  const chefCount = new Set(meals.map(m => m.chefIdentityId)).size;
  const chefWord = chefCount === 1 ? 'chef' : 'chefs';
  const hours = config?.chefAnswerHours ?? 24;
  const total = formatPlanPrice(draftTotalPrice(meals, length), 'INR');
  const sendLabel = `Send request to ${chefCount} ${chefWord}`;

  if (meals.length === 0) {
    return (
      <ScreenShell edges={['top']} keyboardAvoiding={false} scroll={false} testID="custom-plan-review">
        <MealPlanPageHeader title="Check your request" onBack={navigation.goBack} />
        <View style={styles.content}>
          <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.info}>
            Your plan is empty.
          </Text>
          <Button accessibilityLabel="Back to your plan" label="Back to your plan" onPress={navigation.goBack} />
        </View>
      </ScreenShell>
    );
  }

  const send = async () => {
    if (!address || inFlight.current) {
      return;
    }
    inFlight.current = true;
    setSending(true);
    setError(null);
    const body = {
      deliveryAddressId: address.id,
      billingPeriod: length,
      meals: sorted.map(m => ({
        isoDayOfWeek: m.isoDayOfWeek,
        mealSlotCode: m.mealSlotCode,
        chefIdentityId: m.chefIdentityId,
        menuItemId: m.menuItemId,
        quantity: m.quantity,
      })),
    };
    // The key lives with the draft: a retry of the same request replays it, a changed draft gets a new one.
    const fingerprint = JSON.stringify({length, addressId: address.id, meals: body.meals});
    if (sendAttempt.current?.fingerprint !== fingerprint) {
      sendAttempt.current = {fingerprint, key: newIdempotencyKey()};
    }
    try {
      const request = await customPlanApi.create(body, sendAttempt.current.key);
      clear();
      navigation.reset({
        index: 1,
        routes: [{name: 'MealPlans'}, {name: 'CustomPlanRequest', params: {requestId: request.id}}],
      });
    } catch (e) {
      setError(toAppApiError(e).message);
    } finally {
      // Also after a failure: a 409 means our view of the plan requests is stale.
      invalidateCustomPlanQueries(queryClient);
      inFlight.current = false;
      setSending(false);
    }
  };

  return (
    <ScreenShell edges={['top']} keyboardAvoiding={false} scroll={false} testID="custom-plan-review">
      <MealPlanPageHeader title="Check your request" onBack={navigation.goBack} />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <CardSection>
          <InfoRow first label="Length" value={`${lengthLabel(length)} · ${meals.length} ${meals.length === 1 ? 'meal' : 'meals'} a week`} />
          <InfoRow label="First meal" value="You pick the date when you pay" />
          <InfoRow
            action={
              addressError && !address
                ? {
                    label: 'Retry',
                    onPress: () => {
                      addressesQuery.refetch();
                    },
                  }
                : {label: 'Change', onPress: () => navigation.navigate('MealPlanAddress')}
            }
            label="Deliver to"
            value={
              address
                ? [address.addressLabel, addressAreaLine(address)].filter(Boolean).join(' · ')
                : addressLoading
                  ? 'Loading…'
                  : addressError
                    ? 'Your addresses could not be loaded.'
                    : 'Choose a delivery address'
            }
          />
        </CardSection>
        <CardSection title="Your week">
          {sorted.map(m => (
            <View key={`${m.isoDayOfWeek}-${m.mealSlotCode}`} style={styles.mealRow}>
              <View style={styles.mealText}>
                <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.mealTitle}>
                  {`${mealSlotTitle(m.isoDayOfWeek, m.mealSlotCode, 'short')} · ${m.itemName}`}
                </Text>
                {m.quantity > 1 ? (
                  <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.kitchen}>
                    {`× ${m.quantity}`}
                  </Text>
                ) : null}
                <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.kitchen}>
                  {m.kitchenName}
                </Text>
              </View>
              <Text
                accessibilityLabel={`${mealSlotTitle(m.isoDayOfWeek, m.mealSlotCode, 'long')} ${formatPlanPrice(m.unitPrice * m.quantity, 'INR')}`}
                allowFontScaling={textDefaults.allowFontScaling}
                style={styles.mealTitle}>
                {formatPlanPrice(m.unitPrice * m.quantity, 'INR')}
              </Text>
            </View>
          ))}
        </CardSection>
        <CardSection>
          <InfoRow first label="Meals per week" value={formatPlanPrice(draftWeeklyPrice(meals), 'INR')} />
          <InfoRow label={lengthLabel(length)} value={total} />
          <InfoRow label="Delivery" value="Included" />
          <InfoRow label="You pay later" value={total} />
        </CardSection>
        <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.info}>
          {`You do not pay now. ${chefCount} ${chefWord} ${chefCount === 1 ? 'gets' : 'get'} ${hours} hours to answer. You pay only after every chef accepts. If one chef says no, you can pick another chef once.`}
        </Text>
      </ScrollView>
      <View style={styles.footer}>
        {error ? <RecoverableErrorBanner message={error} /> : null}
        <Button
          accessibilityLabel={sendLabel}
          disabled={!address}
          label={sendLabel}
          loading={sending}
          onPress={send}
        />
      </View>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  content: {gap: spacing.sm, padding: spacing.md, paddingBottom: spacing.xl},
  mealRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xs},
  mealText: {flex: 1, minWidth: 0, gap: 2},
  mealTitle: {flexShrink: 1, color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.bold},
  kitchen: {flexShrink: 1, color: colors.textSecondary, fontSize: typography.small},
  info: {color: colors.textSecondary, fontSize: typography.small},
  footer: {padding: spacing.md, backgroundColor: colors.white},
});
