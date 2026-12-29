import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {useAdvancedFeature} from '../../core/advanced/advancedFeatures';
import {apiClient} from '../../core/http/apiClient';
import {borderWidth, colors, fontWeight, iconSize, radius, spacing, touchTarget, typography} from '../../design/tokens';
import {Icon} from '../../shared/components/Icon';
import {formatPrice} from '../../shared/format/rupees';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** The server sends up to 10 regulars and up to 3 alternatives; the app never shows more. */
const REGULARS_MAX = 10;
const ALTERNATIVES_MAX = 3;

export interface SavedDishAlternative {
  menuItemId: string;
  name: string;
  pricePaise: number | null;
}
/** What the saved feed adds to one saved dish. */
export interface SavedDishExtra {
  menuItemId: string;
  available: boolean;
  timesOrdered: number;
  /** Only for a dish that cannot be ordered now. */
  recovery: {kitchenName: string | null; nextAvailabilityAt: string | null; alternatives: SavedDishAlternative[]} | null;
}
/** A kitchen the person orders from but has not saved. */
export interface SavedRegular {
  kitchenId: string;
  name: string;
  deliveredOrders: number;
  lastOrderedAt: string | null;
}
export interface SavedFeed {
  dishes: Map<string, SavedDishExtra>;
  regulars: SavedRegular[];
}

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
const id = (value: unknown): string | null => (typeof value === 'string' && UUID.test(value) ? value : null);
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);
const count = (value: unknown): number => (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0);
const instant = (value: unknown): string | null =>
  typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;

/** Rows that are not understood are left out; the screen's own lists stay the truth for what is saved. */
export function parseSavedFeed(value: unknown): SavedFeed | null {
  const raw = record(value);
  if (!raw || !Array.isArray(raw.dishes) || !Array.isArray(raw.regulars)) {
    return null;
  }
  const dishes = new Map<string, SavedDishExtra>();
  for (const item of raw.dishes) {
    const dish = record(item);
    const menuItemId = id(dish?.menuItemId);
    if (!dish || !menuItemId) continue;
    const recovery = record(dish.recovery);
    dishes.set(menuItemId, {
      menuItemId,
      available: dish.available === true,
      timesOrdered: count(record(dish.familiarity)?.timesOrdered),
      recovery: recovery && {
        kitchenName: text(recovery.kitchenName),
        nextAvailabilityAt: instant(recovery.nextAvailabilityAt),
        alternatives: (Array.isArray(recovery.alternatives) ? recovery.alternatives : [])
          .map(record)
          .map(alternative => {
            const alternativeId = id(alternative?.menuItemId);
            const name = text(alternative?.name);
            return alternativeId && name
              ? {menuItemId: alternativeId, name, pricePaise: count(alternative?.pricePaise) || null}
              : null;
          })
          .filter((alternative): alternative is SavedDishAlternative => alternative !== null)
          .slice(0, ALTERNATIVES_MAX),
      },
    });
  }
  const regulars = raw.regulars
    .map(record)
    .map(kitchen => {
      const kitchenId = id(kitchen?.kitchenId);
      const name = text(kitchen?.name);
      return kitchenId && name && kitchen?.exists !== false
        ? {kitchenId, name, deliveredOrders: count(kitchen?.deliveredOrders), lastOrderedAt: instant(kitchen?.lastOrderedAt)}
        : null;
    })
    .filter((kitchen): kitchen is SavedRegular => kitchen !== null)
    .slice(0, REGULARS_MAX);
  return {dishes, regulars};
}

/**
 * The saved feed on top of the Saved screen's own lists: how often a dish was ordered, what to do about a dish
 * that is not cooking, and kitchens ordered from but not saved. Off or unreadable leaves the screen as it was.
 */
