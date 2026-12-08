import React, {useState} from 'react';
import {Alert, Text, View} from 'react-native';
import {useQueryClient} from '@tanstack/react-query';
import {Icon} from '../../../shared/components';
import {colors, font, iconSize, spacing, themedStyles, typography} from '../theme';
import type {Payout} from '../api/contract';
import {idempotencyKey, riderApi} from '../api/riderApi';
import {Banner} from '../components/Banner';
import {BottomAction} from '../components/BottomAction';
import {RiderField} from '../components/RiderField';
import {RiderHeader} from '../components/RiderHeader';
import {CardsSkeleton, StateCard} from '../components/StateCard';
import {StatusBadge} from '../components/StatusBadge';
import {Card, RiderScreen} from '../components/ui';
import {formatClock, formatDay, formatRupees, istDay} from '../domain/format';
import {riderMessage} from '../domain/problem';
import {useRiderShell} from '../navigation';
import {riderKeys, usePayouts, useProfile, useRiderHome, useRiderMe} from '../state/riderQueries';
import {useStrings} from '../strings/StringsProvider';
import {PayoutAccountCard} from './SignUpForms';
import {LoadFailed, ReportProblem} from './TripDetailScreen';

/** "347.5" or "1,200" in paise; null for anything that isn't rupees with at most two decimals. */
export function paiseOf(text: string): number | null {
  const clean = text.replace(/[,\s₹]/g, '');
  return /^\d{1,7}(\.\d{1,2})?$/.test(clean) ? Math.round(Number(clean) * 100) : null;
}

