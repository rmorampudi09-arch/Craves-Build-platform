import React from 'react';
import {ActivityIndicator, Alert, BackHandler, Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useAdvancedFeature} from '../../core/advanced/advancedFeatures';
import {borderWidth, colors, fontWeight, iconSize, radius, spacing, touchTarget, typography} from '../../design/tokens';
import {Button} from '../../shared/components/Button';
import {Icon} from '../../shared/components/Icon';
import {SheetModal} from '../../shared/components/SheetModal';
import {
  FOOD_LIST_NAME_LIMIT,
  dishCountText,
  foodListFailureText,
  foodListsApi,
  listPrice,
  type FoodListDetail,
  type FoodListSummary,
} from './foodListsApi';

/** True when the server offers food lists; the Lists tab and the dish page's list button show only then. */
export const useFoodListsOn = () => useAdvancedFeature('food-lists');

function Sheet({visible, onClose, title, children}: {visible: boolean; onClose: () => void; title: string; children: React.ReactNode}) {
  const insets = useSafeAreaInsets();
  return (
    <SheetModal onRequestClose={onClose} visible={visible}>
      <View
        accessibilityViewIsModal
        onAccessibilityEscape={onClose}
        style={[styles.sheet, {paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.xs}]}>
        <View style={styles.grab} />
        <Text accessibilityRole="header" style={styles.sheetTitle}>{title}</Text>
        {children}
      </View>
    </SheetModal>
  );
}

/** One name box and one button: "New list" and "Rename list". */
function NameForm({initial, action, busy, error, onSubmit}: {initial: string; action: string; busy: boolean; error: string; onSubmit: (name: string) => void}) {
  const [name, setName] = React.useState(initial);
  const ready = name.trim().length > 0 && !busy;
  return (
    <>
      <TextInput
        accessibilityLabel="List name"
        autoFocus
        editable={!busy}
        maxLength={FOOD_LIST_NAME_LIMIT}
        onChangeText={setName}
        onSubmitEditing={() => ready && onSubmit(name)}
        placeholder="Sunday lunch"
        placeholderTextColor={colors.placeholder}
        returnKeyType="done"
        style={styles.input}
        value={name}
      />
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      <Button disabled={!ready} label={busy ? 'Saving…' : action} loading={busy} onPress={() => onSubmit(name)} />
    </>
  );
}

/**
 * The Lists tab of Saved: the person's own lists, a new one, and one list opened in place
 * (its dishes, rename, delete). Lists are private in this version.
 */
