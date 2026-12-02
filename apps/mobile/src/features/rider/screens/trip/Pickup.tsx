// Steps 1 and 2 of the trip: ride to the kitchen, then collect the bag (docs/riders/SCREENS.md 9 and 10), as prototype v15.
import React, {useEffect, useState} from 'react';
import {Modal, Pressable, Text, View} from 'react-native';
import {Icon} from '../../../../shared/components';
import {colors, font, iconSize, indicLine, spacing, themedStyles, typography} from '../../theme';
import type {Trip} from '../../api/contract';
import {BottomAction} from '../../components/BottomAction';
import {RefusalNotices} from '../../components/RefusalNotices';
import {StepBar} from '../../components/StepBar';
import {Card, RiderScreen} from '../../components/ui';
import {formatClock, formatOrderCode, formatRupees} from '../../domain/format';
import type {ReachedPrompt} from '../../native/riderOnlineService';
import {useStrings} from '../../strings/StringsProvider';
import {AddressCard, call, distanceLine, InfoLine, navigateTo, SlideFooter, SyncNote, text, TripHeader, TripRows, type StepProps} from './parts';

export function ToKitchen({trip, run, syncing, reached, onNotYet}: StepProps & {reached?: ReachedPrompt | null; onNotYet?: () => void}) {
  const {strings, language} = useStrings();
  const t = strings.trip;
  // Yes on the heads-up (Google Maps in front) is already the answer: post the step, no sheet.
  useEffect(() => {
    if (reached?.yes) {
      run('arrived-pickup');
    }
  }, [reached, run]);
  const distance = distanceLine(trip.pickupDistanceM, trip.kitchen, t);
  return (
    <RiderScreen
      plain
      header={<TripHeader trip={trip} sub={t.lockedPay(formatRupees(trip.payPaise))} />}
      testID="rider-to-kitchen"
      footer={<SlideFooter label={t.reachedKitchen} onConfirm={() => run('arrived-pickup')} testID="rider-reached-kitchen" />}>
      {reached && !reached.yes ? (
        <Modal transparent animationType="slide" onRequestClose={onNotYet} testID="rider-reached-sheet">
          <View style={styles.sheetBack}>
            <View style={styles.sheet}>
              <View style={styles.grip} />
              <Text accessibilityRole="header" style={[styles.sheetTitle, language !== 'en' && styles.sheetTitleIndic]}>
                {t.reachedTitle(reached.kitchenName || trip.kitchen.kitchenName)}
              </Text>
              <Text style={text.body}>{t.reachedBody(reached.distanceM)}</Text>
              {trip.chefReadyAt ? <TripRows rows={[[t.foodReady, t.aboutClock(formatClock(trip.chefReadyAt))]]} /> : null}
              <BottomAction label={t.reachedYes} onPress={() => run('arrived-pickup')} testID="rider-reached-yes" />
              <BottomAction label={t.reachedNotYet} variant="outline" onPress={() => onNotYet?.()} testID="rider-reached-not-yet" />
              <Text style={[text.small, styles.center]}>{t.reachedNotYetNote}</Text>
            </View>
          </View>
        </Modal>
      ) : null}
      <StepBar step={1} />
      <SyncNote show={syncing} />
      <RefusalNotices tripId={trip.tripId} />
      <Text accessibilityRole="header" style={text.title}>
        {t.pickUpFromName(trip.kitchen.kitchenName)}
      </Text>
      <AddressCard icon="shopping-outline" place={trip.kitchen} noLandmark={t.noLandmark} />
      <View style={styles.lines}>
        {distance ? <InfoLine icon="navigation-variant-outline">{distance}</InfoLine> : null}
        <InfoLine icon="clock-outline">{foodReadyLine(trip, t)}</InfoLine>
      </View>
      <View style={styles.buttons}>
        <BottomAction
          label={t.navigate}
          variant="go"
          leftIcon="navigation-variant"
          accessibilityHint={t.navigateNote}
          onPress={() => navigateTo(trip.kitchen)}
          testID="rider-navigate"
        />
        <BottomAction
          label={t.callChef}
          variant="outline"
          size="compact"
          leftIcon="phone-outline"
          onPress={() => call(trip.kitchen.chefPhone)}
          testID="rider-call-chef"
        />
      </View>
      <Text style={text.small}>{t.askNote}</Text>
    </RiderScreen>
  );
}

/** At the kitchen: the code to match with the chef's screen, the bag, whether the food is ready, Call chef and "Picked up". */
export function AtKitchen({trip, run, syncing}: StepProps) {
  const t = useStrings().strings.trip;
  const ready = Boolean(trip.chefReadyAt);
  return (
    <RiderScreen
      plain
      header={<TripHeader trip={trip} sub={t.lockedPay(formatRupees(trip.payPaise))} />}
      testID="rider-pickup-check"
      footer={<SlideFooter label={t.pickedUp} onConfirm={() => run('picked-up')} testID="rider-picked-up" />}>
      <StepBar step={2} />
      <SyncNote show={syncing} />
      <RefusalNotices tripId={trip.tripId} />
      <Text accessibilityRole="header" style={text.title}>
        {t.matchCode}
      </Text>
      <CodeBoard trip={trip} />
      <InfoLine icon="shopping-outline">
        {t.itemsFromFor(trip.itemsCount, trip.kitchen.kitchenName, trip.customer.firstName, trip.customer.area)}
      </InfoLine>
      {/* Green with a tick once the chef has marked the food ready. */}
      <Card style={styles.food}>
        <Icon name={ready ? 'check' : 'clock-outline'} size={22} color={ready ? colors.successText : colors.textSecondary} surface={false} />
        <Text style={[styles.foodText, ready && styles.foodReady]} testID="rider-food-status">
          {foodReadyLine(trip, t)}
        </Text>
      </Card>
      <BottomAction
        label={t.callChef}
        variant="outline"
        size="compact"
        leftIcon="phone-outline"
        onPress={() => call(trip.kitchen.chefPhone)}
        testID="rider-call-chef"
      />
    </RiderScreen>
  );
}

