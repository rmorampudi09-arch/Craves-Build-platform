import React, {memo, useCallback, useEffect, useRef, useState} from 'react';
import {AccessibilityInfo, BackHandler, ScrollView, Text, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {useQueryClient} from '@tanstack/react-query';
import {Icon, type IconName} from '../../../shared/components';
import {borderWidth, colors, font, spacing, themedStyles, typography} from '../theme';
import {AppApiError} from '../../../core/http/apiError';
import {idempotencyKey, riderApi} from '../api/riderApi';
import {Banner} from '../components/Banner';
import {BottomAction} from '../components/BottomAction';
import {CountdownBar} from '../components/CountdownBar';
import {OfflineBanner} from '../components/OfflineBanner';
import {RateRow} from '../components/ui';
import {formatClock, formatKm, formatRupees} from '../domain/format';
import {whyHome, whyOffer} from '../domain/offerRules';
import {offerDeadlineMs, secondsLeft, type OfferAnswer} from '../domain/offerTiming';
import {problemOf, riderMessage} from '../domain/problem';
import {riderOnlineService} from '../native/riderOnlineService';
import {useRiderShell, type RiderScreenProps} from '../navigation';
import {riderKeys} from '../state/riderQueries';
import {useStrings} from '../strings/StringsProvider';

const CLOSE_AFTER_MS = 2000;

/** Why an Accept didn't get the order, as the pop-up says it. */
interface Ended {
  title: string;
  note?: string;
  icon: IconName;
}
const ANNOUNCE_AT = [30, 20, 10, 5];

/** Only this leaf re-renders each second. TalkBack hears it at 30, 20, 10 and 5 s, not every tick. */
const SecondsLeft = memo(function SecondsLeftView({deadline, label}: {deadline: number; label: (s: number) => string}) {
  const [now, setNow] = useState(Date.now());
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
  const previous = useRef(seconds);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    // A tick can skip a second, so announce on crossing a mark rather than on hitting it.
    const crossed = ANNOUNCE_AT.some(mark => seconds <= mark && previous.current > mark);
    previous.current = seconds;
    if (crossed) {
      AccessibilityInfo.announceForAccessibility(label(seconds));
    }
  }, [seconds, label]);
  return <Text style={styles.heading}>{label(seconds)}</Text>;
});

/**
 * The ringing offer (prototype v15): the time left on top, one locked amount, the whole trip in km and minutes, the two legs
 * side by side, the kitchen and the drop area, why it came, and a free decline. A next-order offer (afterTrip) shows the current trip on top and starts after its drop. An offer that runs out
 * unanswered closes without a message; only an Accept the server refuses says why.
 */
