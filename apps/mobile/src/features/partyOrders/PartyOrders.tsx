import React from 'react';
import {Alert, Image, Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import {createCorrelationId} from '../../core/http/correlation';
import {borderWidth, colors, fontWeight, iconSize, radius, spacing, touchTarget, typography} from '../../design/tokens';
import {Badge} from '../../shared/components/Badge';
import {Button} from '../../shared/components/Button';
import {Icon} from '../../shared/components/Icon';
import {indiaDate} from '../dishBatches/dishBatches';
import {getCustomerKitchenMenuImage} from '../kitchenProfile/kitchenProfilePresentation';
import {useCustomerKitchenProfileQuery} from '../kitchenProfile/query/kitchenProfileQueries';
import {daysAgoText, indiaDayText, indiaMomentText, whenMoment, type When} from './indiaTime';
import {ErrorText, FullPage, PageBody, PageFooter, PageState, Quote, pageStyles, useAction, useLoad} from './pageParts';
import {
  PARTY_DISHES_MAX,
  PARTY_NOTE_LIMIT,
  PARTY_PORTIONS_MAX,
  PARTY_REASONS,
  askProblem,
  depositText,
  noticeText,
  partyMoney,
  partyOrdersApi,
  partyState,
  portionsText,
  type NewPartyRequest,
  type PartyRequest,
} from './partyOrdersApi';
import {WhenPicker} from './WhenPicker';

export interface PartyOrdersModalProps {
  visible: boolean;
  onClose: () => void;
  /** Opened from a kitchen's page: starts with asking this kitchen. Without it the page lists the customer's requests. */
  kitchen?: {id: string; name: string};
  /** The price was accepted, or an accepted request still has to be paid: start the payment of this request. */
  onPay: (request: PartyRequest) => void;
  /** The accepted request already has its order: open that order. */
  onOpenOrder: (orderId: string) => void;
}

/** Party orders for the customer: ask one kitchen for a price, follow the answers, accept a price and go on to pay. */
export function PartyOrdersModal({visible, ...props}: PartyOrdersModalProps) {
  return visible ? <PartyOrdersPage {...props} /> : null;
}

function PartyOrdersPage({onClose, kitchen, onPay, onOpenOrder}: Omit<PartyOrdersModalProps, 'visible'>) {
  const [asking, setAsking] = React.useState(kitchen !== undefined);
  return (
    <FullPage closes onBack={onClose} title={asking ? 'Plan a party' : 'Party requests'}>
      {asking && kitchen ? (
        <AskForPrice kitchen={kitchen} onAsked={() => setAsking(false)} />
      ) : (
        <MyRequests onOpenOrder={onOpenOrder} onPay={onPay} />
      )}
    </FullPage>
  );
}

function AskForPrice({kitchen, onAsked}: {kitchen: {id: string; name: string}; onAsked: () => void}) {
  const policy = useLoad(partyOrdersApi.policy);
  const profile = useCustomerKitchenProfileQuery(kitchen.id);
  const [when, setWhen] = React.useState<When>({date: null, time: null});
  const [guests, setGuests] = React.useState('');
  const [notes, setNotes] = React.useState('');
  const [wanted, setWanted] = React.useState<Record<string, number>>({});
  const [adding, setAdding] = React.useState(false);
  const {busy, error, setError, run} = useAction(PARTY_REASONS);
  // The same request sent again after a lost answer keeps its key, so the chef never sees it twice.
  const sent = React.useRef<{body: string; key: string} | null>(null);

  if (policy.failed || (profile.isError && !profile.data)) {
    return (
      <PageState
        onRetry={() => {
          policy.reload();
          void profile.refetch();
        }}
        text="This page could not be loaded."
      />
    );
  }
  if (policy.data === undefined || profile.isPending) {
    return <PageState />;
  }
  const rules = policy.data;
  const menu = profile.data?.menuItems ?? [];
  if (!rules) {
    return <PageState text="Party orders are not open yet." />;
  }
  if (!menu.length) {
    return <PageState text={`${kitchen.name} has no dishes on the menu right now.`} />;
  }

  const chosen = menu.filter(dish => wanted[dish.id] !== undefined);
  const others = menu.filter(dish => wanted[dish.id] === undefined);
  const portions = chosen.reduce((sum, dish) => sum + wanted[dish.id]!, 0);
  const canAdd = others.length > 0 && chosen.length < PARTY_DISHES_MAX;
  const showMenu = canAdd && (adding || !chosen.length);
  const set = (dishId: string, quantity: number | null) => {
    setError('');
    setWanted(current => {
      const next = {...current};
      if (quantity === null) {
        delete next[dishId];
      } else {
        next[dishId] = Math.min(quantity, PARTY_PORTIONS_MAX);
      }
      return next;
    });
  };
  const send = () => {
    const eventAt = whenMoment(when);
    const problem = askProblem({eventAt, guests, portions}, rules);
    if (problem || !eventAt) {
      setError(problem ?? '');
      return;
    }
    const request: NewPartyRequest = {
      kitchenId: kitchen.id,
      eventAt,
      ...(guests ? {guests: Number(guests)} : {}),
      ...(notes.trim() ? {notes: notes.trim()} : {}),
      items: chosen.filter(dish => wanted[dish.id]! > 0).map(dish => ({menuItemId: dish.id, quantity: wanted[dish.id]!})),
    };
    const body = JSON.stringify(request);
    if (sent.current?.body !== body) {
      sent.current = {body, key: createCorrelationId()};
    }
    const {key} = sent.current;
    run(async () => {
      await partyOrdersApi.ask(request, key);
      onAsked();
    });
  };

  return (
    <>
      <PageBody>
        <View style={pageStyles.row}>
          {profile.data?.chefPhotoUrl ? (
            <Image accessibilityIgnoresInvertColors source={{uri: profile.data.chefPhotoUrl}} style={styles.avatar} />
          ) : null}
          <View style={pageStyles.flex}>
            <Text style={pageStyles.strong}>Order a party from {kitchen.name}</Text>
            <Text style={pageStyles.muted}>
              {`At least ${portionsText(rules.minPortions)}${rules.minLeadHours ? `, ${noticeText(rules.minLeadHours)} ahead` : ''}. ${kitchen.name} sends you a price.`}
            </Text>
          </View>
        </View>

        <WhenPicker
          min={indiaDate(Date.now() + rules.minLeadHours * 3_600_000)}
          onChange={value => {
            setError('');
            setWhen(value);
          }}
          value={when}
        />
        <View style={pageStyles.group}>
          <Text style={pageStyles.label}>Guests (optional)</Text>
          <TextInput
            accessibilityLabel="Guests, optional"
            keyboardType="number-pad"
            maxLength={5}
            onChangeText={value => setGuests(value.replace(/\D/g, ''))}
            style={pageStyles.input}
            value={guests}
          />
        </View>

        <View style={pageStyles.group}>
          <View style={pageStyles.row}>
            <Text accessibilityRole="header" style={[pageStyles.section, pageStyles.flex]}>Dishes</Text>
            {chosen.length && canAdd ? (
              <Pressable accessibilityRole="button" accessibilityState={{expanded: showMenu}} onPress={() => setAdding(!adding)} style={styles.linkTap}>
                <Text style={styles.link}>{showMenu ? 'Done' : 'Add dishes'}</Text>
              </Pressable>
            ) : null}
          </View>
          {chosen.length ? (
            <View style={pageStyles.card}>
              {chosen.map((dish, index) => (
                <View key={dish.id} style={[styles.dish, index > 0 && pageStyles.divider]}>
                  <DishPhoto url={getCustomerKitchenMenuImage(dish)?.url} />
                  <Text numberOfLines={3} style={[pageStyles.strong, pageStyles.flex]}>{dish.itemName}</Text>
                  <PortionStepper name={dish.itemName} onChange={quantity => set(dish.id, quantity)} value={wanted[dish.id]!} />
                </View>
              ))}
            </View>
          ) : null}
          {chosen.length ? <Text accessibilityLiveRegion="polite" style={pageStyles.muted}>{portionsText(portions)}</Text> : null}
          {showMenu ? (
            <View style={pageStyles.card}>
              {others.map((dish, index) => (
                <View key={dish.id} style={[styles.dish, index > 0 && pageStyles.divider]}>
                  <DishPhoto url={getCustomerKitchenMenuImage(dish)?.url} />
                  <Text numberOfLines={3} style={[pageStyles.strong, pageStyles.flex]}>{dish.itemName}</Text>
                  <Button accessibilityLabel={`Add ${dish.itemName}`} label="Add" onPress={() => set(dish.id, 1)} style={styles.add} variant="outline" />
                </View>
              ))}
            </View>
          ) : null}
        </View>

        <View style={pageStyles.group}>
          <Text style={pageStyles.label}>Notes for {kitchen.name} (optional)</Text>
          <TextInput
            accessibilityLabel={`Notes for ${kitchen.name}, optional`}
            maxLength={PARTY_NOTE_LIMIT}
            multiline
            onChangeText={setNotes}
            style={[pageStyles.input, pageStyles.notes]}
            value={notes}
          />
        </View>
        <View style={[pageStyles.box, styles.info]}>
          <Icon color={colors.textSecondary} name="info" size={iconSize.sm} surface={false} />
          <Text style={[pageStyles.muted, pageStyles.flex]}>
            {`Nothing is charged now. ${kitchen.name} replies with a price; you decide then. ${depositText(rules.depositPercent)}`.trim()}
          </Text>
        </View>
      </PageBody>
      <PageFooter error={error}>
        <Button label={`Ask ${kitchen.name} for a price`} loading={busy} onPress={send} style={pageStyles.flex} />
      </PageFooter>
    </>
  );
}

const DishPhoto = ({url}: {url?: string}) =>
  url ? <Image accessibilityIgnoresInvertColors source={{uri: url}} style={styles.photo} /> : <View style={styles.photo} />;

/** − number +. The number can be typed: nobody taps + thirty times. null takes the dish out. */
function PortionStepper({name, value, onChange}: {name: string; value: number; onChange: (value: number | null) => void}) {
  return (
    <View style={styles.stepper}>
      <Pressable accessibilityLabel={`Fewer ${name}`} accessibilityRole="button" hitSlop={STEP_SLOP} onPress={() => onChange(value > 1 ? value - 1 : null)} style={styles.step}>
        <Text style={styles.stepText}>−</Text>
      </Pressable>
      <TextInput
        accessibilityLabel={`Portions of ${name}`}
        keyboardType="number-pad"
        maxLength={4}
        onBlur={() => value === 0 && onChange(null)}
        onChangeText={typed => onChange(Number(typed.replace(/\D/g, '')))}
        selectTextOnFocus
        style={styles.quantity}
        value={value ? String(value) : ''}
      />
      <Pressable accessibilityLabel={`More ${name}`} accessibilityRole="button" disabled={value >= PARTY_PORTIONS_MAX} hitSlop={STEP_SLOP} onPress={() => onChange(value + 1)} style={styles.step}>
        <Text style={styles.stepText}>+</Text>
      </Pressable>
    </View>
  );
}

function MyRequests({onPay, onOpenOrder}: Pick<PartyOrdersModalProps, 'onPay' | 'onOpenOrder'>) {
  const {data, setData, failed, reload} = useLoad(partyOrdersApi.mine);
  const [openId, setOpenId] = React.useState<string | null>(null);

  if (!data) {
    return failed ? <PageState onRetry={reload} text="Your party requests could not be loaded." /> : <PageState />;
  }
  if (!data.length) {
    return <PageState text="No party requests yet. Open a kitchen and choose Plan a party." />;
  }
  // A price to answer or to pay stands open; everything else is one line until it is tapped.
  const waitsForYou = (request: PartyRequest) => {
    const {label} = partyState(request, 'customer');
    return label === 'Price ready' || label === 'Pay to confirm';
  };
  const full = data.filter(waitsForYou);
  const rest = data.filter(request => !waitsForYou(request));
  const card = (request: PartyRequest) => (
    <RequestDetails
      key={request.id}
      onChanged={changed => setData(data.map(item => (item.id === changed.id ? changed : item)))}
      onOpenOrder={onOpenOrder}
      onPay={onPay}
      reload={reload}
      request={request}
    />
  );
  return (
    <PageBody>
      {full.map(request => <View key={request.id} style={pageStyles.card}>{card(request)}</View>)}
      {rest.length ? (
        <View style={pageStyles.card}>
          {rest.map((request, index) => (
            <View key={request.id} style={index > 0 && pageStyles.divider}>
              {openId === request.id ? card(request) : <RequestRow onPress={() => setOpenId(request.id)} request={request} />}
            </View>
          ))}
        </View>
      ) : null}
    </PageBody>
  );
}

function useKitchenName(kitchenId: string): string {
  const {data} = useCustomerKitchenProfileQuery(kitchenId);
  return data?.displayName ?? data?.kitchenName ?? 'Home kitchen';
}

function RequestRow({request, onPress}: {request: PartyRequest; onPress: () => void}) {
  const state = partyState(request, 'customer');
  const kitchen = useKitchenName(request.kitchenId);
  return (
    <Pressable
      accessibilityHint="Shows the request"
      accessibilityLabel={`${kitchen}, ${indiaDayText(request.eventAt)}, ${state.label}`}
      accessibilityRole="button"
      onPress={onPress}
      style={({pressed}) => [pageStyles.listRow, pressed && pageStyles.pressed]}>
      <View style={pageStyles.flex}>
        <Text style={pageStyles.strong}>{kitchen} · {indiaDayText(request.eventAt)}</Text>
        <Text numberOfLines={2} style={pageStyles.muted}>
          {request.status === 'DECLINED' && request.declineReason
            ? `“${request.declineReason}”`
            : `${portionsText(request.portions)} · sent ${daysAgoText(request.createdAt)}`}
        </Text>
      </View>
      <Badge label={state.label} tone={state.tone} />
    </Pressable>
  );
}

function RequestDetails({
  request,
  onChanged,
  reload,
  onPay,
  onOpenOrder,
}: {
  request: PartyRequest;
  onChanged: (request: PartyRequest) => void;
  reload: () => void;
} & Pick<PartyOrdersModalProps, 'onPay' | 'onOpenOrder'>) {
  const kitchen = useKitchenName(request.kitchenId);
  const {busy, error, run} = useAction(PARTY_REASONS);
  const state = partyState(request, 'customer');
  const priced = request.totalPaise !== null;
  const canCancel = request.status === 'REQUESTED' || request.status === 'QUOTED';
  /** A refusal means the request is not what this screen shows: read it again. */
  const change = (action: () => Promise<void>) =>
    run(async () => {
      try {
        await action();
      } catch (failure) {
        reload();
        throw failure;
      }
    });

  return (
    <View style={pageStyles.padded}>
      <View style={styles.head}>
        <Text style={[styles.headText, pageStyles.flex]}>{kitchen} · {indiaMomentText(request.eventAt)}</Text>
        <Badge label={state.label} tone={state.tone} />
      </View>
      <Text style={pageStyles.muted}>
        {request.guests ? `${request.guests} ${request.guests === 1 ? 'guest' : 'guests'} · ` : ''}{portionsText(request.portions)}
      </Text>
      <View style={pageStyles.divider} />
      {request.dishes.map(dish => (
        <View key={dish.menuItemId} style={pageStyles.row}>
          <Text style={[pageStyles.text, pageStyles.flex]}>{dish.name} × {dish.quantity}</Text>
          {dish.unitPricePaise !== null ? (
            <Text style={pageStyles.text}>{partyMoney(dish.unitPricePaise)} each · {partyMoney(dish.unitPricePaise * dish.quantity)}</Text>
          ) : null}
        </View>
      ))}
      {priced ? (
        <>
          <View style={pageStyles.divider} />
          <View style={pageStyles.row}>
            <Text style={[pageStyles.strong, pageStyles.flex]}>Total</Text>
            <Text style={pageStyles.total}>{partyMoney(request.totalPaise!)}</Text>
          </View>
          {request.depositPercent === 100 ? (
            <Text style={pageStyles.muted}>{depositText(100)}</Text>
          ) : request.depositPercent && request.depositPaise !== null ? (
            <View style={pageStyles.row}>
              <Text style={[pageStyles.muted, pageStyles.flex]}>Deposit to confirm ({request.depositPercent}%)</Text>
              <Text style={pageStyles.strong}>{partyMoney(request.depositPaise)}</Text>
            </View>
          ) : null}
          <Text style={pageStyles.muted}>Delivery and taxes are added when you pay.</Text>
        </>
      ) : null}
      {request.notes ? <Text style={pageStyles.muted}>You wrote: “{request.notes}”</Text> : null}
      {request.priceNote ? <Quote text={request.priceNote} /> : null}
      {request.status === 'DECLINED' && request.declineReason ? <Quote text={request.declineReason} /> : null}
      {state.label === 'Price ready' && request.priceValidUntil ? (
        <Text style={styles.validity}>This price is valid until {indiaMomentText(request.priceValidUntil)}</Text>
      ) : null}
      {state.label === 'Price ended' ? (
        <Text style={styles.validity}>This price is no longer valid. {kitchen} can send you a new one.</Text>
      ) : null}
      <ErrorText text={error} />
      {canCancel ? (
        <View style={styles.actions}>
          <Button
            disabled={busy}
            label="Cancel request"
            onPress={() =>
              Alert.alert('Cancel this request?', 'Nothing was paid. You can ask again at any time.', [
                {text: 'Keep it', style: 'cancel'},
                {text: 'Cancel request', style: 'destructive', onPress: () => change(async () => onChanged(await partyOrdersApi.cancel(request.id)))},
              ])
            }
            style={styles.action}
            variant="outline"
          />
          {state.label === 'Price ready' ? (
            <Button
              label="Accept price"
              loading={busy}
              onPress={() =>
                change(async () => {
                  const accepted = await partyOrdersApi.accept(request.id, request.version);
                  onChanged(accepted);
                  onPay(accepted);
                })
              }
              style={styles.action}
            />
          ) : null}
        </View>
      ) : null}
      {state.label === 'Pay to confirm' ? <Button label="Pay to confirm" onPress={() => onPay(request)} /> : null}
      {request.orderId ? <Button label="Open the order" onPress={() => onOpenOrder(request.orderId!)} variant="outline" /> : null}
    </View>
  );
}

// The buttons are drawn 40 wide so the dish name keeps its room; the taps reach the full 48.
const STEP_SLOP = {left: 4, right: 4};

const styles = StyleSheet.create({
  avatar: {width: 44, height: 44, borderRadius: radius.pill},
  linkTap: {minHeight: touchTarget.minimum, justifyContent: 'center', paddingLeft: spacing.sm},
  link: {color: colors.flameRedAccessible, fontSize: typography.small, fontWeight: fontWeight.semibold},
  dish: {minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs},
  photo: {width: 48, height: 48, borderRadius: radius.sm, backgroundColor: colors.surfaceMuted},
  add: {minHeight: touchTarget.minimum, paddingHorizontal: spacing.md},
  stepper: {flexDirection: 'row', alignItems: 'center', borderRadius: radius.sm, borderWidth: borderWidth.standard, borderColor: colors.borderStrong},
  step: {width: 40, height: touchTarget.minimum, alignItems: 'center', justifyContent: 'center'},
  stepText: {color: colors.flameRedAccessible, fontSize: 22, fontWeight: fontWeight.bold},
  quantity: {
    minWidth: 44,
    height: touchTarget.minimum,
    padding: 0,
    textAlign: 'center',
    color: colors.textPrimary,
    fontSize: typography.body,
    fontWeight: fontWeight.bold,
  },
  info: {flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs},
  head: {flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm},
  headText: {color: colors.espressoBrown, fontSize: typography.body, fontWeight: fontWeight.bold},
  validity: {color: colors.warningText, fontSize: typography.small, fontWeight: fontWeight.semibold},
  actions: {flexDirection: 'row', gap: spacing.xs},
  action: {flex: 1, paddingHorizontal: spacing.sm},
});
