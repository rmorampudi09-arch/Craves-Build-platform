// Steps 3 and 4 of the trip: ride to the customer, then hand over (docs/riders/SCREENS.md 11 and 12), as prototype v15;
// when the code can't be used or nobody answers, Craves decides at the door (CravesChecking).
import React, {useEffect, useState} from 'react';
import {AccessibilityInfo, Text, View} from 'react-native';
import {Icon} from '../../../../shared/components';
import {useReducedMotionPreference} from '../../../../design/reducedMotion';
import {colors, font, iconSize, radius, spacing, themedStyles, typography} from '../../theme';
import {DEMO_OTP} from '../../api/riderApi.mock';
import {Banner} from '../../components/Banner';
import {BottomAction} from '../../components/BottomAction';
import {CodeBoxes} from '../../components/CodeBoxes';
import {RefusalNotices} from '../../components/RefusalNotices';
import {Sheet} from '../../components/Sheet';
import {StepBar} from '../../components/StepBar';
import {RiderScreen} from '../../components/ui';
import {distanceMeters, formatClock, formatKm, formatRupees} from '../../domain/format';
import {riderOnlineService} from '../../native/riderOnlineService';
import {isDemo} from '../../riderConfig';
import {useRiderMe} from '../../state/riderQueries';
import {useStrings} from '../../strings/StringsProvider';
import {AddressCard, call, distanceLine, InfoLine, navigateTo, SlideFooter, SyncNote, text, TripHeader, type StepProps} from './parts';

const NEAR_DROP_M = 200;
// Further than this from the address, Delivered asks first; it never refuses (the pin can be wrong), and Craves is told.
const FAR_DROP_M = 350;
// A fix older than this says nothing about where the rider stands now.
const FRESH_FIX_MS = 120_000;

/** Why the server refused the last OTP; set from the queue, so a code replayed after going offline lands here too. */
export interface OtpError {
  attemptsLeft?: number;
  lockedMessage?: string;
}

export function ToCustomer({trip, run, syncing}: StepProps) {
  const t = useStrings().strings.trip;
  const maskedCalls = useRiderMe().data?.features.maskedCalls === true;
  const distance = distanceLine(trip.dropDistanceM, trip.customer, t);
  const pay = formatRupees(trip.payPaise);
  return (
    <RiderScreen
      plain
      header={<TripHeader trip={trip} sub={trip.pickedUpAt ? t.pickedUpClock(formatClock(trip.pickedUpAt)) : t.lockedPay(pay)} />}
      testID="rider-to-customer"
      footer={<SlideFooter label={t.atDoor} onConfirm={() => run('arrived-drop')} testID="rider-reached-customer" />}>
      <StepBar step={3} />
      <SyncNote show={syncing} />
      <RefusalNotices tripId={trip.tripId} />
      <Text accessibilityRole="header" style={text.title}>
        {t.deliverToName(trip.customer.firstName)}
      </Text>
      <AddressCard icon="home-outline" place={trip.customer} />
      <View style={styles.lines}>
        {distance ? <InfoLine icon="navigation-variant-outline">{distance}</InfoLine> : null}
        {/* One amount: any kitchen wait is already in the final pay, never shown apart. */}
        <InfoLine icon="currency-inr">{`${t.payForTrip}: ${pay}`}</InfoLine>
      </View>
      <View style={styles.buttons}>
        <BottomAction
          label={t.navigate}
          variant="go"
          leftIcon="navigation-variant"
          accessibilityHint={t.navigateNote}
          onPress={() => navigateTo(trip.customer)}
          testID="rider-navigate"
        />
        <BottomAction
          label={t.callName(trip.customer.firstName)}
          variant="outline"
          size="compact"
          leftIcon="phone-outline"
          onPress={() => call(trip.customer.phone)}
          testID="rider-call-customer"
        />
      </View>
      {maskedCalls ? (
        <Text style={text.small} testID="rider-masked-calls">
          {t.maskedCalls}
        </Text>
      ) : null}
      <Text style={text.small} testID="rider-no-deadline">
        {t.noDeadline}
      </Text>
    </RiderScreen>
  );
}

