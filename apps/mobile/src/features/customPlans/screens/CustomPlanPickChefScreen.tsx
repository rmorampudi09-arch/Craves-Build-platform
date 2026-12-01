import React from 'react';
import {Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import type {CustomerMealPlanStackParamList} from '../../../app/navigation/types';
import {toAppApiError} from '../../../core/http/apiError';
import {
  borderWidth,
  colors,
  fontWeight,
  radius,
  spacing,
  textDefaults,
  touchTarget,
  typography,
} from '../../../design/tokens';
import {Button, ListSkeleton, RecoverableErrorBanner, ScreenShell} from '../../../shared/components';
import {customerAddressLabel} from '../../customerAddresses/domain/customerAddressContract';
import {useCustomerAddressesQuery} from '../../customerAddresses/query/customerAddressQueries';
import {MealPlanPageHeader} from '../../customerSubscription/components/MealPlanUi';
import {useSelectedDeliveryAddress} from '../../customerSubscription/state/MealPlanCheckoutContext';
import type {PlanSlot} from '../api/customPlanApi';
import {
  PLAN_SLOTS,
  dayName,
  distanceLabel,
  slotName,
} from '../domain/customPlanPresentation';
import {useEligibleChefsQuery, usePlanRequestQuery} from '../query/customPlanQueries';
import {useCustomPlanDraft} from '../state/CustomPlanDraftContext';

type Props = NativeStackScreenProps<CustomerMealPlanStackParamList, 'CustomPlanPickChef'>;

export function CustomPlanPickChefScreen({navigation, route}: Props) {
  const {isoDayOfWeek, replace} = route.params;
  const {meals} = useCustomPlanDraft();
  const {address: selected, addresses, loading: addressLoading, isError: addressError} =
    useSelectedDeliveryAddress();
  const addressesQuery = useCustomerAddressesQuery();
  // Replace mode: the chefs are those near the request's own address, not the one selected now.
  const requestQuery = usePlanRequestQuery(replace?.requestId);
  const requestAddressId = requestQuery.data?.deliveryAddressId ?? null;
  const address = replace
    ? (addresses.find(a => a.id === requestAddressId) ?? null)
    : selected;
  const addressId = replace ? requestAddressId : (selected?.id ?? null);
  // Replace mode: the slot is fixed and the draft is never read for it.
  const used = replace
    ? []
    : meals.filter(m => m.isoDayOfWeek === isoDayOfWeek).map(m => m.mealSlotCode);
  const [picked, setPicked] = React.useState<PlanSlot | null>(null);
  const slot: PlanSlot =
    replace?.mealSlotCode ?? picked ?? PLAN_SLOTS.find(s => !used.includes(s)) ?? PLAN_SLOTS[0];
  const chefs = useEligibleChefsQuery(
    addressId ? {addressId, isoDayOfWeek, mealSlotCode: slot} : null,
  );
  const day = dayName(isoDayOfWeek, 'long');
  const addressText = address
    ? [customerAddressLabel(address), address.areaName].filter(Boolean).join(', ')
    : '';
  const nearText = addressText ? `near ${addressText}` : 'near your delivery address';
  const loadingAddress = replace ? requestQuery.isLoading : addressLoading;
  const loadError = replace ? requestQuery.isError : addressError && !selected;
  const retryAddress = () => {
    if (replace) {
      requestQuery.refetch();
    } else {
      addressesQuery.refetch();
    }
  };

  return (
    <ScreenShell edges={['top', 'bottom']} keyboardAvoiding={false} scroll={false} testID="custom-plan-pick-chef">
      <MealPlanPageHeader title={day} onBack={navigation.goBack} />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {replace ? null : (
          <View style={styles.block}>
            <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.label}>
              Which meal
            </Text>
            <View accessibilityRole="radiogroup" style={styles.slots}>
              {PLAN_SLOTS.map(s => {
                const disabled = used.includes(s);
                const checked = s === slot;
                return (
                  <Pressable
                    key={s}
                    accessibilityLabel={slotName(s)}
                    accessibilityRole="radio"
                    accessibilityState={{checked, disabled}}
                    disabled={disabled}
                    onPress={() => setPicked(s)}
                    style={[styles.slot, checked && styles.slotOn, disabled && styles.dim]}>
                    <Text
                      allowFontScaling={textDefaults.allowFontScaling}
                      style={[styles.slotText, checked && styles.slotTextOn]}>
                      {slotName(s)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}
        {loadingAddress ? (
          <ListSkeleton count={3} />
        ) : loadError ? (
          <RecoverableErrorBanner
            message="Your delivery address could not be loaded. Check your connection and try again."
            onRetry={retryAddress}
          />
        ) : addressId ? (
          <View style={styles.block}>
            <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.label}>
              Choose a chef
            </Text>
            <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.helper}>
              {`Chefs ${nearText} who cook ${slotName(slot).toLowerCase()} on ${day}s.`}
            </Text>
            {chefs.isLoading ? (
              <ListSkeleton count={3} />
            ) : chefs.isError ? (
              <RecoverableErrorBanner
                message={toAppApiError(chefs.error).message}
                onRetry={() => chefs.refetch()}
              />
            ) : (chefs.data ?? []).length === 0 ? (
              <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.helper}>
                No chef near you cooks this meal on this day yet.
              </Text>
            ) : (
              chefs.data!.map(chef => {
                const sub = chef.full
                  ? `Full on ${day} ${slotName(slot).toLowerCase()}`
                  : distanceLabel(chef.distanceMeters);
                return (
                  <Pressable
                    key={chef.chefIdentityId}
                    accessibilityLabel={`${chef.kitchenName}, ${sub}`}
                    accessibilityRole="button"
                    accessibilityState={{disabled: chef.full}}
                    disabled={chef.full}
                    onPress={() =>
                      navigation.navigate('CustomPlanPickDish', {
                        isoDayOfWeek,
                        mealSlotCode: slot,
                        chefIdentityId: chef.chefIdentityId,
                        kitchenId: chef.kitchenId,
                        kitchenName: chef.kitchenName,
                        blockedMenuItemIds: chef.blockedMenuItemIds,
                        ...(replace ? {replace: {requestId: replace.requestId, mealId: replace.mealId}} : {}),
                      })
                    }
                    style={[styles.chef, chef.full && styles.dim]}>
                    <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.chefName}>
                      {chef.kitchenName}
                    </Text>
                    <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.helper}>
                      {sub}
                    </Text>
                  </Pressable>
                );
              })
            )}
          </View>
        ) : (
          <View style={styles.block}>
            <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.helper}>
              Choose a delivery address first.
            </Text>
            <Button
              accessibilityLabel="Choose address"
              label="Choose address"
              onPress={() => navigation.navigate('MealPlanAddress')}
            />
          </View>
        )}
        <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.helper}>
          You can pick a different chef for every day. Each chef must accept their own meals.
        </Text>
      </ScrollView>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  content: {gap: spacing.md, padding: spacing.md, paddingBottom: spacing.xl},
  block: {gap: spacing.xs},
  label: {color: colors.textPrimary, fontSize: typography.small, fontWeight: fontWeight.bold},
  helper: {color: colors.textSecondary, fontSize: typography.small},
  slots: {flexDirection: 'row', gap: spacing.xs},
  slot: {
    flex: 1,
    minHeight: touchTarget.minimum,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.lg,
    borderWidth: borderWidth.standard,
    borderColor: colors.border,
    backgroundColor: colors.white,
  },
  slotOn: {borderColor: colors.flameRed, backgroundColor: colors.cream},
  slotText: {color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.bold},
  slotTextOn: {color: colors.flameRed},
  chef: {
    minHeight: touchTarget.minimum,
    gap: 2,
    padding: spacing.sm,
    borderRadius: radius.lg,
    borderWidth: borderWidth.standard,
    borderColor: colors.border,
    backgroundColor: colors.white,
  },
  chefName: {color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.bold},
  dim: {opacity: 0.5},
});
