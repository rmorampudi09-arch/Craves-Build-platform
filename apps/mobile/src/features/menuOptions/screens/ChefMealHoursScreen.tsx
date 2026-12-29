import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import type {ChefProductStackParamList} from '../../../app/navigation/types';
import {toAppApiError} from '../../../core/http/apiError';
import {borderWidth, colors, fontWeight, iconSize, radius, spacing, textDefaults, touchTarget, typography} from '../../../design/tokens';
import {Icon} from '../../../shared/components/Icon';
import {RecoverableErrorBanner} from '../../../shared/components/LifecycleStates';
import {SkeletonBlock} from '../../../shared/components/Skeleton';
import {FieldError, OptionChip} from '../../chefMenu/components/DishFormField';
import {useChefMenuModel} from '../../chefMenu/state/useChefMenuModel';
import {ChefActionButton, ChefCard, ChefScreen, ChefSheet, ChefTopBar, useChefToast} from '../../chefShell/components/ui';
import {menuOptionsApi} from '../api/menuOptionsApi';
import {
  MEAL_NAMES,
  MEAL_PERIODS,
  WEEK_DAYS,
  dayName,
  formatClock,
  type MealPeriod,
  type MealWindow,
} from '../domain/menuOptions';
import {useChefMealHours} from '../state/useChefMealHours';

/** What a newly added meal starts with; the chef changes it. */
const USUAL: Record<MealPeriod, [string, string]> = {
  BREAKFAST: ['07:00', '10:00'],
  LUNCH: ['12:00', '15:00'],
  SNACKS: ['16:00', '18:00'],
  DINNER: ['19:00', '22:30'],
  LATE_NIGHT: ['22:30', '01:00'],
};
const HALF_HOURS = Array.from({length: 48}, (_, index) => `${String(Math.floor(index / 2)).padStart(2, '0')}:${index % 2 ? '30' : '00'}`);

/** The first thing to fix, or null. */
function mealHoursProblem(windows: readonly MealWindow[]): string | null {
  const empty = windows.find(window => window.startsAt === window.endsAt);
  if (empty) {
    return `${MEAL_NAMES[empty.period]} starts and ends at the same time.`;
  }
  const noDay = windows.find(window => window.days.length === 0);
  return noDay ? `Pick at least one day for ${MEAL_NAMES[noDay.period]}.` : null;
}

/** How many of the kitchen's dishes are sold at each meal; null until known. */
function useMealUse(): Map<MealPeriod, number> | null {
  const {items} = useChefMenuModel();
  const [use, setUse] = React.useState<Map<MealPeriod, number> | null>(null);
  const ids = items.map(item => item.id).join(',');
  React.useEffect(() => {
    if (!ids) {
      return undefined;
    }
    let live = true;
    menuOptionsApi.lookup(ids.split(',')).then(
      dishes => {
        const counts = new Map<MealPeriod, number>();
        dishes.forEach(dish => dish.mealPeriods.forEach(meal => counts.set(meal, (counts.get(meal) ?? 0) + 1)));
        if (live) {
          setUse(counts);
        }
      },
      // The counts are a help only: the server refuses to remove a meal that is in use.
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [ids]);
  return use;
}

function Time({label, time, onPress}: {label: string; time: string; onPress: () => void}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityValue={{text: formatClock(time)}}
      onPress={onPress}
      style={({pressed}) => [styles.time, pressed && styles.pressed]}>
      <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.timeText}>
        {formatClock(time)}
      </Text>
    </Pressable>
  );
}