export function OfferScreen({route, navigation}: RiderScreenProps<'Offer'>) {
  const {strings, language} = useStrings();
  const o = strings.offer;
  const {riderId} = useRiderShell();
  const queryClient = useQueryClient();
  const {offer} = route.params;
  const deadline = offerDeadlineMs(route.params);
  const [ended, setEnded] = useState<Ended | null>(null);
  // Accept or Decline on its way: the other one waits, so one tap can't follow the other (each button holds its own repeats).
  const [answering, setAnswering] = useState<'accept' | 'decline' | null>(null);
  // An accept that got no answer: the offer stays open and both buttons come back (a repeated accept gets the same trip).
  const [failed, setFailed] = useState<string | null>(null);
  // Set once the screen has been asked to leave (see close below).
  const left = useRef(false);

  // A newer offer can replace this one on the same screen; start it fresh.
  useEffect(() => {
    setEnded(null);
    setAnswering(null);
    setFailed(null);
    left.current = false;
  }, [offer.offerId]);

  // The phone rings until the rider answers; the screen closing (accepted, declined, ended) stops it too.
  useEffect(() => () => riderOnlineService.stopRinging(offer.offerId), [offer.offerId]);

  // Like an incoming call: Back never drops a live offer by accident (it couldn't be opened again); Accept or Decline
  // decide, and once the offer has ended, Back closes the screen.
  useEffect(() => {
    if (ended) {
      return;
    }
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => subscription.remove();
  }, [ended]);

  // The offer whose time ran out. Keyed by id, so a newer offer on this screen is never closed by the old one's timer.
  const [lapsed, setLapsed] = useState<string | null>(null);
  useEffect(() => {
    const id = offer.offerId;
    const expiry = setTimeout(() => setLapsed(id), Math.max(0, deadline - Date.now()));
    return () => clearTimeout(expiry);
  }, [deadline, offer.offerId]);

  // The screen leaves once (Decline, time up, an ended offer, or the trip opening): a second goBack would pop the screen
  // under it, such as the trip a next-order offer came over.
  const close = useCallback(() => {
    if (!left.current) {
      left.current = true;
      navigation.goBack();
    }
  }, [navigation]);

  // Unanswered when time ran out: close at once, with no "expired" message. An Accept still on its way decides instead
  // (the trip opens, or why not shows); a Decline has already closed the screen.
  const timeUp = lapsed === offer.offerId && answering === null && !ended;
  useEffect(() => {
    if (timeUp) {
      close();
    }
  }, [timeUp, close]);

  useEffect(() => {
    if (!ended) {
      return;
    }
    AccessibilityInfo.announceForAccessibility(ended.note ? `${ended.title}. ${ended.note}` : ended.title);
    const timer = setTimeout(close, CLOSE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [ended, close]);

  // Accept or Reject tapped on the order card over another app answers here, as the buttons below do. The ref holds this
  // render's accept and decline; it does nothing once an answer is on its way or the offer has ended.
  const cardAnswer = useRef<(answer: OfferAnswer) => void>(() => undefined);
  const fromCard = route.params.answer;
  useEffect(() => {
    if (fromCard) {
      cardAnswer.current(fromCard);
    }
    return riderOnlineService.onOfferAnswer(answered => {
      if (answered.offerId === offer.offerId) {
        cardAnswer.current(answered.answer);
      }
    });
  }, [offer.offerId, fromCard]);

  async function accept() {
    if (secondsLeft(route.params, Date.now()) <= 0) {
      setEnded({title: o.expired, note: o.expiredNote, icon: 'clock-outline'});
      return;
    }
    setAnswering('accept');
    setFailed(null);
    riderOnlineService.stopRinging(offer.offerId);
    try {
      const trip = await riderApi.acceptOffer(offer.offerId, idempotencyKey('accept', offer.offerId, riderId));
      queryClient.setQueryData(riderKeys.activeTrip, trip);
      queryClient.invalidateQueries({queryKey: riderKeys.home});
      left.current = true;
      navigation.replace('Trip');
    } catch (error) {
      setAnswering(null);
      const code = error instanceof AppApiError ? error.code : undefined;
      if (code === 'OFFER_TAKEN') {
        setEnded({title: o.taken, note: o.takenNote, icon: 'close'});
      } else if (code === 'OFFER_EXPIRED' || code === 'OFFER_NOT_FOUND' || (error instanceof AppApiError && error.status === 410)) {
        setEnded({title: o.expired, note: o.expiredNote, icon: 'clock-outline'});
      } else {
        // No answer, or another refusal (a trip in progress, an inactive account): the server may have assigned the
        // trip anyway, so Home re-checks; the rider reads why in their own language. Only a refusal ends the offer.
        queryClient.invalidateQueries({queryKey: riderKeys.activeTrip});
        queryClient.invalidateQueries({queryKey: riderKeys.home});
        const problem = problemOf(error);
        // A retry only helps while the offer lasts; once its time is up, the reason is shown and the offer ends.
        if ((problem === 'offline' || problem === 'unavailable') && secondsLeft(route.params, Date.now()) > 0) {
          setFailed(riderMessage(error, strings, language));
        } else {
          setEnded({title: riderMessage(error, strings, language), icon: 'alert-outline'});
        }
      }
    }
  }

  function decline() {
    setAnswering('decline');
    riderApi.declineOffer(offer.offerId, idempotencyKey('decline', offer.offerId, riderId)).catch(() => undefined);
    close();
  }

  cardAnswer.current = answer => {
    if (answering === null && !ended) {
      (answer === 'accept' ? accept : decline)();
    }
  };

  // One amount, never its parts: the server's locked total.
  const pay = formatRupees(offer.payPaise);
  const next = offer.afterTrip;
  const kitchen = offer.kitchenName ?? offer.kitchenArea;
  const pickupKm = formatKm(offer.pickupDistanceM);
  // The reason, as drawn: the rule in one line, plus "only you" when nobody else is asked, or the next-order wording.
  const why = next ? o.whyNext : [whyOffer(offer.reason, o), offer.reason?.atOnce === 1 ? o.onlyYou : null].filter(Boolean).join(' ');
  const home = whyHome(offer.reason, o);
  const toKitchen = offer.pickupMinutes == null ? pickupKm : o.kmMinutes(pickupKm, offer.pickupMinutes);
  const payNote = next ? o.fromDrop(kitchen, pickupKm) : o.locked;
  const rows: [string, string][] = next
    ? next.foodReadyAt
      ? [[o.foodReadyAt, o.readyWhenArrive(formatClock(next.foodReadyAt))]]
      : []
    : offer.foodReadyInMinutes == null
      ? []
      : [[o.foodReadyIn, o.aboutMinutes(offer.foodReadyInMinutes)]];

  return (
    // A card over the screen underneath (Home, or the trip a next-order offer came over), not a whole screen: the dim
    // around it never closes it; only Accept, Not this one or the time running out do.
    <View style={styles.scrim} testID="rider-offer">
      <SafeAreaView
        edges={['bottom']}
        accessibilityViewIsModal={!ended}
        importantForAccessibility={ended ? 'no-hide-descendants' : 'auto'}
        style={styles.sheet}>
      {/* The time left runs along the card's top edge. */}
      <CountdownBar deadlineMs={deadline} totalMs={offer.expiresInSec * 1000} testID="rider-offer-countdown" />
      <OfflineBanner />
      {next ? (
        <View style={styles.currentTrip} testID="rider-offer-current-trip">
          <Text style={styles.currentTripLabel}>{o.currentTrip(next.dropLocality)}</Text>
          <Text style={styles.currentTripValue}>{o.minutesToDrop(next.dropMinutes)}</Text>
        </View>
      ) : null}
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content} bounces={false}>
        <View style={styles.titleRow}>
          <Icon name="bell-ring-outline" size={22} color={colors.flameRed} surface={false} />
          <Text accessibilityRole="header" style={styles.title}>
            {next ? o.nextTitle : o.title}
          </Text>
          {ended || timeUp ? null : <SecondsLeft deadline={deadline} label={o.secondsLeft} />}
        </View>
        <View accessible accessibilityLabel={`${o.atLeast} ${pay}. ${payNote}`} style={styles.pay}>
          <Text style={styles.payLabel}>{o.atLeast}</Text>
          <Text style={styles.payHero} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} testID="rider-offer-pay">
            {pay}
          </Text>
          <Text style={styles.payNote}>{payNote}</Text>
        </View>
        {next ? null : (
          <View style={styles.total} testID="rider-offer-total">
            <Text style={styles.totalKm}>{o.inAll(formatKm(offer.pickupDistanceM + offer.dropDistanceM))}</Text>
            <Text style={styles.totalMinutes}>{o.aboutMinutes(offer.estMinutes)}</Text>
          </View>
        )}
        <View style={styles.legs}>
          <View style={styles.leg} testID="rider-offer-kitchen">
            <Text style={styles.legKm}>{toKitchen}</Text>
            <Text style={styles.legLabel}>{next ? o.fromDropToKitchen : o.toKitchen}</Text>
          </View>
          <View style={[styles.leg, styles.legSecond]} testID="rider-offer-customer">
            <Text style={styles.legKm}>{formatKm(offer.dropDistanceM)}</Text>
            <Text style={styles.legLabel}>{o.toCustomer}</Text>
          </View>
        </View>
        <PlaceRow icon="shopping-outline" name={kitchen} sub={offer.kitchenName ? offer.kitchenArea : undefined} />
        <PlaceRow icon="map-marker-outline" name={offer.customerLocality} sub={o.dropArea} />
        {rows.length ? (
          <View style={styles.rows}>
            {rows.map(([label, value]) => (
              <RateRow key={label} label={label} value={value} />
            ))}
          </View>
        ) : null}
        {why ? (
          <Text style={styles.why} testID="rider-offer-why">
            {why}
          </Text>
        ) : null}
        {home ? (
          <Text style={styles.why} testID="rider-offer-home">
            {home}
          </Text>
        ) : null}
      </ScrollView>
      {/* Gone while the screen closes, so a late tap can't answer an offer that has ended. */}
      {ended || timeUp ? null : (
        <View style={styles.footer}>
          {failed ? <Banner tone="warning" text={failed} testID="rider-offer-failed" /> : null}
          <BottomAction
            label={next ? o.takeAfterDrop : o.accept}
            size="tall"
            onPress={accept}
            disabled={answering === 'decline'}
            testID="rider-offer-accept"
          />
          <BottomAction
            label={o.decline}
            variant="outline"
            size="compact"
            onPress={decline}
            disabled={answering === 'accept'}
            testID="rider-offer-decline"
          />
          <Text style={styles.note}>{next ? o.freeDeclineNext : o.freeDecline}</Text>
        </View>
      )}
      </SafeAreaView>
      {/* Why the order went elsewhere, over the card as drawn; it still closes by itself (CLOSE_AFTER_MS). */}
      {ended ? (
        <View style={styles.endedBack}>
          <View accessibilityViewIsModal accessibilityRole="alert" style={styles.endedBox} testID="rider-offer-ended">
            <View style={styles.endedIcon}>
              <Icon name={ended.icon} size={44} color={colors.textPrimary} surface={false} />
            </View>
            <Text accessibilityRole="header" style={styles.endedTitle}>
              {ended.title}
            </Text>
            {ended.note ? <Text style={styles.endedNote}>{ended.note}</Text> : null}
            <BottomAction
              label={next ? strings.common.back : strings.trip.backToWaiting}
              onPress={close}
              style={styles.endedButton}
              testID="rider-offer-ended-back"
            />
          </View>
        </View>
      ) : null}
    </View>
  );
}

