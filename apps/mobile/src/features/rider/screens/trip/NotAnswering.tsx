// The customer-not-answering steps (docs/riders/SCREENS.md 13), as prototype v15: two calls, a wait at the door, then a
// photo. The steps say where the rider is; the footer holds the one thing to do now.
import React, {useEffect, useState, type ReactNode} from 'react';
import {AccessibilityInfo, Alert, BackHandler, Linking, Pressable, Text, View} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import {Icon} from '../../../../shared/components';
import {useReducedMotionPreference} from '../../../../design/reducedMotion';
import {colors, font, iconSize, spacing, themedStyles, typography} from '../../theme';
import {Banner} from '../../components/Banner';
import {BottomAction} from '../../components/BottomAction';
import {RefusalNotices} from '../../components/RefusalNotices';
import {Sheet} from '../../components/Sheet';
import {RiderScreen} from '../../components/ui';
import {formatClock, formatRupees} from '../../domain/format';
import {riderDevice} from '../../native/riderDevice';
import {riderOnlineService} from '../../native/riderOnlineService';
import {useStrings} from '../../strings/StringsProvider';
import {SyncNote, text, TripHeader, type StepProps} from './parts';

const FAIL_REASONS = ['CUSTOMER_UNREACHABLE', 'WRONG_ADDRESS', 'CUSTOMER_REFUSED', 'UNSAFE'] as const;
type FailReason = (typeof FAIL_REASONS)[number];
type StepState = 'done' | 'current' | 'locked';

