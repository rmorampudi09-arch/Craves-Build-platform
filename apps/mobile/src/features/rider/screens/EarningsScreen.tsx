import React, {memo, useCallback, useState} from 'react';
import {Pressable, Text, View, type DimensionValue} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import {FlashList} from '@shopify/flash-list';
import {SafeAreaView} from 'react-native-safe-area-context';
import {LoadingIndicator, SkeletonBlock} from '../../../shared/components';
import {colors, font, spacing, themedStyles, typography, useRiderTheme} from '../theme';
import type {EarningsRange, TripEarning} from '../api/contract';
import {BottomAction} from '../components/BottomAction';
import {PayoutRow} from '../components/LinkRow';
import {Segmented} from '../components/Choices';
import {RiderHeader} from '../components/RiderHeader';
import {StateCard} from '../components/StateCard';
import {StatusBadge} from '../components/StatusBadge';
import {formatClock, formatDay, formatHoursMinutes, formatKm, formatRupees} from '../domain/format';
import type {RiderNav} from '../navigation';
import {useEarnings, usePayouts, useProfile, useRiderHome} from '../state/riderQueries';
import {useStrings} from '../strings/StringsProvider';
import {LoadFailed} from './TripDetailScreen';

type EarningsStrings = ReturnType<typeof useStrings>['strings']['earnings'];

