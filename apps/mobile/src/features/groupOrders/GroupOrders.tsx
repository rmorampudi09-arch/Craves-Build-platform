import React from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useAdvancedFeature} from '../../core/advanced/advancedFeatures';
import {borderWidth, colors, fontWeight, iconSize, radius, spacing, touchTarget, typography} from '../../design/tokens';
import {Button} from '../../shared/components/Button';
import {Icon} from '../../shared/components/Icon';
import {formatDishDetailPrice} from '../dishDetail/dishDetailPurchase';
import {getCustomerKitchenMenuImage} from '../kitchenProfile/kitchenProfilePresentation';
import {useCustomerKitchenProfileQuery} from '../kitchenProfile/query/kitchenProfileQueries';
import {
  GROUP_LINE_MAX,
  GROUP_NAME_LIMIT,
  groupFailureCode,
  groupFailureText,
  groupMoney,
  groupOrdersApi,
  timeLeftText,
  type GroupOrder,
  type GroupOrderSummary,
} from './groupOrdersApi';
import {usePageMargin} from '../../shared/components/WideLayout';

/** True when the server offers group orders; the entry points show only then. */
export const useGroupOrdersOn = () => useAdvancedFeature('group-orders');

const REFRESH_MS = 10_000;
const FAILED = "That didn't work. Check your connection and try again.";

export interface GroupOrdersModalProps {
  visible: boolean;
  onClose: () => void;
  /** Opened from a kitchen page: offers to start a group for that kitchen. */
  startKitchen?: {id: string; name: string};
  /** Every person's dishes are now in the host's cart: close this and open the cart. */
  onCheckedOut: () => void;
}

/**
 * Group orders in one full-screen sheet: start one for a kitchen, join one with a code, come back to an open
 * one, pick your own dishes, and (host) lock it and send everyone's dishes to the cart. The host pays.
 */