/** "Meal hours": when each meal is served. Dishes tagged with a meal can be ordered only in its hours. */
export function ChefMealHoursScreen({navigation}: NativeStackScreenProps<ChefProductStackParamList, 'ChefMealHours'>) {
  const hours = useChefMealHours();
  const use = useMealUse();
  const toast = useChefToast();
  const [edited, setEdited] = React.useState<MealWindow[] | null>(null);
  const [adding, setAdding] = React.useState(false);
  const [picking, setPicking] = React.useState<{period: MealPeriod; field: 'startsAt' | 'endsAt'} | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const windows = edited ?? hours.windows ?? [];

  const set = (next: MealWindow[]) => {
    setError(null);
    setEdited(MEAL_PERIODS.flatMap(period => next.filter(window => window.period === period)));
  };
  const change = (period: MealPeriod, next: Partial<MealWindow>) =>
    set(windows.map(window => (window.period === period ? {...window, ...next} : window)));

  const save = async () => {
    const problem = mealHoursProblem(windows);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    try {
      await hours.save(windows);
      toast.show('Meal hours saved');
      navigation.goBack();
    } catch (cause) {
      const refused = toAppApiError(cause);
      setError(
        refused.code === 'PERIOD_IN_USE'
          ? 'A meal you removed is still used by a dish. Take that meal off the dish first.'
          : refused.code === 'KITCHEN_HAS_NO_DISHES'
            ? 'Add a dish to your menu first, then set its meal hours.'
            : refused.message,
      );
      setSaving(false);
    }
  };

  const picked = picking ? windows.find(window => window.period === picking.period)?.[picking.field] : undefined;
  const missing = MEAL_PERIODS.filter(period => !windows.some(window => window.period === period));

  return (
    <ChefScreen
      footer={
        hours.windows ? (
          <View style={styles.footer}>
            {error ? <FieldError message={error} /> : null}
            <ChefActionButton
              busy={saving}
              disabled={!edited}
              label="Save meal hours"
              onPress={() => {
                save().catch(() => undefined);
              }}
            />
          </View>
        ) : undefined
      }
      header={<ChefTopBar onBack={() => navigation.goBack()} showBell={false} title="Meal hours" />}>
      <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.intro}>
        When each meal is served. Dishes you tag with a meal can be ordered only in its hours. Up to 5 meals.
      </Text>
      {hours.windows ? (
        <>
          {windows.map(window => {
            const meal = MEAL_NAMES[window.period];
            const used = use?.get(window.period) ?? 0;
            return (
              <ChefCard key={window.period} style={styles.card}>
                <View style={styles.head}>
                  <Text accessibilityRole="header" allowFontScaling={textDefaults.allowFontScaling} style={styles.meal}>
                    {meal}
                  </Text>
                  <Pressable
                    accessibilityLabel={`Remove ${meal}`}
                    accessibilityRole="button"
                    accessibilityState={{disabled: used > 0}}
                    disabled={used > 0}
                    onPress={() => set(windows.filter(other => other.period !== window.period))}
                    style={styles.remove}>
                    <Text allowFontScaling={textDefaults.allowFontScaling} style={[styles.removeText, used > 0 && styles.removeOff]}>
                      Remove
                    </Text>
                  </Pressable>
                </View>
                <View style={styles.times}>
                  <Time label={`${meal} starts`} onPress={() => setPicking({period: window.period, field: 'startsAt'})} time={window.startsAt} />
                  <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.hint}>
                    to
                  </Text>
                  <Time label={`${meal} ends`} onPress={() => setPicking({period: window.period, field: 'endsAt'})} time={window.endsAt} />
                </View>
                <View style={styles.chips}>
                  {WEEK_DAYS.map(day => (
                    <OptionChip
                      accessibilityLabel={`${meal} on ${dayName(day)}`}
                      accessibilityRole="checkbox"
                      key={day}
                      label={dayName(day)}
                      onPress={() =>
                        change(window.period, {
                          days: WEEK_DAYS.filter(item => (item === day ? !window.days.includes(day) : window.days.includes(item))),
                        })
                      }
                      selected={window.days.includes(day)}
                    />
                  ))}
                </View>
                {use ? (
                  <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.hint}>
                    {used ? `Used by ${used} ${used === 1 ? 'dish' : 'dishes'}` : 'No dish uses it yet'}
                  </Text>
                ) : null}
              </ChefCard>
            );
          })}
          {missing.length ? <ChefActionButton icon="plus" label="Add a meal" onPress={() => setAdding(true)} tone="neutral" /> : null}
          <View style={styles.info}>
            <Icon color={colors.textSecondary} name="info" size={iconSize.sm} surface={false} />
            <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.infoText}>
              A meal used by dishes can’t be removed. Untag those dishes first.
            </Text>
          </View>
        </>
      ) : hours.failed ? (
        <RecoverableErrorBanner
          message="We couldn’t load your meal hours."
          onRetry={() => {
            hours.reload().catch(() => undefined);
          }}
        />
      ) : (
        <SkeletonBlock borderRadius={radius.md} height={190} width="100%" />
      )}

      <ChefSheet onClose={() => setAdding(false)} title="Add a meal" visible={adding}>
        <View style={styles.chips}>
          {missing.map(period => (
            <OptionChip
              accessibilityRole="button"
              key={period}
              label={MEAL_NAMES[period]}
              onPress={() => {
                set([...windows, {period, startsAt: USUAL[period][0], endsAt: USUAL[period][1], days: [...WEEK_DAYS]}]);
                setAdding(false);
              }}
              selected={false}
            />
          ))}
        </View>
      </ChefSheet>
      <ChefSheet
        onClose={() => setPicking(null)}
        title={picking ? `${MEAL_NAMES[picking.period]} ${picking.field === 'startsAt' ? 'starts' : 'ends'} at` : ''}
        visible={picking !== null}>
        <View style={styles.chips}>
          {picking && picked
            ? [...new Set([...HALF_HOURS, picked])].sort().map(time => (
                <OptionChip
                  key={time}
                  label={formatClock(time)}
                  onPress={() => {
                    change(picking.period, {[picking.field]: time});
                    setPicking(null);
                  }}
                  selected={time === picked}
                />
              ))
            : null}
        </View>
      </ChefSheet>
    </ChefScreen>
  );
}

const styles = StyleSheet.create({
  footer: {gap: spacing.xs},
  intro: {color: colors.textSecondary, fontSize: typography.body},
  card: {gap: spacing.sm},
  head: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  meal: {color: colors.textPrimary, fontSize: typography.heading, fontWeight: fontWeight.bold},
  remove: {minHeight: touchTarget.minimum, justifyContent: 'center'},
  removeText: {color: colors.flameRedAccessible, fontSize: typography.body, fontWeight: fontWeight.semibold},
  removeOff: {color: colors.textSecondary},
  times: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  time: {
    flex: 1,
    minHeight: touchTarget.comfortable,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    borderWidth: borderWidth.standard,
    borderColor: colors.borderStrong,
    backgroundColor: colors.white,
  },
  pressed: {backgroundColor: colors.surfaceMuted},
  timeText: {color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.semibold},
  chips: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  hint: {color: colors.textSecondary, fontSize: typography.small},
  info: {flexDirection: 'row', gap: spacing.sm, padding: spacing.sm, borderRadius: radius.md, backgroundColor: colors.surfaceMuted},
  infoText: {flex: 1, color: colors.textSecondary, fontSize: typography.small},
});
