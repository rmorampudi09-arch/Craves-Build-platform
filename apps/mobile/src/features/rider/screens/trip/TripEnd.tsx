// How the trip ended (docs/riders/SCREENS.md 14), as prototype v15: delivered, or failed / cancelled in the same layout.
import React, {useEffect, useRef, useState} from 'react';
import {Animated, Text, View} from 'react-native';
import {Icon} from '../../../../shared/components';
import {useReducedMotionPreference} from '../../../../design/reducedMotion';
import {colors, font, spacing, themedStyles, typography} from '../../theme';
import type {Trip, TripStep} from '../../api/contract';
import {BottomAction} from '../../components/BottomAction';
import {RefusalNotices} from '../../components/RefusalNotices';
import {RiderHeader} from '../../components/RiderHeader';
import {Card, Label, RateRow, RiderScreen} from '../../components/ui';
import {formatClock, formatHoursMinutes, formatRupees} from '../../domain/format';
import {useRiderHome} from '../../state/riderQueries';
import {useStrings} from '../../strings/StringsProvider';
import {payLabel} from '../TripDetailScreen';
import {SyncNote, text} from './parts';

export function TripEnd({
  trip,
  step,
  syncing,
  otpWaiting = false,
  onReport,
  onBack,
}: {
  trip: Trip;
  step: Extract<TripStep, 'DELIVERED' | 'FAILED' | 'CANCELLED'>;
  syncing: boolean;
  /** The customer's OTP is saved and not yet checked by the server: "Delivery saved", not "Trip complete" (P1-05). */
  otpWaiting?: boolean;
  onReport: () => void;
  onBack: () => Promise<unknown> | void;
}) {
  const {strings, language} = useStrings();
  const t = strings.trip;
  const home = useRiderHome().data;
  // shortcut: the contract has no delivery time, so this is when the phone showed the end; use the server's once Trip has one.
  const [endedAt] = useState(Date.now);
  const delivered = step === 'DELIVERED';
  // A delivery the server has checked: the green tick and "You earned". A code still to be checked shows the clock.
  const saved = delivered && otpWaiting;
  const done = delivered && !otpWaiting;
  // Failed after Craves decided at the door: ops called the customer, so the reason is theirs, in the rider's language.
  // (A rider who wasn't safe and left, from an app before 1.4.4, keeps their own reason.)
  const reason = step === 'FAILED' && trip.opsCheckSince && trip.cancelReason !== 'UNSAFE'
    ? t.opsDecided
    : trip.cancelReason
      ? (t.failReasons as Record<string, string>)[trip.cancelReason] ?? trip.cancelReason
      : undefined;
  const lines = trip.payLines ?? [];
  // A cancelled trip with nothing paid has no pay for ops to check.
  const paidSomething = step !== 'CANCELLED' || lines.length > 0;
  const endClock = formatClock(trip.finishedAt ?? endedAt);
  const subs = done
    ? [t.deliveredToAt(trip.customer.firstName, endClock), syncing ? t.linesPending : t.addedToday]
    : saved
      ? [t.deliverySavedBody]
      : [reason, paidSomething ? t.failedNote : undefined];

  return (
    <RiderScreen
      plain
      header={<RiderHeader title={saved ? undefined : delivered ? t.completeTitle : t.endedTitle} tripId={trip.tripId} chip={false} help />}
      testID="rider-trip-end"
      footer={
        <View style={styles.footer}>
          <BottomAction label={t.backToWaiting} variant={delivered ? 'go' : 'primary'} onPress={onBack} testID="rider-back-to-waiting" />
          <BottomAction label={t.report} variant="ghost" onPress={onReport} testID="rider-report" />
        </View>
      }>
      <View style={styles.hero}>
        <Ring done={done} />
        {done ? (
          <View style={styles.earned}>
            <Text style={styles.earnedLabel}>{t.youEarned}</Text>
            <Text style={styles.amount} testID="rider-earned" {...{paise: trip.payPaise}}>
              {formatRupees(trip.payPaise)}
            </Text>
          </View>
        ) : (
          <>
            <Text accessibilityRole="header" style={[text.title, text.center]}>
              {saved ? t.deliverySavedTitle : step === 'FAILED' ? t.failedTitle : t.cancelledTitle}
            </Text>
            {step === 'CANCELLED' ? null : (
              <Text style={styles.amountHeld} testID="rider-earned" {...{paise: trip.payPaise}}>
                {formatRupees(trip.payPaise)}
              </Text>
            )}
          </>
        )}
        {subs.filter(Boolean).map(line => (
          <Text key={line} style={[text.sub, text.center]}>
            {line}
          </Text>
        ))}
        <SyncNote show={syncing} />
      </View>
      <RefusalNotices tripId={trip.tripId} />
      {paidSomething ? (
        <View style={styles.lines}>
          {/* One amount, above, for a finished trip: its parts are never listed. A cancelled trip has no total, so it
              shows only the lines the server paid; the app never adds them up. */}
          {step === 'CANCELLED'
            ? lines.map((line, i) => (
                <RateRow key={`${i}-${line.label}`} label={payLabel(line, strings.pay.final, language)} value={formatRupees(line.amountPaise)} />
              ))
            : null}
          {trip.rateCardVersion || trip.offerPayPaise !== undefined ? (
            <Text style={text.small}>
              {[
                trip.rateCardVersion ? t.rateCardNote(trip.rateCardVersion) : null,
                trip.offerPayPaise !== undefined ? t.offerSaid(formatRupees(trip.offerPayPaise)) : null,
              ]
                .filter(Boolean)
                .join(' ')}
            </Text>
          ) : null}
        </View>
      ) : null}
      {home && !syncing ? (
        <Card style={styles.today}>
          <View style={styles.todayLeft}>
            <Label>{t.today}</Label>
            <Text style={[text.body, text.secondary]}>
              {home.todayOnlineMinutes === undefined
                ? t.todayTrips(home.todayTrips)
                : t.todayLine(home.todayTrips, formatHoursMinutes(home.todayOnlineMinutes))}
            </Text>
          </View>
          <Text style={[text.heading, styles.tabular]}>{formatRupees(home.todayEarningsPaise)}</Text>
        </Card>
      ) : null}
    </RiderScreen>
  );
}