export function GroupOrdersModal({visible, onClose, startKitchen, onCheckedOut}: GroupOrdersModalProps) {
  const insets = useSafeAreaInsets();
  const pageMargin = usePageMargin();
  const [group, setGroup] = React.useState<GroupOrder | null>(null);
  const [mine, setMine] = React.useState<GroupOrderSummary[]>([]);
  const [picking, setPicking] = React.useState(false);
  const [name, setName] = React.useState('');
  const [code, setCode] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [copied, setCopied] = React.useState(false);

  const groupId = group?.id ?? null;
  React.useEffect(() => {
    if (!visible) {
      setGroup(null);
      setPicking(false);
      setError('');
      setCode('');
      return;
    }
    groupOrdersApi.mine().then(setMine, () => setMine([]));
  }, [visible]);

  // Friends add dishes on their own phones: read the group again every few seconds while it is on screen.
  React.useEffect(() => {
    if (!visible || !groupId) {
      return undefined;
    }
    const timer = setInterval(() => {
      groupOrdersApi.get(groupId).then(setGroup, () => undefined);
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [groupId, visible]);

  const run = (action: () => Promise<void>, fallback = FAILED) => {
    if (busy) {
      return;
    }
    setBusy(true);
    setError('');
    action()
      .catch(failure => setError(groupFailureText(failure, fallback)))
      .finally(() => setBusy(false));
  };
  const back = () => {
    if (busy) {
      return;
    }
    if (picking) {
      setPicking(false);
    } else if (group) {
      setGroup(null);
      setError('');
      groupOrdersApi.mine().then(setMine, () => undefined);
    } else {
      onClose();
    }
  };

  const me = group?.people.find(person => person.you) ?? null;
  const open = group?.status === 'OPEN';
  const running = open || group?.status === 'LOCKED';

  /** `target` is passed in, not read from state: the "Replace" answer comes back after the group was locked. */
  const pay = (target: GroupOrder, replaceCart: boolean) =>
    run(async () => {
      // The server takes everyone's dishes only from a locked group.
      const locked = target.status === 'OPEN' ? await groupOrdersApi.lock(target.id, target.version) : target;
      setGroup(locked);
      try {
        await groupOrdersApi.checkout(locked.id, locked.version, replaceCart);
      } catch (failure) {
        if (groupFailureCode(failure) !== 'HOST_CART_NOT_EMPTY') {
          throw failure;
        }
        Alert.alert('Replace your cart?', "Your cart has other dishes. They are removed and the group's dishes go in.", [
          {text: 'Keep my cart', style: 'cancel'},
          {text: 'Replace', onPress: () => pay(locked, true)},
        ]);
        return;
      }
      onCheckedOut();
    });

  const title = picking ? 'Add dishes' : group ? group.title : 'Group orders';
  return (
    <Modal animationType="slide" onRequestClose={back} visible={visible}>
      <View style={[styles.root, {paddingTop: insets.top, paddingHorizontal: pageMargin}]}>
        <View style={styles.header}>
          <Pressable accessibilityLabel={group ? 'Back' : 'Close'} accessibilityRole="button" onPress={back} style={styles.iconButton}>
            <Icon color={colors.espressoBrown} name={group ? 'arrow-left' : 'close'} size={iconSize.md} surface={false} />
          </Pressable>
          <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>{title}</Text>
        </View>

        {picking && group ? (
          <DishPicker
            busy={busy}
            group={group}
            onSet={(menuItemId, quantity) => run(async () => setGroup(await groupOrdersApi.setMyItem(group.id, menuItemId, quantity)))}
          />
        ) : group ? (
          <ScrollView contentContainerStyle={[styles.body, {paddingBottom: insets.bottom + spacing.xl}]} showsVerticalScrollIndicator={false}>
            {group.youAreHost && running ? (
              <View style={styles.codeCard}>
                <Text style={styles.label}>JOIN CODE</Text>
                <Text accessibilityLabel={`Join code ${group.joinCode.split('').join(' ')}`} selectable style={styles.code}>
                  {group.joinCode}
                </Text>
                <View style={styles.rowGap}>
                  <View style={styles.flex}>
                    <Button
                      label={copied ? 'Copied' : 'Copy'}
                      onPress={() => {
                        Clipboard.setStringAsync(group.joinCode).then(() => setCopied(true), () => undefined);
                      }}
                      variant="outline"
                    />
                  </View>
                  <View style={styles.flex}>
                    <Button
                      label="Share"
                      onPress={() => {
                        Share.share({
                          message: `Join my Craves group order "${group.title}". In the Craves app open Profile, then Group orders, and enter the code ${group.joinCode}.`,
                        }).catch(() => undefined);
                      }}
                    />
                  </View>
                </View>
                <Text style={styles.muted}>
                  {open ? timeLeftText(group.joinUntil) || 'Friends can join now.' : 'Locked. Nobody can join or change dishes.'}
                </Text>
              </View>
            ) : (
              <Text style={styles.muted}>
                {group.status === 'OPEN'
                  ? timeLeftText(group.joinUntil) || 'Open'
                  : group.status === 'LOCKED'
                    ? 'The host has locked this group order.'
                    : group.status === 'CHECKED_OUT'
                      ? 'The host has sent this group order to checkout.'
                      : 'This group order is closed.'}
              </Text>
            )}

            {open ? (
              <Button label="Add dishes" leftIcon="plus" onPress={() => setPicking(true)} variant="outline" />
            ) : null}

            <Text accessibilityRole="header" style={styles.section}>People · {group.people.length}</Text>
            <View style={styles.card}>
              {group.people.map((person, index) => (
                <View key={person.participantId} style={[styles.person, index > 0 && styles.divider]}>
                  <View style={styles.rowGap}>
                    <Text numberOfLines={1} style={[styles.personName, styles.flex]}>
                      {person.displayName}
                      {person.you ? ' (you)' : ''}
                      {person.host ? ' · Host' : ''}
                    </Text>
                    {person.subtotalPaise > 0 ? <Text style={styles.personTotal}>{groupMoney(person.subtotalPaise)}</Text> : null}
                    {group.youAreHost && running && !person.host ? (
                      <Pressable
                        accessibilityLabel={`Remove ${person.displayName} from the group`}
                        accessibilityRole="button"
                        disabled={busy}
                        onPress={() =>
                          Alert.alert(`Remove ${person.displayName}?`, 'Their dishes leave the group order.', [
                            {text: 'Keep', style: 'cancel'},
                            {
                              text: 'Remove',
                              style: 'destructive',
                              onPress: () =>
                                run(async () => setGroup(await groupOrdersApi.removePerson(group.id, person.participantId, group.version))),
                            },
                          ])
                        }
                        style={styles.iconButton}>
                        <Icon color={colors.textSecondary} name="close" size={iconSize.sm} surface={false} />
                      </Pressable>
                    ) : null}
                  </View>
                  {person.items.length ? (
                    person.items.map(item => (
                      <Text key={item.menuItemId} style={styles.muted}>
                        {item.quantity} × {item.itemName}
                      </Text>
                    ))
                  ) : (
                    <Text style={styles.muted}>No dishes yet</Text>
                  )}
                </View>
              ))}
            </View>

            <View style={styles.totalRow}>
              <Text style={styles.personName}>Food total</Text>
              <Text style={styles.total}>{groupMoney(group.subtotalPaise)}</Text>
            </View>
            <Text style={styles.muted}>
              {group.youAreHost
                ? 'You pay for the whole order in your cart. Settle shares with your friends directly.'
                : 'The host pays for the whole order. Settle your share with them directly.'}
            </Text>
            {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}

            {group.youAreHost && running ? (
              <>
                <View style={[styles.card, styles.lockRow]}>
                  <View style={styles.flex}>
                    <Text style={styles.personName}>Lock the group</Text>
                    <Text style={styles.muted}>Nobody can join or change dishes while it is locked.</Text>
                  </View>
                  <Switch
                    accessibilityLabel="Lock the group"
                    disabled={busy}
                    onValueChange={lock =>
                      run(async () => setGroup(await (lock ? groupOrdersApi.lock(group.id, group.version) : groupOrdersApi.unlock(group.id, group.version))))
                    }
                    thumbColor={colors.white}
                    trackColor={{false: colors.borderStrong, true: colors.success}}
                    value={!open}
                  />
                </View>
                <Button
                  disabled={busy || group.subtotalPaise === 0}
                  label={busy ? 'Please wait…' : 'Review and pay'}
                  loading={busy}
                  onPress={() => pay(group, false)}
                />
                <Button
                  disabled={busy}
                  label="Cancel group order"
                  onPress={() =>
                    Alert.alert('Cancel this group order?', "Everyone's dishes are dropped. Nothing was paid.", [
                      {text: 'Keep it', style: 'cancel'},
                      {
                        text: 'Cancel it',
                        style: 'destructive',
                        onPress: () =>
                          run(async () => {
                            await groupOrdersApi.cancel(group.id, group.version);
                            setGroup(null);
                            setMine(current => current.filter(item => item.id !== group.id));
                          }),
                      },
                    ])
                  }
                  variant="ghost"
                />
              </>
            ) : null}
            {!group.youAreHost && running && me ? (
              <Button
                disabled={busy}
                label="Leave this group"
                onPress={() =>
                  run(async () => {
                    await groupOrdersApi.leave(group.id);
                    setGroup(null);
                    setMine(current => current.filter(item => item.id !== group.id));
                  })
                }
                variant="ghost"
              />
            ) : null}
          </ScrollView>
        ) : (
          <ScrollView
            contentContainerStyle={[styles.body, {paddingBottom: insets.bottom + spacing.xl}]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}>
            <Text style={styles.muted}>
              Order from one kitchen together. Each person picks their own dishes; the host pays for all of it.
            </Text>
            <View>
              <Text style={styles.fieldLabel}>Your name <Text style={styles.optional}>(so friends know whose dishes are whose)</Text></Text>
              <TextInput
                accessibilityLabel="Your name"
                maxLength={GROUP_NAME_LIMIT}
                onChangeText={setName}
                placeholder="Your name"
                placeholderTextColor={colors.placeholder}
                style={styles.input}
                value={name}
              />
            </View>

            {startKitchen ? (
              <Button
                disabled={busy}
                label={`Start a group order from ${startKitchen.name}`}
                loading={busy}
                onPress={() => run(async () => setGroup(await groupOrdersApi.start(startKitchen.id, `${startKitchen.name} group order`, name)))}
              />
            ) : null}

            <Text accessibilityRole="header" style={styles.section}>Join with a code</Text>
            <View style={styles.rowGap}>
              <TextInput
                accessibilityLabel="Join code"
                autoCapitalize="characters"
                autoCorrect={false}
                maxLength={12}
                onChangeText={value => setCode(value.replace(/[^0-9a-zA-Z]/g, '').toUpperCase())}
                placeholder="Code from your friend"
                placeholderTextColor={colors.placeholder}
                style={[styles.input, styles.flex, styles.codeInput]}
                underlineColorAndroid="transparent"
                value={code}
              />
              <View style={styles.joinButton}>
                <Button
                  disabled={busy || code.length < 4}
                  label="Join"
                  onPress={() => run(async () => setGroup(await groupOrdersApi.join(code, name)), 'That code did not work. Check it and try again.')}
                  variant={startKitchen ? 'outline' : 'primary'}
                />
              </View>
            </View>
            {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}

            {mine.length ? (
              <>
                <Text accessibilityRole="header" style={styles.section}>Your group orders</Text>
                <View style={styles.card}>
                  {mine.map((item, index) => (
                    <Pressable
                      key={item.id}
                      accessibilityHint="Opens the group order"
                      accessibilityLabel={item.title}
                      accessibilityRole="button"
                      disabled={busy}
                      onPress={() => run(async () => setGroup(await groupOrdersApi.get(item.id)))}
                      style={({pressed}) => [styles.person, styles.mineRow, index > 0 && styles.divider, pressed && styles.pressed]}>
                      <View style={styles.flex}>
                        <Text numberOfLines={1} style={styles.personName}>{item.title}</Text>
                        <Text style={styles.muted}>
                          {item.youAreHost ? 'You are the host' : 'You joined'}
                          {item.status === 'LOCKED' ? ' · Locked' : ''}
                        </Text>
                      </View>
                      <Icon color={colors.textSecondary} name="chevron-right" size={iconSize.sm} surface={false} />
                    </Pressable>
                  ))}
                </View>
              </>
            ) : null}
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}

/** The group's kitchen menu with − / + for the caller's own dishes. Nothing here touches the normal cart. */
function DishPicker({group, busy, onSet}: {group: GroupOrder; busy: boolean; onSet: (menuItemId: string, quantity: number) => void}) {
  const insets = useSafeAreaInsets();
  const kitchen = useCustomerKitchenProfileQuery(group.kitchenId);
  const mine = group.people.find(person => person.you)?.items ?? [];
  const quantityOf = (menuItemId: string) => mine.find(item => item.menuItemId === menuItemId)?.quantity ?? 0;

  if (kitchen.isPending) {
    return (
      <View accessibilityRole="progressbar" style={styles.center}>
        <ActivityIndicator color={colors.flameRed} />
      </View>
    );
  }
  const dishes = kitchen.data?.menuItems ?? [];
  if (!dishes.length) {
    return (
      <View style={styles.center}>
        <Text style={styles.muted}>{kitchen.isError ? "This kitchen's dishes could not be loaded." : 'This kitchen has no dishes to order right now.'}</Text>
        {kitchen.isError ? <Button label="Try again" onPress={() => kitchen.refetch()} variant="outline" /> : null}
      </View>
    );
  }
  return (
    <ScrollView contentContainerStyle={[styles.body, {paddingBottom: insets.bottom + spacing.xl}]} showsVerticalScrollIndicator={false}>
      <Text style={styles.muted}>From {kitchen.data?.displayName ?? kitchen.data?.kitchenName}. These go to the group order, not to your own cart.</Text>
      <View style={styles.card}>
        {dishes.map((dish, index) => {
          const quantity = quantityOf(dish.id);
          const image = getCustomerKitchenMenuImage(dish);
          return (
            <View key={dish.id} style={[styles.dish, index > 0 && styles.divider]}>
              {image ? (
                <Image accessibilityIgnoresInvertColors source={{uri: image.url}} style={styles.dishPhoto} />
              ) : (
                <View style={styles.dishPhoto} />
              )}
              <View style={styles.flex}>
                <Text numberOfLines={2} style={styles.personName}>{dish.itemName}</Text>
                <Text style={styles.muted}>{formatDishDetailPrice(dish.price.amount, dish.price.currency)}</Text>
              </View>
              {quantity > 0 ? (
                <>
                  <Pressable
                    accessibilityLabel={`One less ${dish.itemName}`}
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => onSet(dish.id, quantity - 1)}
                    style={styles.step}>
                    <Text style={styles.stepText}>−</Text>
                  </Pressable>
                  <Text accessibilityLabel={`${quantity} of ${dish.itemName}`} style={styles.quantity}>{quantity}</Text>
                </>
              ) : null}
              <Pressable
                accessibilityLabel={quantity > 0 ? `One more ${dish.itemName}` : `Add ${dish.itemName}`}
                accessibilityRole="button"
                disabled={busy || quantity >= GROUP_LINE_MAX}
                onPress={() => onSet(dish.id, quantity + 1)}
                style={styles.step}>
                <Text style={styles.stepText}>+</Text>
              </Pressable>
            </View>
          );
        })}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1, backgroundColor: colors.white},
  flex: {flex: 1, minWidth: 0},
  pressed: {opacity: 0.7},
  header: {minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.xs},
  title: {flex: 1, color: colors.espressoBrown, fontSize: typography.heading, fontWeight: fontWeight.bold},
  iconButton: {width: touchTarget.minimum, height: touchTarget.minimum, alignItems: 'center', justifyContent: 'center'},
  body: {gap: spacing.md, paddingHorizontal: spacing.md, paddingTop: spacing.xs},
  center: {flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.sm, padding: spacing.xl},
  muted: {color: colors.textSecondary, fontSize: typography.small, lineHeight: 20},
  error: {color: colors.error, fontSize: typography.small},
  section: {color: colors.espressoBrown, fontSize: typography.heading, fontWeight: fontWeight.bold},
  label: {color: colors.textSecondary, fontSize: typography.tiny, fontWeight: fontWeight.bold, letterSpacing: 0.8},
  codeCard: {gap: spacing.sm, padding: spacing.md, borderRadius: radius.lg, backgroundColor: colors.surfaceMuted},
  code: {color: colors.espressoBrown, fontSize: 32, fontWeight: fontWeight.extrabold, letterSpacing: 4},
  rowGap: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  card: {borderRadius: radius.lg, borderWidth: borderWidth.standard, borderColor: colors.border, backgroundColor: colors.white},
  person: {gap: 2, paddingHorizontal: spacing.md, paddingVertical: spacing.sm},
  mineRow: {minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  divider: {borderTopWidth: borderWidth.standard, borderTopColor: colors.border},
  personName: {color: colors.espressoBrown, fontSize: typography.body, fontWeight: fontWeight.bold},
  personTotal: {color: colors.textPrimary, fontSize: typography.small, fontWeight: fontWeight.semibold},
  totalRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  total: {color: colors.espressoBrown, fontSize: typography.heading, fontWeight: fontWeight.bold},
  lockRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.md},
  fieldLabel: {marginBottom: spacing.xs, color: colors.textPrimary, fontSize: 16, fontWeight: fontWeight.semibold},
  optional: {color: colors.textSecondary, fontWeight: fontWeight.regular, fontSize: 13},
  input: {
    minHeight: touchTarget.comfortable,
    paddingHorizontal: spacing.md,
    borderWidth: borderWidth.standard,
    borderColor: colors.borderStrong,
    borderRadius: radius.md,
    color: colors.textPrimary,
    fontSize: typography.body,
  },
  codeInput: {letterSpacing: 2, fontWeight: fontWeight.semibold},
  joinButton: {width: 96},
  dish: {minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs},
  dishPhoto: {width: 56, height: 56, borderRadius: radius.sm, backgroundColor: colors.surfaceMuted},
  step: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    borderWidth: borderWidth.standard,
    borderColor: colors.borderStrong,
  },
  stepText: {color: colors.flameRedAccessible, fontSize: 22, fontWeight: fontWeight.bold, lineHeight: 26},
  quantity: {minWidth: 20, textAlign: 'center', color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.bold},
});
