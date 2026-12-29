import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {borderWidth, colors, fontWeight, radius, spacing, touchTarget, typography} from '../../design/tokens';
import {toAppApiError} from '../../core/http/apiError';
import {Button} from '../../shared/components/Button';
import {RecoverableErrorBanner} from '../../shared/components/LifecycleStates';
import {SegmentedControl} from '../../shared/components/SegmentedControl';
import {SkeletonBlock} from '../../shared/components/Skeleton';
import {CustomerOrderMenuItemImage} from '../customerOrders/components/CustomerOrderMenuItemImage';
import {ChildScaffold} from '../customerSettings/screens/CustomerSettingsLegacyScreens';
import {useCustomerDishDetailQuery} from '../dishDetail/query/dishDetailQueries';
import {menuOptionsApi} from '../menuOptions/api/menuOptionsApi';
import type {DishOptions} from '../menuOptions/domain/menuOptions';
import {ChefNoteInput} from './ChefNoteCard';
import {tasteMemoryApi, type Oil, type RememberedDish, type Spice, type TasteProfile} from './tasteMemory';

const SPICE = [
  {value: 'MILD', label: 'Mild'},
  {value: 'MEDIUM', label: 'Medium'},
  {value: 'SPICY', label: 'Spicy'},
] as const;
const OIL = [
  {value: 'LESS', label: 'Less'},
  {value: 'REGULAR', label: 'Regular'},
] as const;

/** One choice, or none: tapping the picked one takes it off again. */
function OneOf<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T | null;
  options: readonly {value: T; label: string}[];
  onChange: (value: T | null) => void;
}) {
  return (
    <View style={styles.group}>
      <Text style={styles.label}>{label}</Text>
      <SegmentedControl
        accessibilityLabel={label}
        accessibilityOptionRole="radio"
        onChange={next => onChange(next === value ? null : next)}
        options={options}
        value={value ?? ('' as T)}
      />
    </View>
  );
}

function RememberedRow({
  dish,
  options,
  first,
  busy,
  onForget,
}: {
  dish: RememberedDish;
  options: DishOptions | undefined;
  first: boolean;
  busy: boolean;
  onForget: () => void;
}) {
  const detail = useCustomerDishDetailQuery(dish.menuItemId);
  const name = detail.data?.itemName ?? (detail.isError ? 'A dish that is not on the menu now' : ' ');
  const choices = options?.groups
    .flatMap(group => group.choices)
    .filter(choice => dish.choiceIds.includes(choice.id))
    .map(choice => choice.name)
    .join(', ');
  return (
    <View style={[styles.row, !first && styles.divider]}>
      <CustomerOrderMenuItemImage menuItemId={dish.menuItemId} size={48} />
      <View style={styles.copy}>
        <Text style={styles.name}>{name}</Text>
        {choices ? <Text style={styles.hint}>{choices}</Text> : null}
      </View>
      <Pressable
        accessibilityLabel={`Forget ${detail.data?.itemName ?? 'this dish'}`}
        accessibilityRole="button"
        accessibilityState={{busy, disabled: busy}}
        disabled={busy}
        onPress={onForget}
        style={styles.forget}>
        <Text style={[styles.forgetText, busy && styles.forgetBusy]}>Forget</Text>
      </Pressable>
    </View>
  );
}