/**
 * The finish, as drawn: a 96 dp circle that springs in once, green with a white tick for a delivery, dark with a clock
 * when it ended another way or waits for a check; still when the phone asks for less motion. Decoration only: the
 * words beside it say what happened.
 */
function Ring({done}: {done: boolean}) {
  const reduceMotion = useReducedMotionPreference();
  const scale = useRef(new Animated.Value(0.6)).current;
  useEffect(() => {
    if (reduceMotion) {
      scale.setValue(1);
      return undefined;
    }
    // The preference reads as "reduce" until it loads, so start small again once it says motion is fine.
    scale.setValue(0.6);
    const spring = Animated.spring(scale, {toValue: 1, friction: 5, tension: 140, useNativeDriver: true});
    spring.start();
    return () => spring.stop();
  }, [reduceMotion, scale]);
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.ring, done ? styles.ringDone : styles.ringWait, {transform: [{scale}]}]}
      testID={done ? 'rider-done-tick' : 'rider-end-clock'}>
      <Icon name={done ? 'check' : 'clock-outline'} size={46} color={done ? colors.white : colors.onInverse} surface={false} />
    </Animated.View>
  );
}

const styles = themedStyles(c => ({
  hero: {alignItems: 'center', gap: 10, paddingTop: spacing.lg},
  ring: {width: 96, height: 96, borderRadius: 48, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.xs},
  // The green of Navigate and Back to waiting, Day or Night.
  ringDone: {backgroundColor: c.doneHead},
  ringWait: {backgroundColor: c.inverse},
  earned: {alignItems: 'center'},
  earnedLabel: {fontFamily: font.bold, fontSize: typography.body, color: c.textSecondary},
  amount: {fontFamily: font.display, fontSize: typography.money, color: c.textPrimary, fontVariant: ['tabular-nums']},
  amountHeld: {fontFamily: font.display, fontSize: typography.hero, color: c.textPrimary, fontVariant: ['tabular-nums']},
  lines: {gap: spacing.xs},
  today: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  todayLeft: {flex: 1, gap: spacing.xxs},
  tabular: {fontVariant: ['tabular-nums']},
  footer: {gap: spacing.xs},
}));
