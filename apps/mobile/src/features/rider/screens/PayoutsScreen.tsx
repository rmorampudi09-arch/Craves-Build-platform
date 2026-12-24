import React, {useState} from 'react';
import {Alert, Pressable, Text, View} from 'react-native';
import {useQueryClient} from '@tanstack/react-query';
import {Icon} from '../../../shared/components';
import {colors, font, iconSize, spacing, themedStyles, touchTarget, typography} from '../theme';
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

const inRupees = (paise: number) => (paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2));

/** One payout: what it was for, how much and when. A tap shows its bank reference and the way to report a problem. */
function PayoutCard({payout, startOpen}: {payout: Payout; startOpen: boolean}) {
  const {strings} = useStrings();
  const p = strings.payouts;
  const [open, setOpen] = useState(startOpen);
  return (
    <Card>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{expanded: open}}
        onPress={() => setOpen(value => !value)}
        style={styles.payout}
        testID={`rider-payout-${payout.payoutId}`}>
        <View style={styles.titleRow}>
          <Text style={[styles.strong, styles.grow]}>{payout.periodLabel}</Text>
          <Text style={styles.amount}>{formatRupees(payout.amountPaise)}</Text>
        </View>
        <View style={styles.statusRow}>
          <StatusBadge status={payout.status} label={p.status[payout.status]} compact />
          <View style={styles.grow}>
            {payout.paidAt ? (
              <Text style={styles.meta}>
                {`${strings.earnings.weekdays[new Date(payout.paidAt).getDay()]} ${formatDay(payout.paidAt)}, ${formatClock(payout.paidAt)}`}
              </Text>
            ) : null}
          </View>
          <View style={open && styles.turned}>
            <Icon name="chevron-right" size={iconSize.sm} color={colors.textSecondary} surface={false} />
          </View>
        </View>
      </Pressable>
      {open ? (
        <>
          {payout.status === 'FAILED' ? <Text style={styles.note}>{p.failedNote}</Text> : null}
          {payout.utr ? <Text style={styles.meta}>{p.utr(payout.utr)}</Text> : null}
          <ReportProblem issue={{payoutId: payout.payoutId}} categories={['PAYOUT_NOT_RECEIVED', 'WRONG_DEDUCTION', 'OTHER']} inCard />
        </>
      ) : null}
    </Card>
  );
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

  const list = payouts.data?.payouts ?? [];
  const onTheWay = list.filter(payout => payout.status === 'SCHEDULED' || payout.status === 'PROCESSING');
  const past = list.filter(payout => !onTheWay.includes(payout));
  // Newest first. A payout that just failed needs the rider, so it is open; an older one is history.
  const card = (payout: Payout) => <PayoutCard key={payout.payoutId} payout={payout} startOpen={payout === list[0] && payout.status === 'FAILED'} />;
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
            {todayPaise ? <Text style={styles.sub}>{p.notReady(formatRupees(todayPaise))}</Text> : null}
          </View>
          {!canAsk || done ? null : typed === null ? (
            <BottomAction
              label={p.otherAmount}
              variant="ghost"
              size="compact"
              onPress={() => setTyped(inRupees(withdrawable))}
              style={styles.link}
              testID="rider-withdraw-other"
            />
          ) : (
            <RiderField
              label={p.amount}
              value={typed}
              onChangeText={setTyped}
              keyboardType="decimal-pad"
              maxLength={10}
              helperText={p.amountHint(formatRupees(Math.max(minPaise, 100)), formatRupees(withdrawable))}
              error={amountOk ? undefined : p.amountBad(formatRupees(Math.max(minPaise, 100)), formatRupees(withdrawable))}
              testID="rider-withdraw-amount"
            />
          )}
          {!features?.withdrawEnabled ? <Banner tone="info" icon={null} inset text={p.withdrawOff} /> : null}
          {payouts.data.nextPayoutOn ? (
            <Card style={styles.iconCard}>
              <Icon name="calendar-blank-outline" size={iconSize.lg} color={colors.textPrimary} surface={false} />
              <Text style={[styles.sub, styles.grow]}>
                {p.next(`${strings.earnings.weekdays[new Date(payouts.data.nextPayoutOn).getDay()]} ${formatDay(payouts.data.nextPayoutOn)}`)}
              </Text>
            </Card>
          ) : null}
          {/* Where the money goes: the verified account, one sent for checking, and a form for a new bank account. */}
          {profile && me ? <PayoutAccountCard key={me.name} profile={profile} kycName={me.name} /> : null}
          {onTheWay.length ? <Text accessibilityRole="header" style={styles.heading}>{p.onTheWay}</Text> : null}
          {onTheWay.map(card)}
          <Text accessibilityRole="header" style={styles.heading}>
            {p.paid}
          </Text>
          {past.length ? past.map(card) : <StateCard icon="wallet" title={p.empty} body={p.emptyHint} testID="rider-payouts-empty" />}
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
  iconCard: {flexDirection: 'row', alignItems: 'center', gap: 10},
  link: {alignSelf: 'flex-start', paddingHorizontal: 0},
  // Section names as drawn: small, bold and quiet.
  heading: {fontSize: typography.small, fontFamily: font.bold, color: c.textSecondary, marginTop: spacing.xs},
  payout: {gap: spacing.xs, minHeight: touchTarget.minimum, justifyContent: 'center'},
  turned: {transform: [{rotate: '90deg'}]},
  titleRow: {flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm},
  strong: {fontSize: typography.body, fontFamily: font.bold, color: c.textPrimary},
  grow: {flex: 1},
  amount: {fontSize: typography.heading, fontFamily: font.bold, color: c.textPrimary, fontVariant: ['tabular-nums']},
  statusRow: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm},
}));
