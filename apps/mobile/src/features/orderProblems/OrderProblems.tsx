import React from 'react';
import {Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import {useQuery} from '@tanstack/react-query';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {createPrivateQueryKey} from '../../app/query/queryKeys';
import {useAppSelector} from '../../app/store/hooks';
import {useAdvancedFeature} from '../../core/advanced/advancedFeatures';
import {borderWidth, colors, fontWeight, iconSize, radius, spacing, touchTarget, typography} from '../../design/tokens';
import {Button} from '../../shared/components/Button';
import {Icon} from '../../shared/components/Icon';
import {KeyboardSpace} from '../../shared/components/KeyboardSpace';
import {formatPrice} from '../../shared/format/rupees';
import {
  PROBLEM_KINDS,
  PROBLEM_TEXT_LIMIT,
  REPORTABLE_STATUSES,
  orderProblemsApi,
  problemFailureText,
  problemLabel,
  typedPaise,
  windowText,
  type OrderProblem,
} from './orderProblemsApi';
import {usePageMargin} from '../../shared/components/WideLayout';

function useProblems(role: 'CUSTOMER' | 'CHEF', orderId: string, wanted: boolean) {
  const on = useAdvancedFeature('trust');
  const userId = useAppSelector(state => state.auth?.identity?.id ?? null);
  const key = (domain: string) =>
    userId ? createPrivateQueryKey(domain, {userId, role, entityId: orderId}) : (['craves', 'v1', 'private', domain, 'signed-out'] as const);
  const enabled = on && wanted && userId !== null;
  const problems = useQuery({
    queryKey: key('order-problems'),
    queryFn: () => (role === 'CHEF' ? orderProblemsApi.chef(orderId) : orderProblemsApi.mine(orderId)),
    enabled,
  });
  const hours = useQuery({
    queryKey: key('order-problem-window'),
    queryFn: () => orderProblemsApi.windowHours(),
    enabled: enabled && role === 'CUSTOMER',
  });
  return {enabled, problems: problems.data, hours: hours.data ?? null, refetch: problems.refetch};
}

export interface OrderProblemCardProps {
  order: {id: string; status: string; updatedAt: string};
  /** "#7F6392A6 from sai" */
  title: string;
  /** What the customer paid, as shown on the order. */
  total: string;
}

/** On an order that is over: report a problem, see what was reported and what Craves decided. */
export function OrderProblemCard({order, title, total}: OrderProblemCardProps) {
  const {enabled, problems, hours, refetch} = useProblems('CUSTOMER', order.id, REPORTABLE_STATUSES.has(order.status));
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  if (!enabled || !problems) {
    return null;
  }
  const shown = problems.filter(problem => problem.status !== 'WITHDRAWN');
  const inTime = hours !== null && Date.now() < Date.parse(order.updatedAt) + hours * 3_600_000;
  const canReport = inTime && !problems.some(problem => problem.status !== 'WITHDRAWN');
  if (!shown.length && !canReport) {
    return null;
  }
  const withdraw = (problem: OrderProblem) => {
    setBusy(true);
    setError('');
    orderProblemsApi
      .withdraw(problem.id)
      .then(() => refetch(), failure => setError(problemFailureText(failure)))
      .finally(() => setBusy(false));
  };
  return (
    <View style={styles.card}>
      {shown.map(problem => (
        <View key={problem.id} style={styles.block}>
          <View style={styles.row}>
            <Text style={[styles.heading, styles.flex]}>You reported: {problemLabel(problem.category)}</Text>
            <Text style={[styles.state, problem.status === 'RESOLVED' && styles.good]}>{STATES[problem.status]}</Text>
          </View>
          <Text style={styles.muted}>
            {problem.status === 'OPEN' ? 'Craves is looking at it with the chef’s side. The decision comes here.' : `“${problem.decisionNote ?? ''}”`}
          </Text>
          {problem.refundPaise ? <Text style={styles.text}>Craves decided to send back {formatPrice(problem.refundPaise / 100)}.</Text> : null}
          {problem.status === 'OPEN' ? <Button label="Take back my report" loading={busy} onPress={() => withdraw(problem)} variant="outline" /> : null}
        </View>
      ))}
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      {canReport ? (
        <>
          <Text style={styles.heading}>Something wrong with this order?</Text>
          <Text style={styles.muted}>You can report it {windowText(hours)} of delivery.</Text>
          <Button label="Report a problem" onPress={() => setOpen(true)} variant="outline" />
          <ReportProblemModal
            hours={hours}
            onClose={() => setOpen(false)}
            onSent={() => {
              setOpen(false);
              void refetch();
            }}
            orderId={order.id}
            title={title}
            total={total}
            visible={open}
          />
        </>
      ) : null}
    </View>
  );
}

const STATES = {OPEN: 'Sent', RESOLVED: 'Resolved', REJECTED: 'Not accepted', WITHDRAWN: 'Taken back'} as const;

function ReportProblemModal({
  visible, orderId, title, total, hours, onClose, onSent,
}: {
  visible: boolean;
  orderId: string;
  title: string;
  total: string;
  hours: number;
  onClose: () => void;
  onSent: () => void;
}) {
  const insets = useSafeAreaInsets();
  const pageMargin = usePageMargin();
  const [kind, setKind] = React.useState<string | null>(null);
  const [details, setDetails] = React.useState('');
  const [amount, setAmount] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const claimed = amount.trim() ? typedPaise(amount) : null;
  const badAmount = amount.trim().length > 0 && !claimed;
  const ready = kind !== null && details.trim().length > 0 && !badAmount && !busy;
  const close = () => {
    if (!busy) onClose();
  };
  const send = () => {
    if (!ready || !kind) return;
    setBusy(true);
    setError('');
    orderProblemsApi
      .report({orderId, category: kind, description: details, claimedPaise: claimed})
      .then(onSent, failure => setError(problemFailureText(failure)))
      .finally(() => setBusy(false));
  };
  return (
    <Modal animationType="slide" onRequestClose={close} visible={visible}>
      <KeyboardSpace style={[styles.page, {paddingTop: insets.top, paddingHorizontal: pageMargin}]}>
        <View style={styles.header}>
          <Pressable accessibilityLabel="Close" accessibilityRole="button" onPress={close} style={styles.iconButton}>
            <Icon color={colors.textPrimary} name="arrow-left" size={iconSize.md} surface={false} />
          </Pressable>
          <Text accessibilityRole="header" style={styles.title}>Problem with order</Text>
        </View>
        <ScrollView
          contentContainerStyle={[styles.body, {paddingBottom: insets.bottom + spacing.xl}]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          <View>
            <Text style={styles.heading}>{title}</Text>
            <Text style={styles.muted}>You paid {total}</Text>
          </View>
          <Text style={styles.label}>What went wrong?</Text>
          <View accessibilityRole="radiogroup" style={styles.chips}>
            {PROBLEM_KINDS.map(item => {
              const checked = item.code === kind;
              return (
                <Pressable
                  key={item.code}
                  accessibilityLabel={item.label}
                  accessibilityRole="radio"
                  accessibilityState={{checked}}
                  onPress={() => setKind(item.code)}
                  style={[styles.chip, checked && styles.chipOn]}>
                  <Text style={[styles.chipText, checked && styles.chipTextOn]}>{item.label}</Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={styles.label}>What happened</Text>
          <TextInput
            accessibilityLabel="What happened"
            editable={!busy}
            maxLength={PROBLEM_TEXT_LIMIT}
            multiline
            onChangeText={setDetails}
            style={[styles.input, styles.tall]}
            value={details}
          />
          <Text style={styles.label}>Amount you’d like back (optional)</Text>
          <View style={[styles.input, styles.amount]}>
            <Text style={styles.text}>₹</Text>
            <TextInput
              accessibilityLabel="Amount you would like back in rupees"
              editable={!busy}
              keyboardType="decimal-pad"
              maxLength={10}
              onChangeText={setAmount}
              style={styles.amountInput}
              value={amount}
            />
          </View>
          <Text style={badAmount ? styles.error : styles.muted}>
            {badAmount ? 'Type an amount like 120 or 35.50.' : `Up to ${total}, what you paid.`}
          </Text>
          <Text style={styles.muted}>
            Craves looks at it with the chef’s side, then tells you the decision here. You can report {windowText(hours)} of delivery.
          </Text>
          {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
          <Button disabled={!ready} label="Send to Craves" loading={busy} onPress={send} />
        </ScrollView>
      </KeyboardSpace>
    </Modal>
  );
}

/** The chef sees what the customer reported and tells their side while Craves has not decided. */
export function ChefOrderProblemCard({orderId, status}: {orderId: string; status: string}) {
  const {enabled, problems, refetch} = useProblems('CHEF', orderId, REPORTABLE_STATUSES.has(status));
  const [statement, setStatement] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const problem = problems?.find(item => item.status !== 'WITHDRAWN');
  if (!enabled || !problem) {
    return null;
  }
  const send = () => {
    if (busy || !statement.trim()) return;
    setBusy(true);
    setError('');
    orderProblemsApi
      .tellChefSide(problem.id, statement)
      .then(() => refetch(), failure => setError(problemFailureText(failure)))
      .finally(() => setBusy(false));
  };
  return (
    <View style={styles.card}>
      <View style={styles.row}>
        <Text style={[styles.heading, styles.flex]}>Customer reported: {problemLabel(problem.category)}</Text>
        <Text style={styles.state}>{problem.status === 'OPEN' ? 'Craves is deciding' : 'Decided'}</Text>
      </View>
      <Text style={styles.text}>“{problem.description}”</Text>
      {problem.decisionNote ? <Text style={styles.muted}>Craves: “{problem.decisionNote}”</Text> : null}
      {problem.chefStatement ? <Text style={styles.muted}>Your side: “{problem.chefStatement}”</Text> : null}
      {problem.status === 'OPEN' && !problem.chefStatement ? (
        <>
          <Text style={styles.label}>Your side</Text>
          <TextInput
            accessibilityLabel="Your side of what happened"
            editable={!busy}
            maxLength={PROBLEM_TEXT_LIMIT}
            multiline
            onChangeText={setStatement}
            placeholder="What happened in your kitchen?"
            placeholderTextColor={colors.placeholder}
            style={[styles.input, styles.tall]}
            value={statement}
          />
          <Button disabled={!statement.trim()} label="Send to Craves" loading={busy} onPress={send} />
        </>
      ) : null}
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1, minWidth: 0},
  card: {
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.white,
  },
  block: {gap: spacing.xs},
  row: {flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm},
  heading: {color: colors.textPrimary, fontSize: 17, fontWeight: fontWeight.semibold},
  state: {color: colors.textSecondary, fontSize: 13, fontWeight: fontWeight.semibold, lineHeight: 22},
  good: {color: colors.successText},
  text: {color: colors.textPrimary, fontSize: typography.small, lineHeight: 20},
  muted: {color: colors.textSecondary, fontSize: typography.small, lineHeight: 20},
  error: {color: colors.error, fontSize: typography.small},
  page: {flex: 1, backgroundColor: colors.white},
  header: {minHeight: 56, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.xs},
  iconButton: {width: touchTarget.minimum, height: touchTarget.minimum, alignItems: 'center', justifyContent: 'center'},
  title: {color: colors.textPrimary, fontSize: typography.heading, fontWeight: fontWeight.bold},
  body: {gap: spacing.sm, paddingHorizontal: spacing.md, paddingTop: spacing.xs},
  label: {marginTop: spacing.xs, color: colors.textPrimary, fontSize: 16, fontWeight: fontWeight.semibold},
  chips: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  chip: {
    minHeight: touchTarget.minimum,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    borderWidth: borderWidth.standard,
    borderColor: colors.borderStrong,
    backgroundColor: colors.white,
  },
  chipOn: {borderColor: colors.flameRedAccessible, backgroundColor: colors.errorSoft},
  chipText: {color: colors.textPrimary, fontSize: typography.small, fontWeight: fontWeight.semibold},
  chipTextOn: {color: colors.flameRedAccessible},
  input: {
    minHeight: 48,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderWidth: borderWidth.standard,
    borderColor: colors.border,
    borderRadius: radius.md,
    color: colors.textPrimary,
    fontSize: 16,
  },
  tall: {minHeight: 96, maxHeight: 160, textAlignVertical: 'top'},
  amount: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingVertical: 0},
  amountInput: {flex: 1, minHeight: 46, padding: 0, color: colors.textPrimary, fontSize: 16},
});
