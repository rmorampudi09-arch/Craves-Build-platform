import React from 'react';
import {ScrollView, StyleSheet, Text, View} from 'react-native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import type {CustomerMealPlanStackParamList} from '../../../app/navigation/types';
import {
  borderWidth,
  colors,
  fontWeight,
  radius,
  spacing,
  textDefaults,
  typography,
} from '../../../design/tokens';
import {Button, IconButton, ScreenShell, SegmentedControl} from '../../../shared/components';
import {
  BottomPriceBar,
  MealPlanPageHeader,
  MealPlanPhoto,
} from '../../customerSubscription/components/MealPlanUi';
import {formatPlanPrice} from '../../customerSubscription/domain/mealPlanPresentation';
import {resolveApiImageUrl} from '../../mealPlans/domain/resolveApiImageUrl';
import {
  PLAN_DAYS,
  PLAN_LENGTHS,
  PLAN_SLOTS,
  dayName,
  draftSummary,
  draftWeeklyPrice,
  mealSlotTitle,
  slotName,
} from '../domain/customPlanPresentation';
import {useCustomPlanDraft} from '../state/CustomPlanDraftContext';

type Props = NativeStackScreenProps<CustomerMealPlanStackParamList, 'CustomPlanBuilder'>;

const LENGTH_OPTIONS = PLAN_LENGTHS.map(l => ({value: l.value, label: l.label}));

export function CustomPlanBuilderScreen({navigation}: Props) {
  const {length, setLength, meals, removeMeal} = useCustomPlanDraft();
  return (
    <ScreenShell edges={['top']} keyboardAvoiding={false} scroll={false} testID="custom-plan-builder">
      <MealPlanPageHeader title="Your own plan" onBack={navigation.goBack} />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.lengthBlock}>
          <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.label}>
            How long
          </Text>
          <SegmentedControl
            accessibilityLabel="Plan length"
            accessibilityOptionRole="radio"
            onChange={setLength}
            options={LENGTH_OPTIONS}
            value={length}
          />
          <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.helper}>
            The same menu repeats every week. Sunday is off.
          </Text>
        </View>
        {PLAN_DAYS.map(day => {
          const dayMeals = PLAN_SLOTS.flatMap(slot =>
            meals.filter(m => m.isoDayOfWeek === day && m.mealSlotCode === slot),
          );
          const name = dayName(day, 'long');
          return (
            <View key={day} style={styles.dayCard}>
              <View style={styles.dayHeader}>
                <Text accessibilityRole="header" allowFontScaling={textDefaults.allowFontScaling} style={styles.dayName}>
                  {name}
                </Text>
                <Button
                  accessibilityLabel={`Add meal on ${name}`}
                  disabled={dayMeals.length >= PLAN_SLOTS.length}
                  label="Add meal"
                  leftIcon="plus"
                  onPress={() => navigation.navigate('CustomPlanPickChef', {isoDayOfWeek: day})}
                  style={styles.addButton}
                  variant="ghost"
                />
              </View>
              {dayMeals.map(meal => (
                <View key={meal.mealSlotCode} style={styles.mealRow}>
                  <MealPlanPhoto size={56} uri={resolveApiImageUrl(meal.imageUrl)} />
                  <View style={styles.mealText}>
                    <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.slot}>
                      {slotName(meal.mealSlotCode).toUpperCase()}
                    </Text>
                    <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.mealTitle}>
                      {meal.itemName}
                    </Text>
                    <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.kitchen}>
                      {meal.kitchenName}
                    </Text>
                    {meal.quantity > 1 ? (
                      <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.kitchen}>
                        {`× ${meal.quantity}`}
                      </Text>
                    ) : null}
                  </View>
                  <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.mealPrice}>
                    {formatPlanPrice(meal.unitPrice * meal.quantity, 'INR')}
                  </Text>
                  <IconButton
                    accessibilityLabel={`Remove ${mealSlotTitle(day, meal.mealSlotCode, 'long')}`}
                    icon="close"
                    onPress={() => removeMeal(day, meal.mealSlotCode)}
                  />
                </View>
              ))}
            </View>
          );
        })}
      </ScrollView>
      <BottomPriceBar
        buttonLabel="Continue"
        disabled={meals.length === 0}
        footnote={draftSummary(meals)}
        onPress={() => navigation.navigate('CustomPlanReview')}
        price={formatPlanPrice(draftWeeklyPrice(meals), 'INR')}
        unitLabel="per week"
      />
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  content: {gap: spacing.sm, padding: spacing.md, paddingBottom: spacing.xl},
  lengthBlock: {gap: spacing.xs},
  label: {color: colors.textPrimary, fontSize: typography.small, fontWeight: fontWeight.bold},
  helper: {color: colors.textSecondary, fontSize: typography.small},
  dayCard: {
    gap: spacing.xs,
    padding: spacing.sm,
    borderRadius: radius.lg,
    borderWidth: borderWidth.standard,
    borderColor: colors.border,
    backgroundColor: colors.white,
  },
  dayHeader: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  dayName: {color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.bold},
  addButton: {paddingHorizontal: spacing.xs},
  mealRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  mealText: {flex: 1, minWidth: 0, gap: 2},
  slot: {
    color: colors.textSecondary,
    fontSize: typography.tiny,
    fontWeight: fontWeight.bold,
    letterSpacing: 0.6,
  },
  mealTitle: {
    flexShrink: 1,
    color: colors.textPrimary,
    fontSize: typography.body,
    fontWeight: fontWeight.bold,
  },
  kitchen: {flexShrink: 1, color: colors.textSecondary, fontSize: typography.small},
  mealPrice: {color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.bold},
});