/** A place on the offer, as drawn: its picture, the name bold (two lines at most), and a quiet line under it. */
function PlaceRow({icon, name, sub}: {icon: IconName; name: string; sub?: string}) {
  return (
    <View style={styles.place}>
      <Icon name={icon} size={22} color={colors.textPrimary} surface={false} />
      <View style={styles.placeWords}>
        <Text style={styles.placeName} numberOfLines={2}>
          {name}
        </Text>
        {sub ? <Text style={styles.placeSub}>{sub}</Text> : null}
      </View>
    </View>
  );
}

const styles = themedStyles(c => ({
  // The dim over the screen underneath (as the "Reached the kitchen?" sheet), and the white card on it: 28 dp top corners,
  // never taller than the screen; its middle scrolls when large text needs more room.
  scrim: {flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(38, 26, 21, 0.5)'},
  sheet: {maxHeight: '94%', backgroundColor: c.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28, overflow: 'hidden'},
  scroll: {flexGrow: 0, flexShrink: 1},
  content: {gap: 12, paddingHorizontal: spacing.md, paddingTop: 10, paddingBottom: spacing.xs},
  titleRow: {flexDirection: 'row', alignItems: 'center', gap: 10},
  title: {flex: 1, fontSize: 17, fontFamily: font.bold, color: c.textPrimary},
  pay: {gap: 0},
  payLabel: {fontFamily: font.semibold, fontSize: typography.small, color: c.textSecondary},
  // The locked pay, in Barlow Condensed so ₹1,240 still fits a 360 dp phone.
  payHero: {fontFamily: font.display, fontSize: typography.money, color: c.textPrimary, fontVariant: ['tabular-nums']},
  payNote: {marginTop: 4, fontFamily: font.semibold, fontSize: typography.small, color: c.textSecondary},
  total: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: spacing.xs},
  totalKm: {fontFamily: font.bold, fontSize: typography.heading, color: c.textPrimary},
  totalMinutes: {fontFamily: font.bold, fontSize: 15, color: c.textSecondary},
  // The two legs side by side in one framed box, as drawn.
  legs: {flexDirection: 'row', borderWidth: borderWidth.strong, borderColor: c.borderInteractive, borderRadius: 16, overflow: 'hidden'},
  leg: {flex: 1, paddingVertical: 10, paddingHorizontal: 12},
  legSecond: {borderLeftWidth: borderWidth.strong, borderLeftColor: c.borderInteractive},
  legKm: {fontFamily: font.bold, fontSize: typography.heading, color: c.textPrimary, fontVariant: ['tabular-nums']},
  legLabel: {fontFamily: font.semibold, fontSize: typography.small, color: c.textSecondary},
  place: {flexDirection: 'row', alignItems: 'center', gap: 10},
  placeWords: {flex: 1},
  placeName: {fontFamily: font.bold, fontSize: typography.body, color: c.textPrimary},
  placeSub: {fontFamily: font.semibold, fontSize: typography.small, color: c.textSecondary},
  rows: {gap: spacing.xs},
  why: {fontFamily: font.regular, fontSize: typography.small, color: c.textSecondary},
  // The trip still under way, above a next-order offer: the inverse strip, dark by day and light by night.
  currentTrip: {backgroundColor: c.inverse, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, gap: spacing.xxs},
  currentTripLabel: {fontFamily: font.regular, fontSize: typography.small, color: c.onInverse},
  currentTripValue: {fontSize: typography.heading, fontFamily: font.bold, color: c.onInverse},
  heading: {fontSize: 17, fontFamily: font.bold, color: c.textPrimary, fontVariant: ['tabular-nums']},
  note: {fontFamily: font.regular, fontSize: typography.small, color: c.textSecondary, textAlign: 'center'},
  // The pop-up: a white box in the middle of the dimmed screen, a calm round picture, the words, one button.
  endedBack: {position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center', padding: spacing.lg, backgroundColor: 'rgba(30, 21, 19, 0.55)'},
  endedBox: {width: '100%', maxWidth: 320, alignItems: 'center', gap: 10, paddingTop: 20, paddingHorizontal: 18, paddingBottom: 16, borderRadius: 24, backgroundColor: c.surface},
  endedIcon: {width: 88, height: 88, borderRadius: 44, alignItems: 'center', justifyContent: 'center', borderWidth: borderWidth.strong, borderColor: c.borderInteractive, backgroundColor: c.surface},
  endedTitle: {fontFamily: font.bold, fontSize: 19, color: c.textPrimary, textAlign: 'center'},
  endedNote: {fontFamily: font.semibold, fontSize: typography.small, color: c.textSecondary, textAlign: 'center'},
  endedButton: {alignSelf: 'stretch', marginTop: 6},
  // No line above the buttons: the white card runs on (prototype v15).
  footer: {paddingHorizontal: spacing.md, paddingTop: 10, paddingBottom: 14, gap: 10, backgroundColor: c.surface},
}));