/** One trip, as drawn: the route, then when and how far, the server's amount and its status on the right. Memoised for 200-row lists. */
const TripRow = memo(function TripRowView({
  item,
  withDay,
  e,
  onOpen,
}: {
  item: TripEarning;
  withDay: boolean;
  e: EarningsStrings;
  onOpen: (tripId: string) => void;
}) {
  useRiderTheme(); // memo: re-render on a Day/Night switch
  const route = e.route(item.kitchenArea, item.customerLocality);
  const time = formatClock(item.completedAt);
  const when = withDay ? `${e.weekdays[new Date(item.completedAt).getDay()]} ${formatDay(item.completedAt)}, ${time}` : time;
  // One amount per trip, on the right: its parts (wait, tip, rain) are never listed.
  const sub = [when, formatKm(item.dropDistanceM), ...(item.status === 'HELD' ? [e.seeWhy] : [])].join(' · ');
  const amount = formatRupees(item.amountPaise);
  const status = e.status[item.status];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${route}, ${sub}, ${amount}, ${status}`}
      onPress={() => onOpen(item.tripId)}
      style={({pressed}) => [styles.row, pressed && styles.pressed]}
      testID={`earning-${item.tripId}`}>
      <View style={styles.rowText}>
        <Text style={styles.rowTitle}>{route}</Text>
        <Text style={styles.meta}>{sub}</Text>
      </View>
      <View style={styles.rowEnd}>
        <Text style={styles.amount}>{amount}</Text>
        <StatusBadge status={item.status} label={status} compact />
      </View>
    </Pressable>
  );
});

/** Today / This week, as drawn; Payouts is the row under the total. */
function RangeSwitch({value, onChange, e}: {value: EarningsRange; onChange: (range: EarningsRange) => void; e: EarningsStrings}) {
  return (
    <Segmented<EarningsRange>
      value={value}
      options={[
        {value: 'today', label: e.today},
        {value: 'week', label: e.week},
      ]}
      onChange={onChange}
      label={e.range}
      role="tab"
      testID="rider-range"
    />
  );
}

/** The first trip on hold, as drawn: what the server says, by when a person decides, and the way to add the rider's side. */
function HoldCard({item, e, onAddSide}: {item: TripEarning; e: EarningsStrings; onAddSide: () => void}) {
  const day = item.releaseOn ? `${e.weekdays[new Date(item.releaseOn).getDay()]} ${formatDay(item.releaseOn)}` : null;
  return (
    <View style={styles.hold} testID="rider-earnings-hold">
      <View style={styles.spread}>
        <Text style={styles.holdTitle}>{e.onHold(e.route(item.kitchenArea, item.customerLocality))}</Text>
        <Text style={[styles.holdTitle, styles.tabular]}>{formatRupees(item.amountPaise)}</Text>
      </View>
      <Text style={styles.holdBody}>{[item.holdReason, day ? e.reviewBy(day) : null, e.nothingElse].filter(Boolean).join(' ')}</Text>
      <BottomAction label={e.addSide} variant="outline" size="compact" onPress={onAddSide} style={styles.holdButton} testID="rider-earnings-add-side" />
    </View>
  );
}

/** Monday 0 to Sunday 6 in India time: the server's week runs Monday to Monday IST, whatever the phone's zone. */
const istWeekday = (ms: number) => (new Date(ms + 330 * 60_000).getUTCDay() + 6) % 7;

/**
 * The week's pay by day, Monday first, as drawn: today's bar flame red, a day without pay a stub. Drawn only from the
 * trips on screen, so only once every page is here and the days add up to the server's total (held pay included);
 * otherwise no bars rather than wrong ones.
 */
function WeekBars({trips, totalPaise, e}: {trips: TripEarning[]; totalPaise: number; e: EarningsStrings}) {
  const days = [0, 0, 0, 0, 0, 0, 0];
  trips.forEach(trip => {
    days[istWeekday(Date.parse(trip.completedAt))] += trip.amountPaise;
  });
  // A day below zero (an adjustment) can't be drawn as pay.
  if (days.reduce((a, b) => a + b, 0) !== totalPaise || days.some(paise => paise < 0)) {
    return null;
  }
  const max = Math.max(...days, 1);
  const today = istWeekday(Date.now());
  const names = [1, 2, 3, 4, 5, 6, 0].map(day => e.weekdays[day]);
  // TalkBack hears the days so far, today by name.
  const spoken = days.slice(0, today + 1).map((paise, i) => `${i === today ? e.today : names[i]} ${formatRupees(paise)}`);
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={`${e.byDay}: ${spoken.join(', ')}`}
      style={styles.bars}
      testID="rider-earnings-bars">
      {days.map((paise, i) => {
        // A day without pay keeps a 4 dp stub, so the week still reads as seven days.
        const height: DimensionValue = paise ? `${Math.max(6, Math.round((paise / max) * 100))}%` : 4;
        return (
          <View key={names[i]} style={styles.barColumn}>
            <View style={styles.barTrack}>
              <View style={[styles.bar, {height}, i === today ? styles.barToday : paise ? null : styles.barEmpty]} />
            </View>
            <Text adjustsFontSizeToFit numberOfLines={1} style={[styles.barDay, i === today && styles.barDayToday]}>
              {names[i]}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

function RowsSkeleton() {
  return (
    <View testID="rider-earnings-loading">
      {[0, 1, 2, 3, 4].map(row => (
        <View key={row} style={styles.row}>
          <View style={styles.rowText}>
            <SkeletonBlock width="62%" height={16} />
            <SkeletonBlock width="28%" height={13} />
          </View>
          <SkeletonBlock width={48} height={16} />
        </View>
      ))}
    </View>
  );
}

export function EarningsScreen() {
  const {strings} = useStrings();
  const e = strings.earnings;
  const navigation = useNavigation<RiderNav>();
  const [range, setRange] = useState<EarningsRange>('today');
  const earnings = useEarnings(range);
  const home = useRiderHome().data;
  const profile = useProfile().data;
  const payouts = usePayouts().data;
  const trips = earnings.data?.pages.flatMap(page => page.trips) ?? [];
  const first = earnings.data?.pages[0];
  const open = useCallback((tripId: string) => navigation.navigate('TripDetail', {tripId}), [navigation]);
  const held = trips.find(item => item.status === 'HELD');
  // "5 trips · 2 h 36 min online · ₹184 per online hour": today's online time and rate come with Home; the week has only its count.
  const summary = [
    earnings.hasNextPage ? null : e.trips(trips.length),
    range === 'today' && home?.todayOnlineMinutes ? e.onlineFor(formatHoursMinutes(home.todayOnlineMinutes)) : null,
    range === 'today' && home?.todayPerHourPaise !== undefined ? e.perOnlineHour(formatRupees(home.todayPerHourPaise)) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const lastPaid = payouts?.payouts.find(payout => payout.status === 'PAID');

  const top = (
    <View style={styles.top}>
      <RangeSwitch value={range} onChange={setRange} e={e} />
      {first ? (
        <View style={styles.summary}>
          <Text accessibilityRole="header" style={styles.total} testID="rider-earnings-total">
            {(range === 'today' ? e.todayTotal : e.weekTotal)(formatRupees(first.totalPaise))}
          </Text>
          {/* Counted only once every page is here, so it never undercounts. */}
          {summary ? <Text style={styles.trips}>{summary}</Text> : null}
          {range === 'week' && !earnings.hasNextPage ? <WeekBars trips={trips} totalPaise={first.totalPaise} e={e} /> : null}
          {range === 'today' && home?.fleetPerHourPaise !== undefined ? <Text style={styles.meta}>{e.fleetLine(formatRupees(home.fleetPerHourPaise))}</Text> : null}
        </View>
      ) : earnings.isLoading ? (
        <SkeletonBlock width="40%" height={32} />
      ) : null}
      {held ? <HoldCard item={held} e={e} onAddSide={() => navigation.navigate('Notice')} /> : null}
      <PayoutRow testID="rider-earnings-payout" always />
    </View>
  );
  // "Paid every Monday to HDFC ···4417. Last payout Mon 27 Oct, ₹2,640, UTR …": only the parts the server has sent.
  const payoutLine = [
    profile?.payoutAccountMasked ? e.paidEvery(profile.payoutAccountMasked) : null,
    lastPaid?.paidAt
      ? e.lastPayout(`${e.weekdays[new Date(lastPaid.paidAt).getDay()]} ${formatDay(lastPaid.paidAt)}`, formatRupees(lastPaid.amountPaise), lastPaid.utr)
      : null,
    e.freeWithdraw,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <SafeAreaView edges={['top']} style={styles.screen} testID="rider-earnings">
      <RiderHeader title={e.title} chip={false} help />
      <FlashList
        data={trips}
        keyExtractor={item => item.tripId}
        renderItem={({item}) => <TripRow item={item} withDay={range === 'week'} e={e} onOpen={open} />}
        ListHeaderComponent={top}
        ListEmptyComponent={
          earnings.isLoading ? (
            <RowsSkeleton />
          ) : earnings.isError ? (
            <View style={styles.pad}>
              <LoadFailed error={earnings.error} onRetry={earnings.refetch} />
            </View>
          ) : (
            <View style={styles.pad}>
              <StateCard icon="moped" title={e.empty} body={e.emptyHint} testID="rider-earnings-empty" />
            </View>
          )
        }
        ListFooterComponent={
          earnings.isFetchingNextPage ? (
            <View style={styles.pad}>
              <LoadingIndicator accessibilityLabel={e.loadingMore} color={colors.textSecondary} size="small" />
            </View>
          ) : earnings.isFetchNextPageError ? (
            <View style={styles.pad}>
              <BottomAction label={strings.common.retry} variant="outline" onPress={() => earnings.fetchNextPage()} />
            </View>
          ) : earnings.hasNextPage ? null : (
            <Text style={[styles.meta, styles.pad]} testID="rider-earnings-payout-line">
              {payoutLine}
            </Text>
          )
        }
        onEndReached={() => earnings.hasNextPage && !earnings.isFetchingNextPage && earnings.fetchNextPage()}
        onEndReachedThreshold={0.5}
      />
    </SafeAreaView>
  );
}

const styles = themedStyles(c => ({
  screen: {flex: 1, backgroundColor: c.surface},
  top: {gap: 14, paddingHorizontal: spacing.lg, paddingTop: spacing.xs, paddingBottom: spacing.sm},
  summary: {gap: spacing.xxs},
  total: {fontSize: typography.hero, fontFamily: font.bold, color: c.textPrimary, fontVariant: ['tabular-nums']},
  bars: {flexDirection: 'row', gap: spacing.xs, height: 110, marginTop: spacing.xs},
  barColumn: {flex: 1, alignItems: 'center', gap: 4},
  barTrack: {flex: 1, alignSelf: 'stretch', justifyContent: 'flex-end'},
  bar: {borderTopLeftRadius: 6, borderTopRightRadius: 6, borderBottomLeftRadius: 2, borderBottomRightRadius: 2, backgroundColor: c.borderInteractive},
  barToday: {backgroundColor: c.flameRed},
  barEmpty: {backgroundColor: c.border},
  barDay: {fontSize: typography.tiny, fontFamily: font.bold, color: c.textSecondary},
  barDayToday: {color: c.textPrimary},
  trips: {fontFamily: font.regular, fontSize: typography.body, color: c.textSecondary},
  spread: {flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm},
  // The hold card as drawn: an amber frame, the title in amber, the body quiet, the way to add the rider's side.
  hold: {borderWidth: 2, borderColor: c.warningText, borderRadius: 18, paddingVertical: 12, paddingHorizontal: 14, gap: 6},
  holdTitle: {flexShrink: 1, fontSize: typography.body, fontFamily: font.bold, color: c.warningText},
  holdBody: {fontFamily: font.semibold, fontSize: typography.small, color: c.textSecondary},
  holdButton: {marginTop: 4},
  tabular: {fontVariant: ['tabular-nums']},
  row: {
    minHeight: 69,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.lg,
    paddingVertical: 10,
    borderTopWidth: 1.5,
    borderTopColor: c.border,
    backgroundColor: c.surface,
  },
  pressed: {backgroundColor: c.muted},
  rowText: {flex: 1, gap: spacing.xxs},
  rowTitle: {fontSize: 15, fontFamily: font.bold, color: c.textPrimary},
  meta: {fontFamily: font.regular, fontSize: typography.small, color: c.textSecondary},
  rowEnd: {alignItems: 'flex-end', gap: spacing.xxs},
  amount: {fontSize: typography.body, fontFamily: font.bold, color: c.textPrimary, fontVariant: ['tabular-nums']},
  pad: {paddingHorizontal: spacing.lg, paddingVertical: spacing.md, gap: spacing.xxs},
}));
