import React from 'react';
import {Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {createCorrelationId} from '../../core/http/correlation';
import {borderWidth, colors, fontWeight, radius, spacing, touchTarget, typography} from '../../design/tokens';
import {Button} from '../../shared/components/Button';
import {SheetModal} from '../../shared/components/SheetModal';
import {useCustomerKitchenProfileQuery} from '../kitchenProfile/query/kitchenProfileQueries';
import {
  CHANGE_NOTE_LIMIT,
  LINE_NOTE_LIMIT,
  answerTimeText,
  changeFailureText,
  currentLines,
  lineText,
  orderChangesApi,
  paiseText,
  refundText,
  toPaise,
  type AppliedChange,
  type AskedChange,
  type ChangeSide,
  type CurrentLine,
  type LineChangeKind,
  type LineChangeRequest,
} from './orderChangesApi';
import {useAskedChanges} from './useOrderChanges';

const FAILED = "That didn't work. Check your connection and try again.";
/** The customer asks until the food is cooked; the chef suggests from seeing the order on. */
const MAY_ASK: Record<ChangeSide, ReadonlySet<string>> = {
  CUSTOMER: new Set(['PAID', 'CHEF_ACCEPTANCE_PENDING', 'CHEF_ACCEPTED']),
  CHEF: new Set(['CHEF_ACCEPTANCE_PENDING', 'CHEF_ACCEPTED', 'PREPARING']),
};
const IN_KITCHEN: ReadonlySet<string> = new Set(['PAID', 'CHEF_ACCEPTANCE_PENDING', 'CHEF_ACCEPTED', 'PREPARING']);

interface SwapDish {
  id: string;
  name: string;
  paise: number;
}
export interface OrderChangesCardProps {
  who: ChangeSide;
  order: {
    id: string;
    kitchenId: string;
    status: string;
    items: readonly {id: string; menuItemId: string | null; itemName: string; quantity: number; unitPrice: string | number}[];
  };
  /** The other side's name in the texts: the kitchen for a customer, "the customer" for a chef. */
  otherName: string;
  /** Money already sent back (customer only). */
  applied?: readonly AppliedChange[];
  /** The chef's own menu; a customer's comes from the kitchen's page. */
  chefDishes?: readonly SwapDish[];
  /** Something was answered: the order page reads the order again. */
  onAnswered: () => void;
}

/** Changes to an order after payment: a request waiting for an answer, earlier ones, money sent back, and asking for a new one. */
export function OrderChangesCard({who, order, otherName, applied = [], chefDishes, onAnswered}: OrderChangesCardProps) {
  const inKitchen = IN_KITCHEN.has(order.status);
  const {on, asked, now, waiting, refetch} = useAskedChanges(who, order.id, inKitchen);
  const [editing, setEditing] = React.useState(false);
  const [busy, setBusy] = React.useState<'yes' | 'no' | null>(null);
  const [error, setError] = React.useState('');

  const lines = React.useMemo(
    () =>
      currentLines(
        order.items.map(item => ({
          id: item.id,
          menuItemId: item.menuItemId,
          name: item.itemName,
          quantity: item.quantity,
          unitPaise: toPaise(item.unitPrice),
        })),
        asked,
      ),
    [asked, order.items],
  );
  const refunds = applied.map(change => ({change, text: refundText(change)})).filter(entry => entry.text !== null);
  const earlier = asked.filter(change => change.id !== waiting?.id && change.status !== 'WITHDRAWN');
  const mayAsk = on && !waiting && MAY_ASK[who].has(order.status);
  if (!waiting && !earlier.length && !refunds.length && !mayAsk) {
    return null;
  }

  const answer = (kind: 'yes' | 'no', action: () => Promise<void>) => {
    if (busy) return;
    setBusy(kind);
    setError('');
    action()
      .then(onAnswered, failure => setError(changeFailureText(failure, FAILED)))
      .finally(() => {
        setBusy(null);
        void refetch();
      });
  };
  const mine = waiting?.proposedBy === who;

  return (
    <View style={styles.card}>
      {waiting ? (
        <View style={styles.block}>
          <Text accessibilityLiveRegion="polite" style={styles.heading}>
            {mine
              ? `Waiting for ${otherName}`
              : who === 'CHEF'
                ? 'Customer asks for a change'
                : `${otherName} suggests a change`}
          </Text>
          <Text style={styles.muted}>
            {mine
              ? `No answer ${answerTimeText(waiting.expiresAt, now)} means the order stays as it is.`
              : `Answer ${answerTimeText(waiting.expiresAt, now)}, or the order stays as it is.`}
          </Text>
          {waiting.lines.map(line => (
            <Text key={line.orderItemId} style={styles.line}>{lineText(line)}</Text>
          ))}
          {waiting.note ? <Text style={styles.quote}>“{waiting.note}”</Text> : null}
          {who === 'CUSTOMER' ? (
            <Text style={styles.muted}>
              {waiting.lessPaise > 0 ? `${paiseText(waiting.lessPaise)} + tax comes back to you.` : 'The price stays the same.'}
            </Text>
          ) : null}
          {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
          {mine ? (
            <Button
              label="Take back my request"
              loading={busy === 'no'}
              onPress={() => answer('no', () => orderChangesApi.withdraw(who, waiting))}
              variant="outline"
            />
          ) : (
            <View style={styles.actions}>
              <Button
                disabled={busy !== null}
                label={who === 'CHEF' ? 'Decline' : 'Keep my order'}
                loading={busy === 'no'}
                onPress={() => answer('no', () => orderChangesApi.decline(who, waiting))}
                style={styles.flex}
                variant="outline"
              />
              <Button
                disabled={busy !== null}
                label={who === 'CHEF' ? 'Accept' : 'Accept change'}
                loading={busy === 'yes'}
                onPress={() => answer('yes', () => orderChangesApi.accept(who, waiting))}
                style={styles.flex}
              />
            </View>
          )}
        </View>
      ) : null}

      {earlier.length || refunds.length ? (
        <View style={styles.block}>
          <Text style={styles.heading}>{earlier.length ? 'Order changes' : 'Money back'}</Text>
          {earlier.map(change => (
            <EarlierChange key={change.id} change={change} otherName={otherName} who={who} />
          ))}
          {refunds.map(({change, text}) => (
            <Text key={change.id} style={styles.line}>
              {change.kind === 'DISPUTE_RESOLVED' ? 'Reported problem: ' : ''}
              {text}
            </Text>
          ))}
        </View>
      ) : null}

      {mayAsk && lines.length ? (
        <Button
          label={who === 'CHEF' ? 'Suggest a change' : 'Change this order'}
          onPress={() => {
            setError('');
            setEditing(true);
          }}
          variant="outline"
        />
      ) : null}
      {editing ? (
        <ChangeSheet
          chefDishes={chefDishes}
          kitchenId={order.kitchenId}
          lines={lines}
          onClose={() => setEditing(false)}
          onSent={() => {
            setEditing(false);
            void refetch();
          }}
          orderId={order.id}
          otherName={otherName}
          who={who}
        />
      ) : null}
    </View>
  );
}

const ANSWERS = {ACCEPTED: 'Accepted', DECLINED: 'Declined', PROPOSED: 'Not answered', WITHDRAWN: 'Taken back'} as const;

function EarlierChange({change, otherName, who}: {change: AskedChange; otherName: string; who: ChangeSide}) {
  return (
    <View style={styles.earlier}>
      <View style={styles.flex}>
        <Text style={styles.line}>
          {change.proposedBy === who ? 'You asked: ' : `${otherName.charAt(0).toUpperCase()}${otherName.slice(1)} asked: `}
          {change.lines.map(lineText).join(', ')}
        </Text>
        {change.answerNote ? <Text style={styles.muted}>“{change.answerNote}”</Text> : null}
      </View>
      <Text style={[styles.answer, change.status === 'ACCEPTED' && styles.accepted]}>{ANSWERS[change.status]}</Text>
    </View>
  );
}

interface Draft {
  kind: LineChangeKind | null;
  quantity: number;
  swapId: string | null;
  note: string;
}
const KINDS: readonly {kind: LineChangeKind; label: string}[] = [
  {kind: 'REMOVE', label: 'Remove'},
  {kind: 'REDUCE', label: 'Fewer'},
  {kind: 'REPLACE', label: 'Swap'},
  {kind: 'ADJUST', label: 'Note'},
];

/** What the drafts take off the food price, and the request to send; null while a chosen change is not filled in. */
export function planDraft(
  lines: readonly CurrentLine[],
  drafts: Readonly<Record<string, Draft>>,
  dishes: readonly SwapDish[],
): {changes: LineChangeRequest[]; lessPaise: number} | null {
  const changes: LineChangeRequest[] = [];
  let lessPaise = 0;
  let left = 0;
  for (const line of lines) {
    const draft = drafts[line.id];
    let quantity = line.quantity;
    if (draft?.kind === 'REMOVE') {
      changes.push({orderItemId: line.id, kind: 'REMOVE'});
      quantity = 0;
      lessPaise += line.unitPaise * line.quantity;
    } else if (draft?.kind === 'REDUCE') {
      changes.push({orderItemId: line.id, kind: 'REDUCE', quantity: draft.quantity});
      lessPaise += line.unitPaise * (line.quantity - draft.quantity);
      quantity = draft.quantity;
    } else if (draft?.kind === 'REPLACE') {
      const dish = dishes.find(item => item.id === draft.swapId);
      if (!dish) return null;
      changes.push({orderItemId: line.id, kind: 'REPLACE', substituteMenuItemId: dish.id});
      lessPaise += (line.unitPaise - dish.paise) * line.quantity;
    } else if (draft?.kind === 'ADJUST') {
      if (!draft.note.trim()) return null;
      changes.push({orderItemId: line.id, kind: 'ADJUST', note: draft.note.trim()});
    }
    left += quantity;
  }
  return changes.length && left > 0 ? {changes, lessPaise} : null;
}

function ChangeSheet({
  who, orderId, kitchenId, lines, otherName, chefDishes, onClose, onSent,
}: {
  who: ChangeSide;
  orderId: string;
  kitchenId: string;
  lines: readonly CurrentLine[];
  otherName: string;
  chefDishes?: readonly SwapDish[];
  onClose: () => void;
  onSent: () => void;
}) {
  const insets = useSafeAreaInsets();
  const {height} = useWindowDimensions();
  const [drafts, setDrafts] = React.useState<Record<string, Draft>>({});
  const [note, setNote] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  // One key for this sheet: pressing Send again after a lost answer cannot ask twice.
  const [key] = React.useState(createCorrelationId);
  const kitchen = useCustomerKitchenProfileQuery(who === 'CUSTOMER' ? kitchenId : '');
  const dishes: readonly SwapDish[] =
    chefDishes ??
    (kitchen.data?.menuItems ?? []).map(dish => ({id: dish.id, name: dish.itemName, paise: toPaise(dish.price.amount)}));

  const plan = planDraft(lines, drafts, dishes);
  const allRemoved = lines.every(line => drafts[line.id]?.kind === 'REMOVE');
  const update = (line: CurrentLine, next: Partial<Draft>) =>
    setDrafts(all => ({
      ...all,
      [line.id]: {...(all[line.id] ?? {kind: null, quantity: line.quantity - 1, swapId: null, note: ''}), ...next},
    }));
  const close = () => {
    if (!busy) onClose();
  };
  const send = () => {
    if (!plan || busy) return;
    setBusy(true);
    setError('');
    orderChangesApi
      .ask(who, orderId, plan.changes, note, key)
      .then(onSent, failure => {
        setError(changeFailureText(failure, FAILED));
        setBusy(false);
      });
  };

  return (
    <SheetModal onRequestClose={close} visible>
      <View
        accessibilityViewIsModal
        onAccessibilityEscape={close}
        style={[styles.sheet, {maxHeight: height * 0.9, paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.xs}]}>
        <View style={styles.grab} />
        <Text accessibilityRole="header" style={styles.title}>{who === 'CHEF' ? 'Suggest a change' : 'Change your order'}</Text>
        <Text style={styles.muted}>
          {who === 'CHEF'
            ? 'Out of something? The customer has to say yes. A change never makes the order cost more.'
            : `Changes can only lower your bill. ${otherName} has to say yes.`}
        </Text>
        <ScrollView
          bounces={false}
          contentContainerStyle={styles.sheetBody}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          {lines.map(line => {
            const draft = drafts[line.id];
            const swaps = dishes.filter(dish => dish.id !== line.menuItemId);
            return (
              <View key={line.id} style={styles.lineBox}>
                <Text style={styles.lineName}>{line.name} ×{line.quantity}</Text>
                <View accessibilityRole="radiogroup" style={styles.chips}>
                  {KINDS.filter(({kind}) => kind !== 'REDUCE' || line.quantity > 1).map(({kind, label}) => {
                    const checked = draft?.kind === kind;
                    return (
                      <Pressable
                        key={kind}
                        accessibilityLabel={`${label}, ${line.name}`}
                        accessibilityRole="radio"
                        accessibilityState={{checked}}
                        disabled={busy}
                        onPress={() => update(line, {kind: checked ? null : kind})}
                        style={[styles.chip, checked && styles.chipOn]}>
                        <Text style={[styles.chipText, checked && styles.chipTextOn]}>{label}</Text>
                      </Pressable>
                    );
                  })}
                </View>
                {draft?.kind === 'REDUCE' ? (
                  <View style={styles.stepper}>
                    <Step disabled={busy || draft.quantity <= 1} label={`One less ${line.name}`} onPress={() => update(line, {quantity: draft.quantity - 1})} text="−" />
                    <Text accessibilityLabel={`${draft.quantity} of ${line.name}`} style={styles.quantity}>{draft.quantity}</Text>
                    <Step disabled={busy || draft.quantity >= line.quantity - 1} label={`One more ${line.name}`} onPress={() => update(line, {quantity: draft.quantity + 1})} text="+" />
                    <Text style={styles.muted}>Was {line.quantity}</Text>
                  </View>
                ) : null}
                {draft?.kind === 'REPLACE' ? (
                  <View accessibilityRole="radiogroup">
                    {swaps.map(dish => {
                      const dear = dish.paise > line.unitPaise;
                      const checked = draft.swapId === dish.id;
                      return (
                        <Pressable
                          key={dish.id}
                          accessibilityLabel={`${dish.name}, ${dear ? 'costs more' : paiseText(dish.paise)}`}
                          accessibilityRole="radio"
                          accessibilityState={{checked, disabled: dear}}
                          disabled={dear || busy}
                          onPress={() => update(line, {swapId: dish.id})}
                          style={[styles.swap, dear && styles.dear]}>
                          <View style={[styles.radio, checked && styles.radioOn]} />
                          <Text style={[styles.line, styles.flex]}>{dish.name}</Text>
                          <Text style={styles.muted}>{dear ? 'Costs more' : paiseText(dish.paise)}</Text>
                        </Pressable>
                      );
                    })}
                    {swaps.length ? null : (
                      <Text style={styles.muted}>
                        {who === 'CUSTOMER' && kitchen.isPending ? 'Loading the menu…' : 'No other dish is on the menu right now.'}
                      </Text>
                    )}
                  </View>
                ) : null}
                {draft?.kind === 'ADJUST' ? (
                  <TextInput
                    accessibilityLabel={`Note for ${line.name}`}
                    editable={!busy}
                    maxLength={LINE_NOTE_LIMIT}
                    onChangeText={value => update(line, {note: value})}
                    placeholder="For example: no onions"
                    placeholderTextColor={colors.placeholder}
                    style={styles.input}
                    value={draft.note}
                  />
                ) : null}
              </View>
            );
          })}
          <Text style={styles.lineName}>Message to {who === 'CHEF' ? 'the customer' : 'the chef'} (optional)</Text>
          <TextInput
            accessibilityLabel={`Message to ${who === 'CHEF' ? 'the customer' : 'the chef'}`}
            editable={!busy}
            maxLength={CHANGE_NOTE_LIMIT}
            onChangeText={setNote}
            style={styles.input}
            value={note}
          />
        </ScrollView>
        {allRemoved ? (
          <Text style={styles.error}>
            {who === 'CHEF' ? 'An order needs at least one dish.' : 'To take off everything, cancel the order instead.'}
          </Text>
        ) : plan ? (
          <View style={styles.moneyRow}>
            <Text style={styles.muted}>{who === 'CHEF' ? 'Customer gets back' : 'You get back'}</Text>
            <Text style={styles.money}>{plan.lessPaise > 0 ? `${paiseText(plan.lessPaise)} + tax` : 'Same price'}</Text>
          </View>
        ) : null}
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        <Button disabled={!plan} label={who === 'CHEF' ? 'Send to customer' : `Send to ${otherName}`} loading={busy} onPress={send} />
      </View>
    </SheetModal>
  );
}

function Step({text, label, disabled, onPress}: {text: string; label: string; disabled: boolean; onPress: () => void}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{disabled}}
      disabled={disabled}
      onPress={onPress}
      style={[styles.step, disabled && styles.dear]}>
      <Text style={styles.stepText}>{text}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1, minWidth: 0},
  card: {
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.white,
  },
  block: {gap: spacing.xs},
  heading: {color: colors.textPrimary, fontSize: 17, fontWeight: fontWeight.semibold},
  muted: {color: colors.textSecondary, fontSize: typography.small, lineHeight: 20},
  line: {color: colors.textPrimary, fontSize: typography.small, lineHeight: 20},
  quote: {color: colors.textSecondary, fontSize: typography.small, lineHeight: 20},
  error: {color: colors.error, fontSize: typography.small},
  actions: {flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs},
  earlier: {flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm},
  answer: {color: colors.textSecondary, fontSize: 13, fontWeight: fontWeight.semibold, lineHeight: 20},
  accepted: {color: colors.successText},
  sheet: {
    flexShrink: 1,
    gap: spacing.sm,
    paddingTop: spacing.xs,
    paddingHorizontal: spacing.md,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    backgroundColor: colors.white,
  },
  grab: {alignSelf: 'center', width: 40, height: 4, marginBottom: spacing.xxs, borderRadius: 2, backgroundColor: colors.border},
  title: {color: colors.textPrimary, fontSize: typography.heading, fontWeight: fontWeight.bold},
  sheetBody: {gap: spacing.md, paddingVertical: spacing.xs},
  lineBox: {gap: spacing.sm, paddingBottom: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border},
  lineName: {color: colors.textPrimary, fontSize: 16, fontWeight: fontWeight.semibold},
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
  stepper: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  step: {
    width: touchTarget.minimum,
    height: touchTarget.minimum,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    borderWidth: borderWidth.standard,
    borderColor: colors.borderStrong,
  },
  stepText: {color: colors.textPrimary, fontSize: 20, fontWeight: fontWeight.semibold},
  quantity: {minWidth: 24, color: colors.textPrimary, fontSize: 17, fontWeight: fontWeight.semibold, textAlign: 'center'},
  swap: {minHeight: touchTarget.minimum, flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  dear: {opacity: 0.45},
  radio: {width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: colors.borderStrong},
  radioOn: {borderWidth: 6, borderColor: colors.flameRedAccessible},
  input: {
    minHeight: 48,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderWidth: borderWidth.standard,
    borderColor: colors.border,
    borderRadius: radius.md,
    color: colors.textPrimary,
    fontSize: typography.small,
  },
  moneyRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  money: {color: colors.textPrimary, fontSize: 20, fontWeight: fontWeight.bold},
});