export function PayoutsScreen() {
  const {strings, language} = useStrings();
  const p = strings.payouts;
  const {riderId} = useRiderShell();
  const queryClient = useQueryClient();
  const me = useRiderMe().data;
  const features = me?.features;
  const payouts = usePayouts();
  const profile = useProfile().data;
  const account = profile?.payoutAccountMasked;
  const todayPaise = useRiderHome().data?.todayEarningsPaise;
  const [withdrawal, setWithdrawal] = useState<{done: true} | {error: string} | null>(null);
  const withdrawable = payouts.data?.withdrawablePaise ?? 0;
  // The wallet goes down only when the bank has paid; a server from before the wallet sends only what can be withdrawn.
  const wallet = payouts.data?.walletPaise ?? withdrawable;
  const onTheWayPaise = payouts.data?.onTheWayPaise ?? 0;
  const left = payouts.data?.withdrawalsLeftToday;
  const perDay = payouts.data?.withdrawalsPerDay;
  const minPaise = payouts.data?.minWithdrawalPaise ?? 0;
  // The amount the rider typed, in rupees; until they type, everything that can be withdrawn.
  const [typed, setTyped] = useState<string | null>(null);
  const amount = typed === null ? withdrawable : paiseOf(typed);
  const amountOk = amount !== null && amount > 0 && amount >= minPaise && amount <= withdrawable;
  const withWeekday = (value: string) => `${strings.earnings.weekdays[new Date(value).getDay()]} ${formatDay(value)}`;

  async function request(paise: number) {
    try {
      // One key per IST day, withdrawal of the day and amount. The server keeps it only for a withdrawal it accepted: a
      // retry after a lost answer gets "requested" again, a refusal can be tried again, and a later withdrawal of the same
      // amount that day is a new one (fewer are left), not the first one's key again.
      const turn = left === undefined ? '' : `${left}-`;
      await riderApi.requestWithdrawal(paise, idempotencyKey('withdraw', `${istDay()}-${turn}${paise}`, riderId));
      setWithdrawal({done: true});
      setTyped(null);
    } catch (error) {
      setWithdrawal({error: riderMessage(error, strings, language)});
    } finally {
      queryClient.invalidateQueries({queryKey: riderKeys.payouts});
    }
  }

  function withdraw() {
    if (!amountOk) {
      return;
    }
    Alert.alert(p.withdraw(formatRupees(amount)), p.withdrawConfirm, [
      {text: strings.common.cancel, style: 'cancel'},
      {text: p.withdraw(formatRupees(amount)), onPress: () => request(amount)},
    ]);
  }

  const card = (payout: Payout) => (
    <Card key={payout.payoutId}>
      <View style={styles.titleRow}>
        <Text style={[styles.strong, styles.grow]}>{payout.periodLabel}</Text>
        <Text style={styles.amount}>{formatRupees(payout.amountPaise)}</Text>
      </View>
      <View style={styles.statusRow}>
        <StatusBadge status={payout.status} label={p.status[payout.status]} compact />
        {payout.paidAt ? <Text style={styles.meta}>{`${withWeekday(payout.paidAt)}, ${formatClock(payout.paidAt)}`}</Text> : null}
      </View>
      {payout.utr ? <Text style={styles.meta}>{p.utr(payout.utr)}</Text> : null}
      <ReportProblem issue={{payoutId: payout.payoutId}} categories={['PAYOUT_NOT_RECEIVED', 'WRONG_DEDUCTION', 'OTHER']} inCard />
    </Card>
  );

  const list = payouts.data?.payouts ?? [];
  const paid = list.filter(payout => payout.status === 'PAID');
  const onTheWay = list.filter(payout => payout.status !== 'PAID');
  const mayAsk = Boolean(payouts.data && features?.payoutsEnabled !== false && features?.withdrawEnabled && withdrawable > 0);
  const noneLeft = left !== undefined && left <= 0;
  const underMin = withdrawable < minPaise;
  const canAsk = mayAsk && !noneLeft && !underMin;
  const done = Boolean(withdrawal && 'done' in withdrawal);

  // As drawn, the withdrawal waits at the bottom: the button and how it works, or that it was asked for.
  const footer = done ? (
    <Banner tone="success" inset text={p.withdrawDone} testID="rider-withdraw-done" />
  ) : canAsk ? (
    <View style={styles.footer}>
      {withdrawal && 'error' in withdrawal ? <Banner tone="warning" inset text={withdrawal.error} /> : null}
      <BottomAction label={p.withdraw(formatRupees(amountOk ? amount : withdrawable))} disabled={!amountOk} onPress={withdraw} testID="rider-withdraw" />
      <Text style={[styles.meta, styles.centred]} testID="rider-withdraw-note">
        {left !== undefined && perDay !== undefined ? `${p.triesLeft(left, perDay)}. ${p.withdrawFree}` : p.withdrawFree}
      </Text>
    </View>
  ) : payouts.data && features?.payoutsEnabled !== false && features?.withdrawEnabled ? (
    // The button is always there for a rider with a payout account; when it cannot be used, the line under it says why.
    <View style={styles.footer}>
      <BottomAction label={p.withdraw(formatRupees(withdrawable))} disabled onPress={() => undefined} testID="rider-withdraw-off" />
      {withdrawable <= 0 ? (
        <Text style={[styles.meta, styles.centred]} testID="rider-withdraw-nothing">
          {p.nothingYet}
        </Text>
      ) : noneLeft && perDay !== undefined ? (
        <Text style={[styles.meta, styles.centred]} testID="rider-withdraw-none-left">
          {p.noTriesLeft(perDay)}
        </Text>
      ) : (
        <Text style={[styles.meta, styles.centred]} testID="rider-withdraw-under-min">
          {p.minNote(formatRupees(minPaise))}
        </Text>
      )}
    </View>
  ) : undefined;

  return (
    <RiderScreen plain header={<RiderHeader title={p.title} back help />} footer={footer} testID="rider-payouts">
      {features && !features.payoutsEnabled ? (
        <StateCard icon="progress-clock" title={strings.states.notYetTitle} body={p.notStarted} testID="rider-payouts-off" />
      ) : payouts.data ? (
        <>
          <View style={styles.top}>
            <Text style={styles.sub}>{p.canWithdraw}</Text>
            <Text accessibilityRole="header" style={styles.total} testID="rider-withdrawable">
              {formatRupees(wallet)}
            </Text>
            {onTheWayPaise > 0 ? (
              <Text style={styles.sub} testID="rider-on-the-way">
                {p.onTheWayLine(formatRupees(onTheWayPaise))}
              </Text>
            ) : null}
            <Text style={styles.sub}>{p.withdrawNote(todayPaise ? formatRupees(todayPaise) : undefined)}</Text>
          </View>
          {canAsk && !done ? (
            <RiderField
              label={p.amount}
              value={typed ?? (withdrawable % 100 === 0 ? String(withdrawable / 100) : (withdrawable / 100).toFixed(2))}
              onChangeText={setTyped}
              keyboardType="decimal-pad"
              maxLength={10}
              helperText={p.amountHint(formatRupees(Math.max(minPaise, 100)), formatRupees(withdrawable))}
              error={amountOk ? undefined : p.amountBad(formatRupees(Math.max(minPaise, 100)), formatRupees(withdrawable))}
              testID="rider-withdraw-amount"
            />
          ) : null}
          {!features?.withdrawEnabled ? <Banner tone="info" icon={null} inset text={p.withdrawOff} /> : null}
          {payouts.data.nextPayoutOn ? (
            <Card style={styles.iconCard}>
              <Icon name="calendar-blank-outline" size={iconSize.lg} color={colors.textPrimary} surface={false} />
              <View style={styles.iconText}>
                <Text style={styles.strong}>{p.next(withWeekday(payouts.data.nextPayoutOn))}</Text>
                <Text style={styles.note}>{p.nextBody(account)}</Text>
              </View>
            </Card>
          ) : null}
          {/* Where the money goes: the verified account, one sent for checking, and UPI or bank for a new one. */}
          {profile && me ? <PayoutAccountCard key={me.name} profile={profile} kycName={me.name} /> : null}
          {onTheWay.length ? <Text accessibilityRole="header" style={styles.heading}>{p.onTheWay}</Text> : null}
          {onTheWay.map(card)}
          <Text accessibilityRole="header" style={styles.heading}>
            {p.paid}
          </Text>
          {paid.length ? paid.map(card) : <StateCard icon="wallet" title={p.empty} body={p.emptyHint} testID="rider-payouts-empty" />}
          <Text style={styles.meta}>{p.failedNote}</Text>
          <Text style={[styles.meta, styles.centred]}>{p.noFees}</Text>
        </>
      ) : payouts.isError ? (
        <LoadFailed error={payouts.error} onRetry={payouts.refetch} />
      ) : (
        <CardsSkeleton cards={3} testID="rider-payouts-loading" />
      )}
    </RiderScreen>
  );
}

const styles = themedStyles(c => ({
  meta: {fontFamily: font.regular, fontSize: typography.small, color: c.textSecondary},
  note: {fontFamily: font.regular, fontSize: typography.body, color: c.textSecondary},
  centred: {textAlign: 'center'},
  // The title as drawn: the amount and what it is, then one plain line.
  top: {gap: 6},
  total: {fontSize: typography.hero, fontFamily: font.bold, color: c.textPrimary, fontVariant: ['tabular-nums']},
  sub: {fontFamily: font.semibold, fontSize: 15, color: c.textSecondary},
  footer: {gap: spacing.xs},
  iconCard: {flexDirection: 'row', alignItems: 'flex-start', gap: 10},
  iconText: {flex: 1, gap: spacing.xxs},
  // Section names as drawn: small, bold and quiet.
  heading: {fontSize: typography.small, fontFamily: font.bold, color: c.textSecondary, marginTop: spacing.xs},
  titleRow: {flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm},
  strong: {fontSize: typography.body, fontFamily: font.bold, color: c.textPrimary},
  grow: {flex: 1},
  amount: {fontSize: typography.heading, fontFamily: font.bold, color: c.textPrimary, fontVariant: ['tabular-nums']},
  statusRow: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm},
}));