export function Deliver({
  trip,
  run,
  syncing,
  otp,
  setOtp,
  otpError,
  onCall,
  onNotAnswering,
}: StepProps & {
  otp: string;
  setOtp: (otp: string) => void;
  otpError: OtpError | null;
  onCall: () => void;
  onNotAnswering: () => void;
}) {
  const t = useStrings().strings.trip;
  const name = trip.customer.firstName;
  const fix = riderOnlineService.lastFix();
  const distance = fix ? distanceMeters(fix, trip.customer) : null;
  const near = distance !== null && distance <= NEAR_DROP_M;

  const still = useReducedMotionPreference();
  // How far the phone is from the address, while Delivered waits for "Yes, I'm at the gate".
  const [far, setFar] = useState<string | null>(null);

  async function send() {
    if (!(await run('delivered', {method: 'OTP', otp, fix: riderOnlineService.lastFix()}))) {
      setOtp(''); // the reason shows under the boxes
    }
  }

  function deliver() {
    const here = riderOnlineService.lastFix();
    const away = here && (here.ageMs === undefined || here.ageMs < FRESH_FIX_MS) ? distanceMeters(here, trip.customer) : null;
    if (away === null || away <= FAR_DROP_M) {
      send();
      return;
    }
    setFar(away < 1000 ? `${Math.round(away / 10) * 10} m` : formatKm(away));
  }

  return (
    <RiderScreen
      plain
      header={<TripHeader trip={trip} sub={t.lockedPay(formatRupees(trip.payPaise))} />}
      testID="rider-deliver"
      footer={
        <View style={styles.tight}>
          <BottomAction label={t.delivered} disabled={otp.length !== 4} onPress={deliver} testID="rider-delivered" />
          <Text style={[text.small, text.center]}>{t.deliveredWhen}</Text>
        </View>
      }>
      <Sheet visible={far !== null} still={still} title={t.farAsk(far ?? '')} icon="map-marker-outline" tone="soon" onClose={() => setFar(null)} testID="rider-far-sheet">
        <Text style={text.body}>{t.farCheck}</Text>
        <BottomAction
          label={t.farYes}
          onPress={() => {
            setFar(null);
            send();
          }}
          testID="rider-far-yes"
        />
        <BottomAction label={t.farNo} variant="outline" onPress={() => setFar(null)} testID="rider-far-no" />
      </Sheet>
      <StepBar step={4} />
      <SyncNote show={syncing} />
      <RefusalNotices tripId={trip.tripId} />
      <View style={styles.tight}>
        <Text accessibilityRole="header" style={text.title}>
          {t.otpTitle(name)}
        </Text>
        <Text style={text.sub}>{t.otpNote(name)}</Text>
      </View>
      {distance !== null ? (
        <View style={styles.tight}>
          <DropChip near={near} label={near ? t.nearDrop : t.farDrop(formatKm(distance))} />
          {near ? null : <Text style={text.small}>{t.farNote}</Text>}
        </View>
      ) : null}
      <CodeBoxes
        value={otp}
        onChangeText={setOtp}
        attemptsLeft={otpError?.attemptsLeft}
        lockedMessage={otpError?.lockedMessage}
        // The way out when nobody comes to the door, right under the boxes.
        below={<BottomAction label={t.notAnswering} variant="ghost" onPress={onNotAnswering} style={styles.link} testID="rider-unreachable" />}
        testID="rider-otp-input"
      />
      {isDemo ? <Text style={text.small}>{t.demoOtp(DEMO_OTP)}</Text> : null}
      <BottomAction label={t.callName(name)} variant="outline" size="compact" leftIcon="phone-outline" onPress={onCall} testID="rider-call-customer" />
    </RiderScreen>
  );
}

/**
 * Craves decides this delivery at the door (Trip.opsCheckSince, or a code locked after five wrong tries): ops calls the
 * customer, then the rider. Nothing the rider taps ends the trip meanwhile; the right code still delivers it while the
 * code isn't locked and the rider is at the door.
 */
export function CravesChecking({
  trip,
  syncing,
  locked,
  away,
  supportPhone,
  onCall,
  onCode,
}: Pick<StepProps, 'trip' | 'syncing'> & {
  /** The code can't be tried again (423 OTP_LOCKED): no way back to the boxes. */
  locked: boolean;
  /** A code typed offline came back wrong after the rider was told to go: no "stay near the door", no way back to the boxes. */
  away: boolean;
  supportPhone?: string;
  onCall: () => void;
  /** Back to the code boxes: the customer came out. */
  onCode: () => void;
}) {
  const t = useStrings().strings.trip;
  const name = trip.customer.firstName;
  const body = away ? t.opsCheckAway(name) : t.opsCheckBody(name);
  // It takes the place of the screen the rider was on, so TalkBack says what happens now.
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(`${t.opsCheckTitle}. ${body}`);
  }, [t.opsCheckTitle, body]);
  return (
    <RiderScreen
      plain
      header={<TripHeader trip={trip} sub={t.lockedPay(formatRupees(trip.payPaise))} />}
      testID="rider-craves-checking"
      footer={
        <View style={styles.tight}>
          <BottomAction
            label={t.callSupport}
            leftIcon="phone-outline"
            disabled={!supportPhone}
            onPress={() => {
              if (supportPhone) {
                call(supportPhone);
              }
            }}
            testID="rider-call-support"
          />
          <BottomAction label={t.callName(name)} variant="outline" size="compact" leftIcon="phone-outline" onPress={onCall} testID="rider-call-customer" />
        </View>
      }>
      <StepBar step={4} />
      <SyncNote show={syncing} />
      <RefusalNotices tripId={trip.tripId} />
      <View style={styles.tight}>
        <Text accessibilityRole="header" style={text.title}>
          {t.opsCheckTitle}
        </Text>
        <Text style={text.sub}>{body}</Text>
      </View>
      {locked ? <Banner tone="warning" text={t.codeClosed} testID="rider-code-closed" /> : null}
      {trip.opsCheckSince ? (
        <Text style={text.small} testID="rider-checking-since">
          {t.checkingSince(formatClock(trip.opsCheckSince))}
        </Text>
      ) : null}
      {locked || away ? null : (
        <BottomAction label={t.cameOut(name)} variant="ghost" onPress={onCode} style={styles.link} testID="rider-came-out" />
      )}
    </RiderScreen>
  );
}

/** "Near drop point" (or how far away) from the last GPS fix, as a pill; advisory only, the server decides. */
function DropChip({near, label}: {near: boolean; label: string}) {
  const color = near ? colors.successText : colors.warningText;
  return (
    <View accessible accessibilityLabel={label} style={[styles.chip, {backgroundColor: near ? colors.successSoft : colors.warningSoft}]}>
      <Icon name="map-marker-outline" size={iconSize.xs} color={color} surface={false} />
      <Text style={[styles.chipText, {color}]}>{label}</Text>
    </View>
  );
}

const styles = themedStyles(() => ({
  lines: {gap: 6},
  buttons: {gap: 10},
  tight: {gap: spacing.xs},
  link: {alignSelf: 'flex-start'},
  chip: {
    minHeight: 32,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
  },
  chipText: {flexShrink: 1, fontSize: typography.small, fontFamily: font.bold},
}));