export function useSavedFeed(): {feed: SavedFeed | null; reload: () => void} {
  const on = useAdvancedFeature('saved-feed');
  const [feed, setFeed] = React.useState<SavedFeed | null>(null);
  const [attempt, setAttempt] = React.useState(0);

  React.useEffect(() => {
    if (!on) {
      setFeed(null);
      return undefined;
    }
    let live = true;
    apiClient.get<unknown>('/api/v1/advanced/saved-feed').then(
      response => live && setFeed(parseSavedFeed(response.data)),
      () => live && setFeed(null),
    );
    return () => {
      live = false;
    };
  }, [attempt, on]);

  const reload = React.useCallback(() => setAttempt(value => value + 1), []);
  return {feed, reload};
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayMonth = (date: Date) => `${date.getDate()} ${MONTHS[date.getMonth()]}`;

/** "at 6:00 pm" for later today, "on 7 Dec" for another day; empty when the time is unknown or already past. */
export function opensAgainText(nextAvailabilityAt: string | null, now = new Date()): string {
  const next = nextAvailabilityAt ? new Date(nextAvailabilityAt) : null;
  if (!next || next.getTime() <= now.getTime()) {
    return '';
  }
  if (next.toDateString() !== now.toDateString()) {
    return `on ${dayMonth(next)}`;
  }
  const hour = next.getHours();
  return `at ${hour % 12 || 12}:${String(next.getMinutes()).padStart(2, '0')} ${hour < 12 ? 'am' : 'pm'}`;
}

const rupees = (paise: number) => formatPrice(paise / 100);

/** Under one saved dish: "You ordered it N times", and for a dish that is not cooking, when its kitchen opens and what it cooks now. */
export function SavedDishExtras({
  extra,
  onOpenDish,
}: {
  extra: SavedDishExtra | undefined;
  onOpenDish: (menuItemId: string) => void;
}) {
  if (!extra) {
    return null;
  }
  const recovery = extra.available ? null : extra.recovery;
  const kitchen = recovery?.kitchenName ?? 'This kitchen';
  const opens = opensAgainText(recovery?.nextAvailabilityAt ?? null);
  if (extra.timesOrdered < 2 && !recovery) {
    return null;
  }
  return (
    <View style={styles.extras}>
      {extra.timesOrdered >= 2 ? <Text style={styles.ordered}>You ordered it {extra.timesOrdered} times</Text> : null}
      {recovery ? (
        <View style={styles.recovery}>
          <Text style={styles.recoveryText}>
            Not cooking today.{opens ? ` ${kitchen} opens again ${opens}.` : ''}
          </Text>
          {recovery.alternatives.length ? (
            <>
              <Text style={styles.recoveryTitle}>Cooking now at {kitchen}</Text>
              <View style={styles.alternatives}>
                {recovery.alternatives.map(alternative => (
                  <Pressable
                    key={alternative.menuItemId}
                    accessibilityHint="Opens the dish"
                    accessibilityLabel={alternative.name}
                    accessibilityRole="button"
                    onPress={() => onOpenDish(alternative.menuItemId)}
                    style={({pressed}) => [styles.alternative, pressed && styles.pressed]}>
                    <Text numberOfLines={1} style={styles.alternativeName}>{alternative.name}</Text>
                    {alternative.pricePaise ? <Text style={styles.alternativePrice}>{rupees(alternative.pricePaise)}</Text> : null}
                  </Pressable>
                ))}
              </View>
            </>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** "Your regulars" on the Home chefs tab: kitchens ordered from but not saved, each with a Save button. */
export function SavedRegulars({
  regulars,
  saving,
  onSave,
  onOpenKitchen,
}: {
  regulars: readonly SavedRegular[];
  saving: boolean;
  onSave: (kitchenId: string) => void;
  onOpenKitchen: (kitchenId: string) => void;
}) {
  if (!regulars.length) {
    return null;
  }
  return (
    <View style={styles.regulars}>
      <Text accessibilityRole="header" style={styles.regularsTitle}>Your regulars</Text>
      <Text style={styles.regularsCaption}>Kitchens you order from but haven't saved</Text>
      <View style={styles.regularsCard}>
        {regulars.map((kitchen, index) => (
          <View key={kitchen.kitchenId} style={[styles.regularRow, index > 0 && styles.regularDivider]}>
            <Pressable
              accessibilityHint="Opens the kitchen"
              accessibilityLabel={kitchen.name}
              accessibilityRole="button"
              onPress={() => onOpenKitchen(kitchen.kitchenId)}
              style={({pressed}) => [styles.regularCopy, pressed && styles.pressed]}>
              <Text numberOfLines={1} style={styles.regularName}>{kitchen.name}</Text>
              <Text style={styles.regularMeta}>
                {kitchen.deliveredOrders === 1 ? '1 order' : `${kitchen.deliveredOrders} orders`}
                {kitchen.lastOrderedAt ? ` · last on ${dayMonth(new Date(kitchen.lastOrderedAt))}` : ''}
              </Text>
            </Pressable>
            <Pressable
              accessibilityLabel={`Save ${kitchen.name}`}
              accessibilityRole="button"
              accessibilityState={{disabled: saving}}
              disabled={saving}
              onPress={() => onSave(kitchen.kitchenId)}
              style={({pressed}) => [styles.save, pressed && styles.pressed]}>
              <Icon color={colors.flameRedAccessible} name="heart" size={iconSize.sm} surface={false} />
              <Text style={styles.saveText}>Save</Text>
            </Pressable>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  pressed: {opacity: 0.7},
  extras: {gap: spacing.xs, marginTop: -spacing.xxs},
  ordered: {marginHorizontal: spacing.xxs, color: colors.successText, fontSize: 13, fontWeight: fontWeight.semibold},
  recovery: {gap: spacing.xs, padding: spacing.sm, borderRadius: radius.lg, backgroundColor: colors.surfaceMuted},
  recoveryText: {color: colors.textSecondary, fontSize: 13, lineHeight: 18},
  recoveryTitle: {color: colors.textPrimary, fontSize: typography.small, fontWeight: fontWeight.semibold},
  alternatives: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  alternative: {
    minHeight: touchTarget.minimum,
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    borderWidth: borderWidth.standard,
    borderColor: colors.border,
    backgroundColor: colors.white,
  },
  alternativeName: {flexShrink: 1, color: colors.textPrimary, fontSize: typography.small, fontWeight: fontWeight.semibold},
  alternativePrice: {color: colors.textSecondary, fontSize: typography.small},
  regulars: {marginTop: spacing.lg},
  regularsTitle: {color: colors.espressoBrown, fontSize: typography.heading, fontWeight: fontWeight.bold},
  regularsCaption: {marginTop: spacing.xxs, marginBottom: spacing.sm, color: colors.textSecondary, fontSize: typography.small},
  regularsCard: {borderRadius: radius.lg, borderWidth: borderWidth.standard, borderColor: colors.border, backgroundColor: colors.white},
  regularRow: {minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm},
  regularDivider: {borderTopWidth: borderWidth.standard, borderTopColor: colors.border},
  regularCopy: {flex: 1, minWidth: 0, gap: 2},
  regularName: {color: colors.espressoBrown, fontSize: typography.body, fontWeight: fontWeight.bold},
  regularMeta: {color: colors.textSecondary, fontSize: 13},
  save: {
    minHeight: touchTarget.minimum,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    borderWidth: borderWidth.standard,
    borderColor: colors.borderStrong,
    backgroundColor: colors.white,
  },
  saveText: {color: colors.textPrimary, fontSize: typography.small, fontWeight: fontWeight.semibold},
});