/** "Your taste": the spice, oil and note the customer saved, and the dishes whose choices are remembered. */
export function CustomerTasteScreen() {
  const [saved, setSaved] = React.useState<TasteProfile | null>(null);
  const [draft, setDraft] = React.useState<TasteProfile | null>(null);
  const [dishes, setDishes] = React.useState<RememberedDish[]>([]);
  const [options, setOptions] = React.useState<DishOptions[]>([]);
  const [failed, setFailed] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [forgetting, setForgetting] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<{text: string; good: boolean} | null>(null);

  const load = React.useCallback(async () => {
    setFailed(false);
    try {
      const [profile, remembered] = await Promise.all([tasteMemoryApi.profile(), tasteMemoryApi.dishes()]);
      setSaved(profile);
      setDraft(profile);
      setDishes(remembered);
      if (remembered.length) {
        // Only the names of the choices come from here; without them the dish is still listed.
        setOptions(await menuOptionsApi.lookup(remembered.map(dish => dish.menuItemId)).catch(() => []));
      }
    } catch {
      setFailed(true);
    }
  }, []);
  React.useEffect(() => {
    load().catch(() => undefined);
  }, [load]);

  const change = (next: Partial<TasteProfile>) => {
    setMessage(null);
    setDraft(current => (current ? {...current, ...next} : current));
  };
  const save = async () => {
    if (!draft || saving) {
      return;
    }
    setSaving(true);
    try {
      const next = await tasteMemoryApi.saveProfile(draft);
      setSaved(next);
      setDraft(next);
      setMessage({text: 'Saved', good: true});
    } catch (cause) {
      setMessage({text: toAppApiError(cause).message, good: false});
    }
    setSaving(false);
  };
  const forget = async (menuItemId: string) => {
    setForgetting(menuItemId);
    setMessage(null);
    try {
      await tasteMemoryApi.forget(menuItemId);
      setDishes(current => current.filter(dish => dish.menuItemId !== menuItemId));
    } catch {
      setMessage({text: 'That dish was not forgotten. Check your connection and try again.', good: false});
    }
    setForgetting(null);
  };
  const changed = draft !== null && JSON.stringify(draft) !== JSON.stringify(saved);

  return (
    <ChildScaffold
      footer={
        draft ? (
          <>
            {message ? (
              <Text accessibilityLiveRegion="polite" style={message.good ? styles.good : styles.bad}>
                {message.text}
              </Text>
            ) : null}
            <Button
              disabled={!changed || saving}
              label="Save"
              loading={saving}
              onPress={() => {
                save().catch(() => undefined);
              }}
            />
          </>
        ) : undefined
      }
      subtitle="Only what you save here is kept. Nothing is guessed from your orders."
      title="Your taste">
      {draft ? (
        <>
          <OneOf<Spice> label="Spice" onChange={spice => change({spice})} options={SPICE} value={draft.spice} />
          <OneOf<Oil> label="Oil" onChange={oil => change({oil})} options={OIL} value={draft.oil} />
          <View style={styles.group}>
            <Text style={styles.label}>Note for the chef</Text>
            <ChefNoteInput disabled={saving} onChange={note => change({note})} value={draft.note} />
          </View>
          <View style={styles.group}>
            <View style={styles.heading}>
              <Text accessibilityRole="header" style={styles.title}>
                Remembered dishes
              </Text>
              {dishes.length ? <Text style={styles.hint}>{dishes.length}</Text> : null}
            </View>
            {dishes.length ? (
              <View style={styles.card}>
                {dishes.map((dish, index) => (
                  <RememberedRow
                    busy={forgetting === dish.menuItemId}
                    dish={dish}
                    first={index === 0}
                    key={dish.menuItemId}
                    onForget={() => {
                      forget(dish.menuItemId).catch(() => undefined);
                    }}
                    options={options.find(item => item.menuItemId === dish.menuItemId)}
                  />
                ))}
              </View>
            ) : null}
            <Text style={styles.hint}>Tick “Remember my choices” on a dish to add it here.</Text>
          </View>
        </>
      ) : failed ? (
        <RecoverableErrorBanner
          message="We couldn’t load your taste. Check your connection and try again."
          onRetry={() => {
            load().catch(() => undefined);
          }}
        />
      ) : (
        <View accessibilityLabel="Loading your taste" accessible style={styles.group}>
          <SkeletonBlock borderRadius={radius.md} height={52} width="100%" />
          <SkeletonBlock borderRadius={radius.md} height={52} width="100%" />
          <SkeletonBlock borderRadius={radius.md} height={96} width="100%" />
        </View>
      )}
    </ChildScaffold>
  );
}

const styles = StyleSheet.create({
  group: {gap: spacing.xs},
  label: {color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.semibold},
  heading: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  title: {color: colors.textPrimary, fontSize: typography.heading, fontWeight: fontWeight.bold},
  hint: {color: colors.textSecondary, fontSize: typography.small},
  card: {borderRadius: radius.lg, borderWidth: borderWidth.standard, borderColor: colors.border, backgroundColor: colors.white},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm},
  divider: {borderTopWidth: borderWidth.standard, borderTopColor: colors.border},
  copy: {flex: 1, minWidth: 0, gap: 2},
  name: {color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.bold},
  forget: {minHeight: touchTarget.minimum, minWidth: touchTarget.minimum, alignItems: 'flex-end', justifyContent: 'center'},
  forgetText: {color: colors.flameRedAccessible, fontSize: typography.body, fontWeight: fontWeight.semibold},
  forgetBusy: {color: colors.textSecondary},
  good: {color: colors.successText, fontSize: typography.small, textAlign: 'center'},
  bad: {color: colors.flameRedAccessible, fontSize: typography.small, textAlign: 'center'},
});
