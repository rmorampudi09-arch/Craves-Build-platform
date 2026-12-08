// The customer-not-answering steps (docs/riders/SCREENS.md 13), as prototype v15: two calls, a wait at the door, then
// Craves decides (ask-craves): ops calls the customer, then the rider. No photo and no "mark failed": only the right code
// or ops ends the trip. The steps say where the rider is; the footer holds the one thing to do now.
import React, {useEffect, useState, type ReactNode} from 'react';
import {BackHandler, Pressable, Text, View} from 'react-native';
import {Icon} from '../../../../shared/components';
import {colors, font, spacing, themedStyles, typography} from '../../theme';
import {BottomAction} from '../../components/BottomAction';
import {RefusalNotices} from '../../components/RefusalNotices';
import {RiderScreen} from '../../components/ui';
import {formatClock, formatRupees} from '../../domain/format';
import {useStrings} from '../../strings/StringsProvider';
import {SyncNote, text, TripHeader, type StepProps} from './parts';

type StepState = 'done' | 'current' | 'locked';

export function NotAnswering({
  trip,
  run,
  syncing,
  callTimes,
  onCall,
  onBack,
}: StepProps & {
  /** When the rider tapped Call at the door, oldest first. */
  callTimes: number[];
  onCall: () => void;
  /** Back to the OTP boxes. */
  onBack: () => void;
}) {
  const {strings} = useStrings();
  const t = strings.trip;
  const name = trip.customer.firstName;
  const [first, second] = callTimes;
  // The door wait starts at the second call (Trip.unreachableWaitSeconds).
  const waitMs = trip.unreachableWaitSeconds * 1000;
  const waitEnds = second === undefined ? null : second + waitMs;
  const waitOver = useHasPassed(waitEnds);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  // One thing to do now: call, call again, wait (asking Craves stays locked), then ask Craves. Calling again stays a tap
  // away in the body. Once asked, the trip screen shows Craves checking (Trip.opsCheckSince).
  let action: ReactNode;
  if (first === undefined) {
    action = <BottomAction label={t.callName(name)} leftIcon="phone-outline" onPress={onCall} testID="rider-call-1" />;
  } else if (second === undefined) {
    action = <BottomAction label={t.callAgain} leftIcon="phone-outline" onPress={onCall} testID="rider-call-2" />;
  } else {
    action = (
      <BottomAction
        label={t.askCraves(name)}
        leftIcon={waitOver ? 'headset' : 'lock-outline'}
        disabled={!waitOver}
        accessibilityHint={waitOver ? undefined : t.unlocksAfterTimer}
        onPress={() => run('ask-craves')}
        testID="rider-ask-craves"
      />
    );
  }

  return (
    <RiderScreen plain header={<TripHeader trip={trip} sub={t.lockedPay(formatRupees(trip.payPaise))} />} testID="rider-not-answering" footer={action}>
      <SyncNote show={syncing} />
      <RefusalNotices tripId={trip.tripId} />
      <View style={styles.tight}>
        <Text accessibilityRole="header" style={text.title}>
          {t.unreachableTitle}
        </Text>
        <Text style={text.sub}>{t.paidEitherWay}</Text>
      </View>
      <View style={styles.steps}>
        {/* The call steps answer a tap, as before; the footer holds the same call. */}
        <StepRow
          n={1}
          state={first === undefined ? 'current' : 'done'}
          title={t.callName(name)}
          sub={first === undefined ? t.tapToCall : t.noAnswer(formatClock(first))}
          onPress={onCall}
        />
        <StepRow
          n={2}
          state={second !== undefined ? 'done' : first !== undefined ? 'current' : 'locked'}
          title={t.callAgain}
          sub={second !== undefined ? t.noAnswer(formatClock(second)) : first !== undefined ? t.tapToCall : t.afterFirstCall}
          onPress={first === undefined ? undefined : onCall}
        />
        {/* When the rider can ask Craves, as a time: no countdown or bar runs at the door (decision E5). */}
        <StepRow
          n={3}
          state={waitOver ? 'done' : waitEnds !== null ? 'current' : 'locked'}
          title={t.waitAtDoor}
          sub={waitEnds === null ? t.afterSecondCall : t.stayNear}
          below={
            waitEnds !== null && !waitOver ? (
              <Text style={styles.askAt} testID="rider-ask-at">
                {t.askAt(formatClock(waitEnds))}
              </Text>
            ) : null
          }
          testID="rider-door-wait"
        />
        <StepRow n={4} state={waitOver ? 'current' : 'locked'} title={t.askCraves(name)} sub={waitOver ? t.askCravesNow : t.unlocksAfterTimer} />
      </View>
      {second !== undefined ? (
        <BottomAction label={t.callName(name)} variant="ghost" leftIcon="phone-outline" onPress={onCall} style={styles.link} testID="rider-call-more" />
      ) : null}
      <BottomAction label={t.cameOut(name)} variant="ghost" onPress={onBack} style={styles.link} testID="rider-came-out" />
    </RiderScreen>
  );
}