/**
 * The order code as the chef's screen shows it: the first four quiet, the last four big, in a dark frame that is one
 * button ("Show to chef") for a full-screen copy the chef can read across the counter (tap anywhere to close). A code
 * of another shape shows whole.
 */
function CodeBoard({trip}: {trip: Trip}) {
  const t = useStrings().strings.trip;
  const [shown, setShown] = useState(false);
  const code = formatOrderCode(trip.orderCode);
  const parts = code.split(' ');
  const [head, tail] = parts.length === 2 ? parts : ['', code];
  const spelled = t.codeA11y(trip.orderCode.replace(/^#/, '').split('').join(' '));
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={spelled}
        accessibilityHint={t.showChef}
        onPress={() => setShown(true)}
        style={({pressed}) => [styles.board, pressed && styles.boardPressed]}
        testID="rider-show-chef">
        {head ? (
          <Text style={styles.codeHead} testID="rider-order-code-head">
            {head}
          </Text>
        ) : null}
        <Text adjustsFontSizeToFit minimumFontScale={0.5} numberOfLines={1} style={styles.code} testID="rider-order-code">
          {tail}
        </Text>
        <View style={styles.show}>
          <Text style={styles.showText}>{t.showChef}</Text>
          <Icon name="chevron-right" size={iconSize.xs} color={colors.redText} surface={false} />
        </View>
      </Pressable>
      <Modal visible={shown} animationType="none" statusBarTranslucent onRequestClose={() => setShown(false)}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={spelled}
          accessibilityHint={t.showChefNote}
          onPress={() => setShown(false)}
          style={styles.full}
          testID="rider-show-chef-full">
          <Text adjustsFontSizeToFit minimumFontScale={0.3} numberOfLines={1} style={styles.fullCode}>
            {code}
          </Text>
          <Text style={styles.fullItems}>{t.itemsFor(trip.itemsCount, trip.customer.firstName, trip.customer.area)}</Text>
          <Text style={styles.fullNote}>{t.showChefNote}</Text>
        </Pressable>
      </Modal>
    </>
  );
}

/** "Food ready about 20:10", or a whole sentence saying the chef hasn't said: on the way to the kitchen and at it. */
function foodReadyLine(trip: Trip, t: {foodReadyAbout: (time: string) => string; foodReadyNotSaid: string}): string {
  return trip.chefReadyAt ? t.foodReadyAbout(formatClock(trip.chefReadyAt)) : t.foodReadyNotSaid;
}

const styles = themedStyles(c => ({
  // The reached sheet, as drawn: white, 28 dp top corners, over a dimmed trip screen.
  sheetBack: {flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(38, 26, 21, 0.5)'},
  sheet: {backgroundColor: c.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: spacing.md, paddingBottom: spacing.lg, gap: spacing.sm},
  grip: {width: 44, height: 5, borderRadius: 3, backgroundColor: c.border, alignSelf: 'center'},
  sheetTitle: {fontSize: 28, lineHeight: 34, fontFamily: font.bold, color: c.textPrimary},
  sheetTitleIndic: indicLine(28),
  center: {textAlign: 'center'},
  lines: {gap: 6},
  buttons: {gap: 10},
  // The code frame, as drawn: white, a 3 dp ink line, 20 dp corners; Barlow Condensed so the big four fit at 48.
  board: {alignItems: 'center', gap: 4, padding: 10, borderRadius: 20, borderWidth: 3, borderColor: c.textPrimary, backgroundColor: c.surface},
  boardPressed: {backgroundColor: c.muted},
  codeHead: {fontFamily: font.display, fontSize: 22, letterSpacing: 2.6, color: c.textSecondary, fontVariant: ['tabular-nums']},
  code: {alignSelf: 'stretch', fontFamily: font.display, fontSize: typography.money, letterSpacing: 3, color: c.textPrimary, textAlign: 'center', fontVariant: ['tabular-nums']},
  show: {flexDirection: 'row', alignItems: 'center', gap: 4},
  showText: {fontFamily: font.bold, fontSize: typography.small, color: c.redText},
  food: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingVertical: 12, paddingHorizontal: 14},
  foodText: {flex: 1, fontFamily: font.bold, fontSize: 17, color: c.textPrimary},
  foodReady: {color: c.successText},
  // The full-screen copy for the chef keeps the kitchen's panel colour.
  full: {flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.xl, backgroundColor: c.kitchen},
  fullCode: {alignSelf: 'stretch', fontFamily: font.display, fontSize: 132, letterSpacing: 4, color: c.kitchenInk, textAlign: 'center', fontVariant: ['tabular-nums']},
  fullItems: {fontFamily: font.regular, fontSize: typography.body, color: c.kitchenInk, textAlign: 'center'},
  fullNote: {fontFamily: font.semibold, fontSize: typography.body, color: c.kitchenSub, textAlign: 'center'},
}));