export function FoodListsTab({onOpenDish}: {onOpenDish: (menuItemId: string) => void}) {
  const [lists, setLists] = React.useState<FoodListSummary[] | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [open, setOpen] = React.useState<FoodListDetail | null>(null);
  const [form, setForm] = React.useState<'new' | 'rename' | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');

  const load = React.useCallback(() => {
    setFailed(false);
    foodListsApi.lists().then(setLists, () => setFailed(true));
  }, []);
  React.useEffect(load, [load]);

  // The phone's Back closes an open list before it leaves Saved.
  React.useEffect(() => {
    if (!open) {
      return undefined;
    }
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      setOpen(null);
      return true;
    });
    return () => listener.remove();
  }, [open]);

  const run = (action: () => Promise<void>, fallback: string) => {
    if (busy) {
      return;
    }
    setBusy(true);
    setError('');
    action()
      .catch(failure => setError(foodListFailureText(failure, fallback)))
      .finally(() => setBusy(false));
  };
  const closeForm = () => {
    if (!busy) {
      setForm(null);
      setError('');
    }
  };
  /** Keeps the summary row in step with the list that was just changed. */
  const remember = (list: FoodListDetail) => {
    setOpen(list);
    setLists(current => {
      const row = {id: list.id, name: list.name, itemCount: list.items.length, version: list.version};
      return current?.some(item => item.id === list.id) ? current.map(item => (item.id === list.id ? row : item)) : [...(current ?? []), row];
    });
  };

  const sheets = (
    <Sheet onClose={closeForm} title={form === 'rename' ? 'Rename list' : 'New list'} visible={form !== null}>
      <NameForm
        action={form === 'rename' ? 'Save name' : 'Create list'}
        busy={busy}
        error={error}
        initial={form === 'rename' && open ? open.name : ''}
        // A fresh box each time the sheet opens.
        key={form ?? 'closed'}
        onSubmit={name =>
          run(async () => {
            if (form === 'rename' && open) {
              remember(await foodListsApi.rename(open.id, name, open.version));
            } else {
              const created = await foodListsApi.create(name);
              remember(created);
              setOpen(null);
            }
            setForm(null);
          }, "That didn't save. Try again.")
        }
      />
    </Sheet>
  );

  if (open) {
    const removeList = () =>
      Alert.alert(`Delete "${open.name}"?`, 'The list goes. The dishes stay on Craves.', [
        {text: 'Keep', style: 'cancel'},
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () =>
            run(async () => {
              await foodListsApi.remove(open.id);
              setLists(current => current?.filter(item => item.id !== open.id) ?? null);
              setOpen(null);
            }, "The list wasn't deleted. Try again."),
        },
      ]);
    return (
      <View style={styles.tab}>
        <Pressable accessibilityLabel="All lists" accessibilityRole="button" onPress={() => setOpen(null)} style={styles.backRow}>
          <Icon color={colors.flameRedAccessible} name="arrow-left" size={iconSize.sm} surface={false} />
          <Text style={styles.link}>All lists</Text>
        </Pressable>
        <View style={styles.listHead}>
          <View style={styles.flex}>
            <Text accessibilityRole="header" style={styles.listTitle}>{open.name}</Text>
            <Text style={styles.muted}>{dishCountText(open.items.length)}</Text>
          </View>
          <Pressable accessibilityLabel="Rename list" accessibilityRole="button" disabled={busy} onPress={() => setForm('rename')} style={styles.iconButton}>
            <Icon color={colors.flameRedAccessible} name="edit" size={iconSize.md} surface={false} />
          </Pressable>
          <Pressable accessibilityLabel="Delete list" accessibilityRole="button" disabled={busy} onPress={removeList} style={styles.iconButton}>
            <Icon color={colors.flameRedAccessible} name="trash" size={iconSize.md} surface={false} />
          </Pressable>
        </View>
        {error && form === null ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        {open.items.length === 0 ? (
          <Text style={styles.empty}>No dishes yet. Open a dish and tap the list button to add it here.</Text>
        ) : (
          <View style={styles.card}>
            {open.items.map((item, index) => (
              <View key={item.menuItemId} style={[styles.row, index > 0 && styles.divider]}>
                <Pressable
                  accessibilityHint="Opens the dish"
                  accessibilityLabel={item.itemName}
                  accessibilityRole="button"
                  onPress={() => onOpenDish(item.menuItemId)}
                  style={styles.flex}>
                  <Text numberOfLines={2} style={styles.rowTitle}>{item.itemName}</Text>
                  <Text style={styles.muted}>
                    {[item.pricePaise ? listPrice(item.pricePaise) : null, item.availability === 'UNAVAILABLE' ? 'Not available now' : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityLabel={`Remove ${item.itemName} from this list`}
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() =>
                    run(async () => remember(await foodListsApi.removeItem(open.id, item.menuItemId)), "The dish wasn't removed. Try again.")
                  }
                  style={styles.iconButton}>
                  <Icon color={colors.textSecondary} name="close" size={iconSize.sm} surface={false} />
                </Pressable>
              </View>
            ))}
          </View>
        )}
        {sheets}
      </View>
    );
  }

  return (
    <View style={styles.tab}>
      {lists === null ? (
        failed ? (
          <View style={styles.center}>
            <Text style={styles.empty}>Your lists could not be loaded.</Text>
            <Button label="Try again" onPress={load} variant="outline" />
          </View>
        ) : (
          <View accessibilityRole="progressbar" style={styles.center}>
            <ActivityIndicator color={colors.flameRed} />
          </View>
        )
      ) : (
        <>
          {lists.length === 0 ? (
            <Text style={styles.empty}>Keep dishes together in a list: Sunday lunch, light dinners, for the kids.</Text>
          ) : (
            lists.map(list => (
              <Pressable
                key={list.id}
                accessibilityHint="Opens the list"
                accessibilityLabel={`${list.name}, ${dishCountText(list.itemCount)}`}
                accessibilityRole="button"
                disabled={busy}
                onPress={() => run(async () => setOpen(await foodListsApi.detail(list.id)), "The list didn't open. Try again.")}
                style={({pressed}) => [styles.card, styles.listRow, pressed && styles.pressed]}>
                <View style={styles.flex}>
                  <Text numberOfLines={1} style={styles.rowTitle}>{list.name}</Text>
                  <Text style={styles.muted}>{dishCountText(list.itemCount)}</Text>
                </View>
                <Icon color={colors.textSecondary} name="chevron-right" size={iconSize.sm} surface={false} />
              </Pressable>
            ))
          )}
          {error && form === null ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
          <Button label="New list" leftIcon="plus" onPress={() => setForm('new')} variant="outline" />
        </>
      )}
      {sheets}
    </View>
  );
}

/**
 * "Add to a list" for one dish: tap a list to add the dish to it, or make a new list with the dish in it.
 * The heart (Saved) is separate and unchanged.
 */
export function AddToListSheet({menuItemId, visible, onClose}: {menuItemId: string; visible: boolean; onClose: () => void}) {
  const [lists, setLists] = React.useState<FoodListSummary[] | null>(null);
  const [naming, setNaming] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<{text: string; error: boolean} | null>(null);

  React.useEffect(() => {
    if (!visible) {
      return;
    }
    setNaming(false);
    setMessage(null);
    setLists(null);
    foodListsApi.lists().then(setLists, () => setMessage({text: 'Your lists could not be loaded. Close and try again.', error: true}));
  }, [visible]);

  const add = (list: () => Promise<{id: string; name: string}>) => {
    if (busy) {
      return;
    }
    setBusy(true);
    setMessage(null);
    list()
      .then(async target => {
        await foodListsApi.addItem(target.id, menuItemId);
        setNaming(false);
        setMessage({text: `Added to ${target.name}`, error: false});
        setLists(await foodListsApi.lists().catch(() => lists));
      })
      .catch(failure => setMessage({text: foodListFailureText(failure, "That didn't save. Try again."), error: true}))
      .finally(() => setBusy(false));
  };
  const close = () => {
    if (!busy) onClose();
  };

  return (
    <Sheet onClose={close} title="Add to a list" visible={visible}>
      {naming ? (
        <NameForm
          action="Create list and add"
          busy={busy}
          error={message?.error ? message.text : ''}
          initial=""
          onSubmit={name => add(() => foodListsApi.create(name))}
        />
      ) : (
        <>
          {lists === null && !message ? (
            <View accessibilityRole="progressbar" style={styles.center}>
              <ActivityIndicator color={colors.flameRed} />
            </View>
          ) : null}
          {lists?.length ? (
            <View style={styles.card}>
              {lists.map((list, index) => (
                <Pressable
                  key={list.id}
                  accessibilityLabel={`Add to ${list.name}`}
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => add(async () => list)}
                  style={({pressed}) => [styles.row, index > 0 && styles.divider, pressed && styles.pressed]}>
                  <View style={styles.flex}>
                    <Text numberOfLines={1} style={styles.rowTitle}>{list.name}</Text>
                    <Text style={styles.muted}>{dishCountText(list.itemCount)}</Text>
                  </View>
                  <Icon color={colors.flameRedAccessible} name="plus" size={iconSize.sm} surface={false} />
                </Pressable>
              ))}
            </View>
          ) : null}
          {message ? (
            <Text accessibilityLiveRegion="polite" style={message.error ? styles.error : styles.done}>{message.text}</Text>
          ) : null}
          <Button disabled={busy} label="New list" leftIcon="plus" onPress={() => setNaming(true)} variant="outline" />
        </>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1, minWidth: 0},
  pressed: {opacity: 0.7},
  tab: {gap: spacing.sm},
  center: {alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xl},
  empty: {color: colors.textSecondary, fontSize: typography.small, lineHeight: 20, marginHorizontal: spacing.xxs},
  card: {borderRadius: radius.lg, borderWidth: borderWidth.standard, borderColor: colors.border, backgroundColor: colors.white},
  listRow: {minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm},
  row: {minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingLeft: spacing.md, paddingRight: spacing.xs, paddingVertical: spacing.xs},
  divider: {borderTopWidth: borderWidth.standard, borderTopColor: colors.border},
  rowTitle: {color: colors.espressoBrown, fontSize: typography.body, fontWeight: fontWeight.bold},
  muted: {color: colors.textSecondary, fontSize: 13, lineHeight: 18},
  backRow: {minHeight: 44, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  link: {color: colors.flameRedAccessible, fontSize: typography.small, fontWeight: fontWeight.semibold},
  listHead: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  listTitle: {color: colors.espressoBrown, fontSize: typography.heading, fontWeight: fontWeight.bold},
  iconButton: {width: touchTarget.minimum, height: touchTarget.minimum, alignItems: 'center', justifyContent: 'center'},
  error: {color: colors.error, fontSize: typography.small},
  done: {color: colors.successText, fontSize: typography.small, fontWeight: fontWeight.semibold},
  sheet: {
    gap: spacing.sm,
    paddingTop: spacing.xs,
    paddingHorizontal: spacing.md,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    backgroundColor: colors.white,
  },
  grab: {alignSelf: 'center', width: 40, height: 4, marginBottom: spacing.xxs, borderRadius: 2, backgroundColor: colors.border},
  sheetTitle: {color: colors.textPrimary, fontSize: typography.heading, fontWeight: fontWeight.bold},
  input: {
    minHeight: touchTarget.comfortable,
    paddingHorizontal: spacing.md,
    borderWidth: borderWidth.standard,
    borderColor: colors.borderStrong,
    borderRadius: radius.md,
    color: colors.textPrimary,
    fontSize: typography.body,
  },
});