/**
 * One step, as drawn: a 32 dp circle (green tick when done, flame red ring when it's now), the step and where it stands.
 * A call step with `onPress` is a button.
 */
function StepRow({
  n,
  state,
  title,
  sub,
  below,
  onPress,
  testID,
}: {
  n: number;
  state: StepState;
  title: string;
  sub: string;
  below?: ReactNode;
  onPress?: () => void;
  testID?: string;
}) {
  const content = (
    <>
      <View style={[styles.circle, circleStyle[state]]}>
        {state === 'done' ? (
          <Icon name="check" size={18} color={colors.onSuccess} surface={false} />
        ) : (
          <Text style={[styles.numeral, state === 'current' && styles.numeralNow]}>{n}</Text>
        )}
      </View>
      <View style={styles.words}>
        <Text style={styles.stepTitle}>{title}</Text>
        <Text style={styles.stepSub}>{sub}</Text>
        {below}
      </View>
    </>
  );
  return onPress ? (
    // The 14 dp between steps counts as the row, so the target reaches 48 dp without moving the steps.
    <Pressable
      accessibilityRole="button"
      hitSlop={{top: 7, bottom: 7}}
      onPress={onPress}
      style={({pressed}) => [styles.row, pressed && styles.rowPressed]}
      testID={testID}>
      {content}
    </Pressable>
  ) : (
    <View accessible accessibilityState={{disabled: state === 'locked'}} style={styles.row} testID={testID}>
      {content}
    </View>
  );
}

/** True once `at` has passed; re-renders its screen once, when that happens. */
function useHasPassed(at: number | null): boolean {
  const [passed, setPassed] = useState(false);
  useEffect(() => {
    if (at === null) {
      setPassed(false);
      return undefined;
    }
    const wait = at - Date.now();
    setPassed(wait <= 0);
    if (wait <= 0) {
      return undefined;
    }
    const timer = setTimeout(() => setPassed(true), wait);
    return () => clearTimeout(timer);
  }, [at]);
  return passed;
}

const styles = themedStyles(c => ({
  tight: {gap: spacing.xs},
  steps: {gap: 14},
  row: {flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm},
  // As the ghost buttons under the steps press.
  rowPressed: {opacity: 0.8},
  circle: {width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center'},
  numeral: {fontSize: typography.body, fontFamily: font.bold, color: c.textPrimary},
  numeralNow: {color: c.redText},
  words: {flex: 1, gap: 2},
  stepTitle: {fontSize: typography.body, fontFamily: font.bold, color: c.textPrimary},
  stepSub: {fontSize: typography.small, fontFamily: font.semibold, color: c.textSecondary},
  askAt: {marginTop: 2, fontSize: typography.body, fontFamily: font.bold, color: c.textPrimary},
  link: {alignSelf: 'flex-start'},
}));

const circleStyle = themedStyles(c => ({
  done: {backgroundColor: c.success},
  current: {borderWidth: 3, borderColor: c.flameRed},
  locked: {borderWidth: 2, borderColor: c.borderInteractive},
}));
