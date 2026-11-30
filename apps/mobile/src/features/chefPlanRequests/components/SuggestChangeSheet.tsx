import React from 'react';
import {Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import {toAppApiError} from '../../../core/http/apiError';
import {
  borderWidth,
  colors,
  fontWeight,
  radius,
  spacing,
  textDefaults,
  touchTarget,
  typography,
} from '../../../design/tokens';
import {LoadingIndicator} from '../../../shared/components/LoadingIndicator';
import {ChefActionButton, ChefSheet} from '../../chefShell/components/ui';
import type {PlanRequestMeal, PlanSlot} from '../../customPlans/api/customPlanApi';
import {
  PLAN_DAYS,
  PLAN_SLOTS,
  dayName,
  mealSlotTitle,
  slotName,
} from '../../customPlans/domain/customPlanPresentation';
import type {ChefSuggestionInput} from '../api/chefPlanRequestApi';
import {weekCellLabel} from '../domain/chefPlanRequestPresentation';
import {useChefPlanWeekQuery} from '../query/chefPlanRequestQueries';

const NOTE_LIMIT = 200;

export interface SuggestChangeSheetProps {
  visible: boolean;
  requestId: string;
  meal: PlanRequestMeal;
  /** The chef's own dishes on sale, without the meal's current one. */
  dishes: readonly {id: string; itemName: string}[];
  onClose: () => void;
  /** Rejects with the error to show inside the sheet. */
  onSend: (input: ChefSuggestionInput) => Promise<void>;
}

type Choice = 'dish' | 'slot';
type Slot = {isoDayOfWeek: number; mealSlotCode: PlanSlot};

function T({style, children, ...rest}: React.ComponentProps<typeof Text>) {
  return (
    <Text allowFontScaling={textDefaults.allowFontScaling} style={style} {...rest}>
      {children}
    </Text>
  );
}

export function SuggestChangeSheet({
  visible,
  requestId,
  meal,
  dishes,
  onClose,
  onSend,
}: SuggestChangeSheetProps) {
  const [choice, setChoice] = React.useState<Choice>('dish');
  const [dishId, setDishId] = React.useState<string | null>(null);
  const [slot, setSlot] = React.useState<Slot | null>(null);
  const [note, setNote] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [sending, setSending] = React.useState(false);
  const sendingRef = React.useRef(false);

  React.useEffect(() => {
    if (visible) {
      setChoice('dish');
      setDishId(null);
      setSlot(null);
      setNote('');
      setError(null);
      setSending(false);
      sendingRef.current = false;
    }
  }, [visible]);

  const week = useChefPlanWeekQuery(requestId, meal.id, visible && choice === 'slot');
  const stateOf = (day: number, code: PlanSlot) =>
    week.data?.find(s => s.isoDayOfWeek === day && s.mealSlotCode === code)?.state;
  const chosenDish = dishes.find(d => d.id === dishId);
  const chosenState = slot ? stateOf(slot.isoDayOfWeek, slot.mealSlotCode) : undefined;

  const send = async () => {
    const input: ChefSuggestionInput = {};
    if (dishId) {
      input.menuItemId = dishId;
    }
    if (slot) {
      input.isoDayOfWeek = slot.isoDayOfWeek;
      input.mealSlotCode = slot.mealSlotCode;
    }
    if (note.trim()) {
      input.note = note.trim();
    }
    if (sendingRef.current) {
      return;
    }
    sendingRef.current = true;
    setSending(true);
    setError(null);
    try {
      await onSend(input);
    } catch (e) {
      setError(toAppApiError(e).message);
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const choiceButton = (value: Choice, label: string) => (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{selected: choice === value}}
      key={value}
      onPress={() => setChoice(value)}
      style={[styles.segment, choice === value && styles.segmentOn]}>
      <T style={styles.segmentText}>{label}</T>
    </Pressable>
  );

  let body: React.ReactNode;
  if (choice === 'dish') {
    body =
      dishes.length === 0 ? (
        <T style={styles.hint}>You have no other dish on sale.</T>
      ) : (
        <View style={styles.list}>
          {dishes.map(dish => (
            <Pressable
              accessibilityLabel={dish.itemName}
              accessibilityRole="radio"
              accessibilityState={{checked: dishId === dish.id}}
              key={dish.id}
              onPress={() => setDishId(dishId === dish.id ? null : dish.id)}
              style={[styles.dish, dishId === dish.id && styles.dishOn]}>
              <T style={styles.dishName}>{dish.itemName}</T>
            </Pressable>
          ))}
        </View>
      );
  } else if (week.isLoading) {
    body = <LoadingIndicator />;
  } else if (week.isError) {
    body = (
      <View style={styles.list}>
        <T style={styles.error}>{toAppApiError(week.error).message}</T>
        <ChefActionButton label="Try again" onPress={() => week.refetch()} tone="neutral" />
      </View>
    );
  } else {
    body = (
      <View style={styles.grid}>
        <View style={styles.row}>
          <View style={styles.dayCell} />
          {PLAN_SLOTS.map(code => (
            <View key={code} style={styles.cell}>
              <T style={styles.head}>{slotName(code)}</T>
            </View>
          ))}
        </View>
        {PLAN_DAYS.map(day => (
          <View key={day} style={styles.row}>
            <View style={styles.dayCell}>
              <T style={styles.head}>{dayName(day, 'short')}</T>
            </View>
            {PLAN_SLOTS.map(code => {
              const state = stateOf(day, code);
              const pickable = state === 'FREE' || state === 'SWAPPABLE';
              const on = slot?.isoDayOfWeek === day && slot.mealSlotCode === code;
              const label = state ? weekCellLabel(state) : '';
              return (
                <Pressable
                  accessibilityLabel={`${dayName(day, 'long')} ${slotName(code).toLowerCase()}, ${label}`}
                  accessibilityRole="button"
                  accessibilityState={{disabled: !pickable, selected: on}}
                  disabled={!pickable}
                  key={code}
                  onPress={() =>
                    pickable && setSlot(on ? null : {isoDayOfWeek: day, mealSlotCode: code})
                  }
                  style={[styles.cell, styles.slot, !pickable && styles.slotOff, on && styles.slotOn]}>
                  <T style={styles.slotText}>{label}</T>
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>
    );
  }

  return (
    <ChefSheet
      footer={
        <View style={styles.footer}>
          <ChefActionButton
            busy={sending}
            disabled={!dishId && !slot}
            label="Send suggestion"
            onPress={send}
          />
          <T style={styles.hint}>You can suggest once for this meal.</T>
        </View>
      }
      onClose={sending ? () => undefined : onClose}
      title="Suggest a change"
      visible={visible}>
      <T style={styles.subtitle}>
        {`${mealSlotTitle(meal.isoDayOfWeek, meal.mealSlotCode, 'long')} · ${meal.itemName}`}
      </T>
      <View style={styles.segments}>
        {choiceButton('dish', 'Another dish')}
        {choiceButton('slot', 'Another day or time')}
      </View>
      {body}
      {choice === 'slot' && chosenDish ? (
        <T style={styles.hint}>{`With dish: ${chosenDish.itemName}`}</T>
      ) : null}
      {choice === 'dish' && slot ? (
        <T style={styles.hint}>
          {`With day: ${mealSlotTitle(slot.isoDayOfWeek, slot.mealSlotCode, 'long')}`}
        </T>
      ) : null}
      {chosenState === 'SWAPPABLE' && slot ? (
        <T style={styles.note}>
          {`${mealSlotTitle(slot.isoDayOfWeek, slot.mealSlotCode, 'long')} is another chef's meal. The customer and that chef must both agree to swap with you.`}
        </T>
      ) : null}
      <T style={styles.label}>Reason for the customer (optional)</T>
      <TextInput
        accessibilityLabel="Reason for the customer (optional)"
        allowFontScaling={textDefaults.allowFontScaling}
        maxLength={NOTE_LIMIT}
        multiline
        onChangeText={setNote}
        style={styles.input}
        value={note}
      />
      <T style={styles.counter}>{`${note.length}/${NOTE_LIMIT}`}</T>
      {error ? (
        <T accessibilityRole="alert" style={styles.error}>
          {error}
        </T>
      ) : null}
    </ChefSheet>
  );
}

const styles = StyleSheet.create({
  subtitle: {color: colors.textSecondary, fontSize: typography.small},
  segments: {flexDirection: 'row', gap: spacing.xs},
  segment: {
    flex: 1,
    minHeight: touchTarget.minimum,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    borderWidth: borderWidth.standard,
    borderColor: colors.borderStrong,
    backgroundColor: colors.white,
  },
  segmentOn: {borderColor: colors.flameRedAccessible, backgroundColor: colors.flameRedSoft},
  segmentText: {color: colors.textPrimary, fontSize: typography.small, fontWeight: fontWeight.semibold},
  list: {gap: spacing.xs},
  dish: {
    minHeight: touchTarget.minimum,
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    borderWidth: borderWidth.standard,
    borderColor: colors.border,
  },
  dishOn: {borderColor: colors.flameRedAccessible, backgroundColor: colors.flameRedSoft},
  dishName: {color: colors.textPrimary, fontSize: typography.body},
  grid: {gap: spacing.xxs},
  row: {flexDirection: 'row', gap: spacing.xxs},
  dayCell: {width: 44, justifyContent: 'center'},
  cell: {flex: 1},
  head: {color: colors.textSecondary, fontSize: typography.tiny, fontWeight: fontWeight.semibold, textAlign: 'center'},
  slot: {
    minHeight: touchTarget.minimum,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    borderWidth: borderWidth.standard,
    borderColor: colors.border,
    backgroundColor: colors.white,
  },
  slotOff: {backgroundColor: colors.surfaceMuted},
  slotOn: {borderColor: colors.flameRedAccessible, backgroundColor: colors.flameRedSoft},
  slotText: {color: colors.textPrimary, fontSize: typography.small},
  note: {color: colors.warningText, fontSize: typography.small},
  label: {color: colors.textPrimary, fontSize: typography.small, fontWeight: fontWeight.semibold},
  input: {
    minHeight: 72,
    padding: spacing.sm,
    borderRadius: radius.md,
    borderWidth: borderWidth.standard,
    borderColor: colors.borderStrong,
    color: colors.textPrimary,
    fontSize: typography.body,
    textAlignVertical: 'top',
  },
  counter: {color: colors.textSecondary, fontSize: typography.tiny, textAlign: 'right'},
  error: {color: colors.error, fontSize: typography.small},
  footer: {gap: spacing.xs, paddingTop: spacing.xs},
  hint: {color: colors.textSecondary, fontSize: typography.small, textAlign: 'center'},
});