export function NotAnswering({
  trip,
  run,
  syncing,
  callTimes,
  onCall,
  otpLocked,
  onBack,
  onPhotoSent,
}: StepProps & {
  /** When the rider tapped Call at the door, oldest first. */
  callTimes: number[];
  onCall: () => void;
  /** Support is a tap away in the header's Help on every trip screen. */
  supportPhone?: string;
  otpLocked: boolean;
  /** Back to the OTP boxes. */
  onBack: () => void;
  onPhotoSent: () => void;
}) {
  const {strings} = useStrings();
  const t = strings.trip;
  const still = useReducedMotionPreference();
  const name = trip.customer.firstName;
  const [first, second] = callTimes;
  // The door wait starts at the second call (Trip.unreachableWaitSeconds).
  const waitMs = trip.unreachableWaitSeconds * 1000;
  const waitEnds = second === undefined ? null : second + waitMs;
  const waitOver = useHasPassed(waitEnds);
  // After the OTP lock the server takes the photo at once, without the calls or the wait.
  const photoOpen = waitOver || otpLocked;
  const [problem, setProblem] = useState<'denied' | 'error' | null>(null);
  const [failing, setFailing] = useState(false);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  // Shown above the photo button and read out at once: TalkBack misses a live region that appears with its text.
  function showProblem(kind: 'denied' | 'error') {
    setProblem(kind);
    AccessibilityInfo.announceForAccessibility(kind === 'denied' ? t.cameraDenied : strings.common.error);
  }

  async function leaveWithPhoto() {
    setProblem(null);
    try {
      if (!(await ImagePicker.requestCameraPermissionsAsync()).granted) {
        showProblem('denied');
        return;
      }
      const shot = await ImagePicker.launchCameraAsync({mediaTypes: ['images'], quality: 0.5});
      if (shot.canceled) {
        return;
      }
      onPhotoSent();
      const taken = shot.assets[0]?.uri;
      await run('delivered', {
        method: 'PHOTO',
        // Kept in the app's files until the server has it: the camera's cache may be cleared before an offline replay.
        photoUri: taken && (await riderDevice.keepPhoto(taken)),
        callsMade: callTimes.length,
        fix: riderOnlineService.lastFix(),
      });
    } catch {
      showProblem('error');
    }
  }

  function markFailed(reason: FailReason) {
    Alert.alert(t.markFailed, t.failReasons[reason], [
      {text: strings.common.cancel, style: 'cancel'},
      {
        text: t.confirmFail,
        style: 'destructive',
        onPress: () => {
          setFailing(false);
          run('failed', {reason});
        },
      },
    ]);
  }

  // One thing to do now: call, call again, wait (the photo stays locked), then the photo, with Mark failed once the wait
  // is over. Calling again stays a tap away in the body.
  let action: ReactNode;
  if (photoOpen) {
    action = (
      <>
        <BottomAction label={t.leavePhoto} leftIcon="camera-outline" onPress={leaveWithPhoto} testID="rider-leave-photo" />
        {waitOver ? (
          <BottomAction label={t.markFailed} variant="outline" size="compact" onPress={() => setFailing(true)} testID="rider-mark-failed" />
        ) : null}
      </>
    );
  } else if (first === undefined) {
    action = <BottomAction label={t.callName(name)} leftIcon="phone-outline" onPress={onCall} testID="rider-call-1" />;
  } else if (second === undefined) {
    action = <BottomAction label={t.callAgain} leftIcon="phone-outline" onPress={onCall} testID="rider-call-2" />;
  } else {
    action = <BottomAction label={t.leavePhoto} leftIcon="lock-outline" disabled accessibilityHint={t.unlocksAfterTimer} onPress={leaveWithPhoto} testID="rider-leave-photo" />;
  }

  return (
    <RiderScreen
      plain
      header={<TripHeader trip={trip} sub={t.lockedPay(formatRupees(trip.payPaise))} />}
      testID="rider-not-answering"
      footer={
        <View style={styles.tight}>
          {problem ? (
            <View style={styles.tight}>
              <Banner tone="warning" text={problem === 'denied' ? t.cameraDenied : strings.common.error} testID="rider-camera-problem" />
              {problem === 'denied' ? (
                <BottomAction
                  label={t.openSettings}
                  variant="outline"
                  size="compact"
                  onPress={() => Linking.openSettings().catch(() => undefined)}
                  testID="rider-open-settings"
                />
              ) : null}
            </View>
          ) : null}
          {action}
        </View>
      }>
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
        {/* When the rider can leave, as a time: no countdown or bar runs at the door (decision E5). */}
        <StepRow
          n={3}
          state={waitOver ? 'done' : waitEnds !== null ? 'current' : 'locked'}
          title={t.waitAtDoor}
          sub={waitEnds === null ? t.afterSecondCall : t.stayNear}
          below={
            waitEnds !== null && !waitOver ? (
              <Text style={styles.leaveAt} testID="rider-leave-at">
                {t.leaveAt(formatClock(waitEnds))}
              </Text>
            ) : null
          }
          testID="rider-door-wait"
        />
        <StepRow n={4} state={photoOpen ? 'current' : 'locked'} title={t.photoRoute} sub={photoOpen ? t.photoNow : t.unlocksAfterTimer} />
      </View>
      {photoOpen ? <Text style={text.small}>{t.photoRules(name)}</Text> : null}
      {waitOver ? null : <Text style={text.small}>{t.failNote}</Text>}
      {second !== undefined || photoOpen ? (
        <BottomAction label={t.callName(name)} variant="ghost" leftIcon="phone-outline" onPress={onCall} style={styles.link} testID="rider-call-more" />
      ) : null}
      {otpLocked ? null : <BottomAction label={t.cameOut(name)} variant="ghost" onPress={onBack} style={styles.link} testID="rider-came-out" />}
      <Sheet visible={failing} still={still} title={t.failTitle} onClose={() => setFailing(false)} testID="rider-fail-sheet">
        {FAIL_REASONS.map(reason => (
          <Pressable
            key={reason}
            accessibilityRole="button"
            onPress={() => markFailed(reason)}
            style={({pressed}) => [styles.reason, pressed && styles.pressed]}
            testID={`rider-fail-${reason}`}>
            <Text style={styles.reasonText}>{t.failReasons[reason]}</Text>
            <Icon name="chevron-right" size={iconSize.sm} color={colors.textSecondary} surface={false} />
          </Pressable>
        ))}
        <BottomAction label={strings.common.cancel} variant="ghost" onPress={() => setFailing(false)} testID="rider-fail-cancel" />
      </Sheet>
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
  leaveAt: {marginTop: 2, fontSize: typography.body, fontFamily: font.bold, color: c.textPrimary},
  link: {alignSelf: 'flex-start'},
  // A reason, as drawn: a 56 dp row with a 2 dp line, the whole row one target.
  reason: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: 14,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: c.borderInteractive,
    backgroundColor: c.surface,
  },
  pressed: {backgroundColor: c.muted},
  reasonText: {flex: 1, fontSize: typography.body, fontFamily: font.semibold, color: c.textPrimary},
}));

const circleStyle = themedStyles(c => ({
  done: {backgroundColor: c.success},
  current: {borderWidth: 3, borderColor: c.flameRed},
  locked: {borderWidth: 2, borderColor: c.borderInteractive},
}));
