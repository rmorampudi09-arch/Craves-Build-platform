import React from 'react';
import {Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import {colors, spacing, touchTarget, typography} from '../../design/tokens';
import {Badge} from '../../shared/components/Badge';
import {Button} from '../../shared/components/Button';
import {indiaDate} from '../dishBatches/dishBatches';
import {daysAgoText, indiaMomentText, whenMoment, whenOf, type When} from './indiaTime';
import {FullPage, PageBody, PageFooter, PageState, Quote, pageStyles, useAction, useLoad} from './pageParts';
import {
  PARTY_NOTE_LIMIT,
  PARTY_REASONS,
  PARTY_REASON_LIMIT,
  dishesTotal,
  paiseToRupees,
  partyMoney,
  partyOrdersApi,
  partyState,
  portionsText,
  rupeesToPaise,
  type PartyRequest,
} from './partyOrdersApi';
import {WhenPicker} from './WhenPicker';

export interface ChefPartyOrdersModalProps {
  visible: boolean;
  onClose: () => void;
}

/** Party requests for the chef's own kitchen: read one, send a price per portion, or decline it. */
export function ChefPartyOrdersModal({visible, onClose}: ChefPartyOrdersModalProps) {
  return visible ? <ChefPartyPage onClose={onClose} /> : null;
}

const summary = (request: PartyRequest) =>
  `${request.guests ? `${request.guests} ${request.guests === 1 ? 'guest' : 'guests'} · ` : ''}${portionsText(request.portions)} · asked ${daysAgoText(request.createdAt)}`;

function ChefPartyPage({onClose}: {onClose: () => void}) {
  const {data, setData, failed, reload} = useLoad(partyOrdersApi.chefRequests);
  const [openId, setOpenId] = React.useState<string | null>(null);
  const open = data?.find(request => request.id === openId);
  const mayAnswer = open && (open.status === 'REQUESTED' || open.status === 'QUOTED') && Date.parse(open.eventAt) > Date.now();
  const onChanged = (changed: PartyRequest) => {
    setData(data?.map(item => (item.id === changed.id ? changed : item)));
    setOpenId(null);
  };

  return (
    <FullPage closes={!open} onBack={open ? () => setOpenId(null) : onClose} title={open ? 'Party request' : 'Party requests'}>
      {open && mayAnswer ? (
        <AnswerRequest key={open.id} onChanged={onChanged} reload={reload} request={open} />
      ) : open ? (
        <ClosedRequest request={open} />
      ) : !data ? (
        failed ? <PageState onRetry={reload} text="Party requests could not be loaded." /> : <PageState />
      ) : !data.length ? (
        <PageState text="No party requests yet. Customers send them from your kitchen page." />
      ) : (
        <PageBody>
          <View style={pageStyles.card}>
            {data.map((request, index) => {
              const state = partyState(request, 'chef');
              return (
                <Pressable
                  key={request.id}
                  accessibilityHint="Opens the request"
                  accessibilityLabel={`${indiaMomentText(request.eventAt)}, ${summary(request)}, ${state.label}`}
                  accessibilityRole="button"
                  onPress={() => setOpenId(request.id)}
                  style={({pressed}) => [pageStyles.listRow, index > 0 && pageStyles.divider, pressed && pageStyles.pressed]}>
                  <View style={pageStyles.flex}>
                    <Text style={pageStyles.strong}>{indiaMomentText(request.eventAt)}</Text>
                    <Text style={pageStyles.muted}>{summary(request)}</Text>
                  </View>
                  <Badge label={state.label} tone={state.tone} />
                </Pressable>
              );
            })}
          </View>
        </PageBody>
      )}
    </FullPage>
  );
}

function RequestHead({request}: {request: PartyRequest}) {
  return (
    <View style={[pageStyles.card, pageStyles.padded]}>
      <Text style={pageStyles.strong}>{indiaMomentText(request.eventAt)}</Text>
      <Text style={pageStyles.muted}>{summary(request)}</Text>
      {request.notes ? <Quote text={request.notes} /> : null}
    </View>
  );
}

/** A request that takes no price any more. */
function ClosedRequest({request}: {request: PartyRequest}) {
  const state = partyState(request, 'chef');
  return (
    <PageBody>
      <RequestHead request={request} />
      <Badge label={state.label} tone={state.tone} />
      <View style={pageStyles.card}>
        {request.dishes.map((dish, index) => (
          <View key={dish.menuItemId} style={[pageStyles.listRow, index > 0 && pageStyles.divider]}>
            <Text style={[pageStyles.strong, pageStyles.flex]}>{dish.name} × {dish.quantity}</Text>
            {dish.unitPricePaise !== null ? <Text style={pageStyles.text}>{partyMoney(dish.unitPricePaise)} each</Text> : null}
          </View>
        ))}
      </View>
      {request.totalPaise !== null ? <Total paise={request.totalPaise} /> : null}
      {request.status === 'ACCEPTED' ? (
        // The server says "accepted" before the money is there, so the chef is told not to cook from this page.
        <Text style={pageStyles.muted}>The customer accepted your price. Start cooking only when the paid order is in your orders.</Text>
      ) : null}
      {request.declineReason ? <Quote text={request.declineReason} /> : null}
    </PageBody>
  );
}

const Total = ({paise}: {paise: number | null}) => (
  <View style={pageStyles.row}>
    <Text style={[pageStyles.strong, pageStyles.flex]}>Total</Text>
    <Text accessibilityLiveRegion="polite" style={pageStyles.total}>{paise === null ? '–' : partyMoney(paise)}</Text>
  </View>
);

function AnswerRequest({request, onChanged, reload}: {request: PartyRequest; onChanged: (request: PartyRequest) => void; reload: () => void}) {
  const policy = useLoad(partyOrdersApi.policy);
  const [prices, setPrices] = React.useState<Record<string, string>>(() =>
    Object.fromEntries(request.dishes.map(dish => [dish.menuItemId, dish.unitPricePaise === null ? '' : paiseToRupees(dish.unitPricePaise)])),
  );
  const [validUntil, setValidUntil] = React.useState<When>(() =>
    request.priceValidUntil && !request.expired ? whenOf(request.priceValidUntil) : {date: null, time: null},
  );
  const [note, setNote] = React.useState(request.priceNote ?? '');
  const [declining, setDeclining] = React.useState(false);
  const [reason, setReason] = React.useState('');
  const {busy, error, setError, run} = useAction(PARTY_REASONS);

  const priced = request.dishes.map(dish => ({...dish, unitPricePaise: rupeesToPaise(prices[dish.menuItemId]!)}));
  const total = dishesTotal(priced);
  /** A refusal means the request changed: read it again. */
  const answer = (action: () => Promise<PartyRequest>) =>
    run(async () => {
      try {
        onChanged(await action());
      } catch (failure) {
        reload();
        throw failure;
      }
    });
  const send = () => {
    const until = whenMoment(validUntil);
    if (total === null) {
      setError('Enter a price for every dish, up to ₹1,00,000 a portion.');
    } else if (total === 0) {
      setError(PARTY_REASONS.QUOTE_TOTAL_ZERO!);
    } else if (!until) {
      setError('Choose until when your price is valid.');
    } else if (Date.parse(until) <= Date.now() || Date.parse(until) > Date.parse(request.eventAt)) {
      setError(PARTY_REASONS.INVALID_VALID_UNTIL!);
    } else {
      answer(() =>
        partyOrdersApi.sendPrice(request.id, {
          lines: priced.map(dish => ({menuItemId: dish.menuItemId, unitPricePaise: dish.unitPricePaise!})),
          validUntil: until,
          ...(note.trim() ? {note: note.trim()} : {}),
          expectedVersion: request.version,
        }),
      );
    }
  };

  if (declining) {
    return (
      <>
        <PageBody>
          <RequestHead request={request} />
          <View style={pageStyles.group}>
            <Text style={pageStyles.label}>Why can't you take it? The customer sees this.</Text>
            <TextInput
              accessibilityLabel="Reason for the customer"
              autoFocus
              maxLength={PARTY_REASON_LIMIT}
              multiline
              onChangeText={setReason}
              placeholder="Fully booked that day"
              placeholderTextColor={colors.placeholder}
              style={[pageStyles.input, pageStyles.notes]}
              value={reason}
            />
          </View>
        </PageBody>
        <PageFooter error={error}>
          <Button disabled={busy} label="Go back" onPress={() => setDeclining(false)} style={pageStyles.flex} variant="outline" />
          <Button
            disabled={!reason.trim()}
            label="Decline"
            loading={busy}
            onPress={() => answer(() => partyOrdersApi.decline(request.id, reason))}
            style={pageStyles.flex}
          />
        </PageFooter>
      </>
    );
  }

  const percent = policy.data?.depositPercent;
  return (
    <>
      <PageBody>
        <RequestHead request={request} />
        <View style={pageStyles.group}>
          <Text accessibilityRole="header" style={pageStyles.section}>Your price per portion</Text>
          <View style={pageStyles.card}>
            {request.dishes.map((dish, index) => (
              <View key={dish.menuItemId} style={[pageStyles.listRow, index > 0 && pageStyles.divider]}>
                <View style={pageStyles.flex}>
                  <Text style={pageStyles.strong}>{dish.name} × {dish.quantity}</Text>
                  {dish.listPricePaise !== null ? <Text style={pageStyles.muted}>Menu price {partyMoney(dish.listPricePaise)}</Text> : null}
                </View>
                <View style={[pageStyles.input, styles.price]}>
                  <Text style={styles.rupee}>₹</Text>
                  <TextInput
                    accessibilityLabel={`Price for one ${dish.name}, in rupees`}
                    keyboardType="decimal-pad"
                    maxLength={9}
                    onChangeText={value => {
                      setError('');
                      setPrices(current => ({...current, [dish.menuItemId]: value}));
                    }}
                    style={styles.priceInput}
                    value={prices[dish.menuItemId]}
                  />
                </View>
              </View>
            ))}
          </View>
          <Total paise={total} />
        </View>
        <View style={pageStyles.group}>
          <Text accessibilityRole="header" style={pageStyles.strong}>Price valid until</Text>
          <WhenPicker
            min={indiaDate(Date.now())}
            onChange={value => {
              setError('');
              setValidUntil(value);
            }}
            value={validUntil}
          />
        </View>
        <View style={pageStyles.group}>
          <Text style={pageStyles.label}>Note for the customer (optional)</Text>
          <TextInput
            accessibilityLabel="Note for the customer, optional"
            maxLength={PARTY_NOTE_LIMIT}
            multiline
            onChangeText={setNote}
            style={[pageStyles.input, pageStyles.notes]}
            value={note}
          />
        </View>
        <Text style={pageStyles.muted}>
          {percent ? `The customer pays ${percent === 100 ? 'the full price' : `a ${percent}% deposit`} to confirm. ` : ''}
          You don't see their name or number until then.
        </Text>
      </PageBody>
      <PageFooter error={error}>
        <Button disabled={busy} label="Decline" onPress={() => setDeclining(true)} style={pageStyles.flex} variant="outline" />
        <Button label="Send price" loading={busy} onPress={send} style={styles.send} />
      </PageFooter>
    </>
  );
}

const styles = StyleSheet.create({
  price: {width: 118, flexDirection: 'row', alignItems: 'center', gap: spacing.xxs},
  rupee: {color: colors.textSecondary, fontSize: typography.body},
  priceInput: {flex: 1, minHeight: touchTarget.minimum, padding: 0, color: colors.textPrimary, fontSize: typography.body},
  send: {flex: 2},
});
