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
import {
  FoodTypePill,
  MealPlanPageHeader,
  MealPlanPhoto,
} from '../../customerSubscription/components/MealPlanUi';
import {formatPlanPrice} from '../../customerSubscription/domain/mealPlanPresentation';
import {useCustomerKitchenProfileQuery} from '../../kitchenProfile/query/kitchenProfileQueries';
import {resolveApiImageUrl} from '../../mealPlans/domain/resolveApiImageUrl';
import {mealSlotTitle} from '../domain/customPlanPresentation';
import {usePlanRequestActions, usePlanRequestQuery} from '../query/customPlanQueries';
import {useCustomPlanDraft} from '../state/CustomPlanDraftContext';

type Props = NativeStackScreenProps<CustomerMealPlanStackParamList, 'CustomPlanPickDish'>;

const MAX_QUANTITY = 20;

export function CustomPlanPickDishScreen({navigation, route}: Props) {
  const {isoDayOfWeek, mealSlotCode, chefIdentityId, kitchenId, kitchenName, blockedMenuItemIds, replace} =
    route.params;
  const {putMeal} = useCustomPlanDraft();
  const {replaceChef, pending} = usePlanRequestActions(replace?.requestId ?? '');
  const profile = useCustomerKitchenProfileQuery(kitchenId);
  const [chosenId, setChosenId] = React.useState<string | null>(null);
  // Replace mode starts at the quantity of the meal being replaced (1 if the request is not cached).
  const replacedQuantity =
    usePlanRequestQuery(replace?.requestId).data?.meals.find(m => m.id === replace?.mealId)
      ?.quantity ?? 1;
  const [quantity, setQuantity] = React.useState(replacedQuantity);
  const [error, setError] = React.useState<string | null>(null);

  // The public menu contract is sellable-only: the kitchen profile parser throws on a dish that is
  // not on sale, so nothing here has to filter those out.
  const menuItems = profile.data && !profile.data.closed ? profile.data.menuItems : [];
  const dishes = menuItems.filter(d => !blockedMenuItemIds.includes(d.id));
  const chosen = dishes.find(d => d.id === chosenId) ?? null;
  const title = mealSlotTitle(isoDayOfWeek, mealSlotCode, 'long');

  const choose = (id: string) => {
    setChosenId(id);
    setQuantity(replace ? replacedQuantity : 1);
    setError(null);
  };

  const confirm = async () => {
    if (!chosen) {
      return;
    }
    if (!replace) {
      const image = chosen.images.find(i => i.primary) ?? chosen.images[0];
      putMeal({
        isoDayOfWeek,
        mealSlotCode,
        chefIdentityId,
        kitchenId,
        kitchenName,
        menuItemId: chosen.id,
        itemName: chosen.itemName,
        unitPrice: chosen.price.amount,
        quantity,
        imageUrl: image?.url ?? null,
      });
      navigation.pop(2);
      return;
    }
    try {
      await replaceChef(replace.mealId, {chefIdentityId, menuItemId: chosen.id, quantity});
      navigation.popTo('CustomPlanRequest', {requestId: replace.requestId});
    } catch (e) {
      setError(toAppApiError(e).message);
    }
  };

  const footerLabel = chosen
    ? replace
      ? `Ask ${kitchenName} for this meal · ${formatPlanPrice(chosen.price.amount * quantity, 'INR')}`
      : `Add to ${title} · ${formatPlanPrice(chosen.price.amount * quantity, 'INR')}`
    : null;

  return (
    <ScreenShell edges={['top', 'bottom']} keyboardAvoiding={false} scroll={false} testID="custom-plan-pick-dish">
      <MealPlanPageHeader title={kitchenName} onBack={navigation.goBack} />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.tags}>
          <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.tag}>
            {title}
          </Text>
          <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.helper}>
            Pick one dish
          </Text>
        </View>
        {profile.isLoading ? (
          <ListSkeleton count={3} />
        ) : profile.isError ? (
          <RecoverableErrorBanner
            message={toAppApiError(profile.error).message}
            onRetry={() => profile.refetch()}
          />
        ) : dishes.length === 0 ? (
          <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.helper}>
            This kitchen has no dish for this meal right now.
          </Text>
        ) : (
          dishes.map(dish => {
            const on = dish.id === chosenId;
            return (
              <View key={dish.id} style={[styles.dish, on && styles.dishOn]}>
                <MealPlanPhoto
                  size={64}
                  uri={resolveApiImageUrl((dish.images.find(i => i.primary) ?? dish.images[0])?.url)}
                />
                <View style={styles.dishText}>
                  <FoodTypePill foodType={dish.foodType} />
                  <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.dishName}>
                    {dish.itemName}
                  </Text>
                  {dish.description ? (
                    <Text
                      allowFontScaling={textDefaults.allowFontScaling}
                      numberOfLines={2}
                      style={styles.helper}>
                      {dish.description}
                    </Text>
                  ) : null}
                  <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.dishName}>
                    {formatPlanPrice(dish.price.amount, 'INR')}
                  </Text>
                </View>
                {on ? (
                  <View style={styles.stepper}>
                    <Pressable
                      accessibilityLabel={`Fewer ${dish.itemName}`}
                      accessibilityRole="button"
                      accessibilityState={{disabled: quantity <= 1}}
                      disabled={quantity <= 1}
                      onPress={() => setQuantity(q => Math.max(1, q - 1))}
                      style={styles.step}>
                      <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.stepText}>
                        −
                      </Text>
                    </Pressable>
                    <Text
                      accessibilityLabel={`Quantity ${quantity}`}
                      allowFontScaling={textDefaults.allowFontScaling}
                      style={styles.dishName}>
                      {quantity}
                    </Text>
                    <Pressable
                      accessibilityLabel={`More ${dish.itemName}`}
                      accessibilityRole="button"
                      accessibilityState={{disabled: quantity >= MAX_QUANTITY}}
                      disabled={quantity >= MAX_QUANTITY}
                      onPress={() => setQuantity(q => Math.min(MAX_QUANTITY, q + 1))}
                      style={styles.step}>
                      <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.stepText}>
                        +
                      </Text>
                    </Pressable>
                  </View>
                ) : (
                  <Button
                    accessibilityLabel={`Add ${dish.itemName}`}
                    label="Add"
                    onPress={() => choose(dish.id)}
                    variant="outline"
                  />
                )}
              </View>
            );
          })
        )}
        <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.helper}>
          Dishes on sale at this kitchen.
        </Text>
      </ScrollView>
      {footerLabel ? (
        <View style={styles.footer}>
          {error ? <RecoverableErrorBanner message={error} /> : null}
          <Button
            accessibilityLabel={footerLabel}
            label={footerLabel}
            loading={pending}
            onPress={confirm}
          />
        </View>
      ) : null}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  content: {gap: spacing.sm, padding: spacing.md, paddingBottom: spacing.xl},
  tags: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  tag: {color: colors.flameRed, fontSize: typography.small, fontWeight: fontWeight.bold},
  helper: {color: colors.textSecondary, fontSize: typography.small},
  dish: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: radius.lg,
    borderWidth: borderWidth.standard,
    borderColor: colors.border,
    backgroundColor: colors.white,
  },
  dishOn: {borderColor: colors.flameRed},
  dishText: {flex: 1, minWidth: 0, gap: 2},
  dishName: {color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.bold},
  stepper: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  step: {
    width: touchTarget.minimum,
    height: touchTarget.minimum,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepText: {color: colors.flameRed, fontSize: typography.title, fontWeight: fontWeight.bold},
  footer: {padding: spacing.md, backgroundColor: colors.white},
});
