import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {useAdvancedFeature} from '../../core/advanced/advancedFeatures';
import {apiClient} from '../../core/http/apiClient';
import {borderWidth, colors, fontWeight, iconSize, radius, spacing, textDefaults, touchTarget, typography} from '../../design/tokens';
import {Icon} from '../../shared/components/Icon';
import {ChefCard, ChefSheet, StatTile} from '../chefShell/components/ui';

/** The server answers for at most this many days at once. */
const INSIGHT_DAYS_MAX = 92;
/** Day chips on "How much to cook": today and the six days after. */
const FORECAST_DAYS = 7;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const pad = (value: number) => String(value).padStart(2, '0');
/** The phone's own calendar day (chefs are in India, as are the server's dates). */
export const isoDay = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const addDays = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

/**
 * The days to ask the insights for: the Earnings period (`to` there is the start of the day after), never past
 * today and never more than 92 days.
 */
export function insightDays(from: Date, toExclusive: Date, now: Date): {from: string; to: string} {
  const today = addDays(now, 0);
  const last = new Date(Math.min(addDays(toExclusive, -1).getTime(), today.getTime()));
  const earliest = addDays(last, -(INSIGHT_DAYS_MAX - 1));
  const first = new Date(Math.max(addDays(from, 0).getTime(), earliest.getTime()));
  return {from: isoDay(first), to: isoDay(last)};
}

export interface ChefInsights {
  orders: number;
  repeatCustomers: number;
  uniqueCustomers: number;
  /** The hour (0–23, India time) with the most orders; null when there were none. */
  busiestHour: number | null;
}
export interface DishForecast {
  menuItemId: string;
  name: string;
  about: number;
  low: number;
  high: number;
}

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
const whole = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0);

export function parseChefInsights(value: unknown): ChefInsights | null {
  const totals = record(record(value)?.totals);
  if (!totals) {
    return null;
  }
  const hours = record(value)?.ordersByHour;
  const counts = Array.isArray(hours) ? hours.map(whole) : [];
  const most = Math.max(0, ...counts);
  return {
    orders: whole(totals.orders),
    repeatCustomers: whole(totals.repeatCustomers),
    uniqueCustomers: whole(totals.uniqueCustomers),
    busiestHour: most > 0 ? counts.indexOf(most) : null,
  };
}

/** Dishes worth cooking for: those that sold about one portion or more on that weekday, most first. */
export function parseForecast(value: unknown): DishForecast[] | null {
  const dishes = record(value)?.dishes;
  if (!Array.isArray(dishes)) {
    return null;
  }
  return dishes
    .map(record)
    .filter((dish): dish is Record<string, unknown> => dish !== null && typeof dish.menuItemId === 'string' && typeof dish.name === 'string')
    .map(dish => ({
      menuItemId: dish.menuItemId as string,
      name: dish.name as string,
      average: typeof dish.averagePortions === 'number' ? dish.averagePortions : 0,
      low: whole(dish.low),
      high: whole(dish.high),
    }))
    .filter(dish => dish.average >= 1)
    .sort((a, b) => b.average - a.average)
    .map(({average, ...dish}) => ({...dish, about: Math.round(average)}));
}

export const chefInsightsApi = {
  async summary(from: string, to: string): Promise<ChefInsights> {
    const parsed = parseChefInsights((await apiClient.get<unknown>('/api/v1/advanced/chef-insights/summary', {params: {from, to}})).data);
    if (!parsed) throw new Error('CHEF_INSIGHTS_INVALID_RESPONSE');
    return parsed;
  },
  async forecast(date: string): Promise<DishForecast[]> {
    const parsed = parseForecast((await apiClient.get<unknown>('/api/v1/advanced/demand-forecast/dishes', {params: {date}})).data);
    if (!parsed) throw new Error('DEMAND_FORECAST_INVALID_RESPONSE');
    return parsed;
  },
};

/** 19 → "7–8 pm", 11 → "11 am–12 pm", 23 → "11 pm–12 am". */
export function hourRange(hour: number): string {
  const clock = (value: number) => ({number: value % 12 || 12, half: value % 24 < 12 ? 'am' : 'pm'});
  const start = clock(hour);
  const end = clock(hour + 1);
  return start.half === end.half ? `${start.number}–${end.number} ${end.half}` : `${start.number} ${start.half}–${end.number} ${end.half}`;
}

/**
 * Two more tiles on Earnings for the chosen period: how many customers came back, and the busiest hour.
 * Nothing shows for a period without orders, while it loads, or when the read fails.
 */
export function InsightTiles({from, to, now}: {from: Date; to: Date; now: Date}) {
  const on = useAdvancedFeature('chef-insights');
  const [insights, setInsights] = React.useState<ChefInsights | null>(null);
  const days = insightDays(from, to, now);

  React.useEffect(() => {
    setInsights(null);
    if (!on) {
      return undefined;
    }
    let live = true;
    chefInsightsApi.summary(days.from, days.to).then(
      loaded => live && setInsights(loaded),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [days.from, days.to, on]);

  if (!insights || insights.orders === 0 || insights.uniqueCustomers === 0) {
    return null;
  }
  return (
    <View style={styles.row} testID="chef-insight-tiles">
      <StatTile label="Customers came back" value={`${insights.repeatCustomers} of ${insights.uniqueCustomers}`} />
      {insights.busiestHour !== null ? <StatTile label="Busiest time" value={hourRange(insights.busiestHour)} /> : <View style={styles.flex} />}
    </View>
  );
}

const dayLabel = (offset: number, date: Date) => (offset === 0 ? 'Today' : offset === 1 ? 'Tomorrow' : WEEKDAYS[date.getDay()]!.slice(0, 3));

/**
 * "How much to cook": about how many portions of each dish sell on that weekday, from the last 8 of them.
 * The card shows the top three for `day` (0 today, 1 tomorrow) and opens every dish for the next seven days.
 * Hidden when no dish sells about one portion or more that day.
 */
export function HowMuchToCookCard({day, now}: {day: 0 | 1; now: Date}) {
  const on = useAdvancedFeature('demand-forecast');
  const today = isoDay(now);
  const [byDay, setByDay] = React.useState<Record<string, DishForecast[]>>({});
  const [open, setOpen] = React.useState(false);
  const [offset, setOffset] = React.useState<number>(day);

  const date = (dayOffset: number) => addDays(now, dayOffset);
  const load = React.useCallback((key: string) => {
    chefInsightsApi.forecast(key).then(
      dishes => setByDay(current => ({...current, [key]: dishes})),
      () => undefined,
    );
  }, []);

  const cardKey = isoDay(addDays(now, day));
  React.useEffect(() => {
    if (on) {
      load(cardKey);
    }
    // `today` is in the list so a card left open overnight moves on to the new day.
  }, [cardKey, load, on, today]);

  const top = byDay[cardKey] ?? [];
  if (!on || !top.length) {
    return null;
  }
  const shownKey = isoDay(date(offset));
  const shown = byDay[shownKey];
  const most = Math.max(1, ...(shown ?? []).map(dish => dish.high));
  const title = `How much to cook ${day === 0 ? 'today' : 'tomorrow'}`;

  return (
    <>
      <ChefCard accessibilityLabel={`${title}. Opens every dish for the next ${FORECAST_DAYS} days.`} onPress={() => setOpen(true)}>
        <View style={styles.cardHead}>
          <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.cardTitle}>{title}</Text>
          <Icon color={colors.textSecondary} name="chevron-right" size={iconSize.sm} surface={false} />
        </View>
        {top.slice(0, 3).map(dish => (
          <View key={dish.menuItemId} style={styles.line}>
            <Text allowFontScaling={textDefaults.allowFontScaling} numberOfLines={1} style={[styles.dishName, styles.flex]}>{dish.name}</Text>
            <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.about}>about {dish.about}</Text>
          </View>
        ))}
      </ChefCard>

      <ChefSheet onClose={() => setOpen(false)} title="How much to cook" visible={open}>
        <View accessibilityRole="radiogroup" style={styles.chips}>
          {Array.from({length: FORECAST_DAYS}, (_, dayOffset) => {
            const checked = dayOffset === offset;
            const label = dayLabel(dayOffset, date(dayOffset));
            return (
              <Pressable
                key={dayOffset}
                accessibilityLabel={label}
                accessibilityRole="radio"
                accessibilityState={{checked}}
                onPress={() => {
                  setOffset(dayOffset);
                  const key = isoDay(date(dayOffset));
                  if (!byDay[key]) {
                    load(key);
                  }
                }}
                style={[styles.chip, checked && styles.chipOn]}>
                <Text allowFontScaling={textDefaults.allowFontScaling} style={[styles.chipText, checked && styles.chipTextOn]}>{label}</Text>
              </Pressable>
            );
          })}
        </View>
        <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.muted}>
          Based on your last 8 {WEEKDAYS[date(offset).getDay()]}s.
        </Text>
        {shown === undefined ? (
          <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.muted}>Loading…</Text>
        ) : shown.length === 0 ? (
          <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.muted}>Not enough orders on this day yet to say.</Text>
        ) : (
          shown.map(dish => (
            <View key={dish.menuItemId} style={styles.forecastRow}>
              <View style={styles.line}>
                <Text allowFontScaling={textDefaults.allowFontScaling} numberOfLines={1} style={[styles.dishName, styles.flex]}>{dish.name}</Text>
                <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.about}>about {dish.about}</Text>
              </View>
              <View
                accessibilityLabel={`Between ${dish.low} and ${dish.high} portions`}
                style={styles.track}>
                <View
                  style={[
                    styles.range,
                    {left: `${(dish.low / most) * 100}%`, width: `${Math.max(((dish.high - dish.low) / most) * 100, 4)}%`},
                  ]}
                />
              </View>
              <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.rangeText}>
                Fewest {dish.low} · most {dish.high}
              </Text>
            </View>
          ))
        )}
      </ChefSheet>
    </>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1, minWidth: 0},
  row: {flexDirection: 'row', gap: spacing.sm},
  cardHead: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginBottom: spacing.xs},
  cardTitle: {flex: 1, color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.bold},
  line: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 28},
  dishName: {color: colors.textPrimary, fontSize: typography.small},
  about: {color: colors.textPrimary, fontSize: typography.small, fontWeight: fontWeight.bold},
  muted: {color: colors.textSecondary, fontSize: typography.small},
  chips: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  chip: {
    minHeight: touchTarget.minimum,
    paddingHorizontal: spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    borderWidth: borderWidth.focus,
    borderColor: colors.border,
    backgroundColor: colors.white,
  },
  chipOn: {borderColor: colors.flameRedAccessible, backgroundColor: colors.errorSoft},
  chipText: {color: colors.textPrimary, fontSize: typography.small, fontWeight: fontWeight.semibold},
  chipTextOn: {color: colors.flameRedAccessible},
  forecastRow: {gap: spacing.xxs},
  track: {height: 8, borderRadius: 4, backgroundColor: colors.surfaceMuted, overflow: 'hidden'},
  range: {position: 'absolute', top: 0, bottom: 0, borderRadius: 4, backgroundColor: colors.flameRedAccessible},
  rangeText: {color: colors.textSecondary, fontSize: 13},
});
