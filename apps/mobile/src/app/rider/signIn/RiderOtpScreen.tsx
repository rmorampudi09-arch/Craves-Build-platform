import React, {Fragment, memo, useCallback, useEffect, useRef, useState} from 'react';
import {AccessibilityInfo, Animated, Easing, Pressable, Text, TextInput, Vibration, View} from 'react-native';
import Svg, {Circle} from 'react-native-svg';
import {Icon, LoadingIndicator} from '../../../shared/components';
import {borderWidth, colors, font, iconSize, spacing, themedStyles, touchTarget, typography} from '../../../features/rider/theme';
import {useReducedMotionPreference} from '../../../design/reducedMotion';
import {AppApiError} from '../../../core/http/apiError';
import {BottomAction} from '../../../features/rider/components/BottomAction';
import {ErrorLine, useShake} from '../../../features/rider/components/ErrorLine';
import {SignInFrame, SignInTitle} from '../../../features/rider/components/SignInFrame';
import {Label} from '../../../features/rider/components/ui';
import {signInMessage} from '../../../features/rider/domain/problem';
import type {RiderScreenProps} from '../../../features/rider/navigation';
import {listenForSmsCode} from '../../../features/rider/native/smsCode';
import {isDemo} from '../../../features/rider/riderConfig';
import {useStrings} from '../../../features/rider/strings/StringsProvider';
import {useRiderSession} from '../useRiderSession';
import {added, codeDigits} from './signInInput';

const LENGTH = 6;
const RESEND_AFTER_S = 30;
// Prototype v15's beats: "Code filled from SMS" before the check, "Code is right" before the next screen.
const SMS_BEAT_MS = 500;
const RIGHT_BEAT_MS = 700;
// How long "New code sent" stands in for "Waiting for SMS".
const NEW_CODE_NOTE_MS = 4000;
const SMS_BUZZ_MS = 6;
const RIGHT_BUZZ_MS = 14;
const POP = Easing.bezier(0.3, 1.25, 0.5, 1);

/** "+919848012345" → "+91 98480 12345". */
const spaced = (phone: string) => phone.replace(/^\+91(\d{5})(\d{5})$/, '+91 $1 $2');

/**
 * What went wrong with the last check. `wrong`: the boxes go red and the next key starts a new code. `again`: the rate
 * limit, which keeps the code; Try again checks it once the wait is over. `renew`: the code can no longer be checked (no
 * answer, expired: authService drops its challenge), so Resend shows at once.
 */
type Failure = {message: string; wrong: boolean; again: boolean; renew: boolean};

/**
 * "Code from SMS" (prototype v15): the number with Change, a picture of the SMS to look for, six boxes in two threes over
 * ONE hidden input (so autofill, paste and TalkBack see one field), and a strip above the keyboard: a countdown ring
 * while the SMS is due, "Code filled from SMS", "Checking the code…", "Code is right", then "Resend code" once the wait
 * is over. Six digits are checked at once, however they came.
 */
export function RiderOtpScreen({route, navigation}: RiderScreenProps<'Otp'>) {
  const {strings, language} = useStrings();
  const s = strings.signIn;
  const session = useRiderSession();
  const {phone} = route.params;
  const [code, setCode] = useState('');
  // The code the SMS brought, shown in its picture; typed codes leave the picture waiting.
  const [smsCode, setSmsCode] = useState<string>();
  const [failure, setFailure] = useState<Failure>();
  const [attempt, setAttempt] = useState(0);
  const [sentAt, setSentAt] = useState(Date.now);
  // When a resend got through: "New code sent" for a few seconds.
  const [resentAt, setResentAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [right, setRight] = useState(false);
  // The rider template's SMS ends with this app's hash: the code fills in with no tap and no sheet (SMS Retriever).
  const [autoRead, setAutoRead] = useState(route.params.autoRead === true);
  // True once Android waits for the SMS: the rider taps Allow on its sheet and the code fills in (RiderSmsCodeModule).
  const [listening, setListening] = useState(false);
  const tried = useRef('');
  // The code on screen now, for an answer that arrives after the SMS brought another.
  const shown = useRef('');
  useEffect(() => {
    shown.current = code;
  }, [code]);
  const {confirmOtp} = session;

  const verify = useCallback(
    async (value: string) => {
      tried.current = value;
      setBusy(true);
      setFailure(undefined);
      try {
        await confirmOtp(value, async () => {
          // Right: green boxes, one short buzz, and a beat to see it before the next screen.
          setRight(true);
          Vibration.vibrate(RIGHT_BUZZ_MS);
          AccessibilityInfo.announceForAccessibility(strings.signIn.codeRight);
          await new Promise<void>(resolve => setTimeout(resolve, RIGHT_BEAT_MS));
        });
        // Success swaps the whole navigator to the signed-in stack.
      } catch (error) {
        setRight(false);
        // A newer code is on screen (the SMS came meanwhile, or a digit changed): it gets its own check, and this answer
        // isn't about it. Typed back, this code is checked again.
        if (shown.current !== value) {
          tried.current = '';
          return;
        }
        const wrong = !(error instanceof AppApiError) || error.code === 'OTP_INVALID' || error.code === 'INVALID_OTP';
        // A wrong code and the rate limit keep this code's challenge; anything else ends it (authService).
        const again = error instanceof AppApiError && error.code === 'OTP_RATE_LIMIT';
        setFailure({
          message: wrong ? strings.signIn.wrongCode : signInMessage(error, strings, language),
          wrong,
          again,
          renew: !wrong && !again,
        });
        setAttempt(n => n + 1);
      } finally {
        setBusy(false);
      }
    },
    [confirmOtp, strings, language],
  );

  // Six digits, however they came (typed, pasted, filled from the SMS): check them once per code, one check at a time (a
  // code changed meanwhile is checked when the first answer is in). A code from the SMS shows as filled for a beat first.
  useEffect(() => {
    if (code.length !== LENGTH || code === tried.current || busy) {
      return undefined;
    }
    if (code !== smsCode) {
      verify(code);
      return undefined;
    }
    const timer = setTimeout(() => verify(code), SMS_BEAT_MS);
    return () => clearTimeout(timer);
  }, [code, smsCode, busy, verify]);

  // Each code sent (and each resend) is one SMS to wait for; demo builds send none. A resend starts listening before its
  // SMS can arrive. shortcut: the first code's listener starts once the send has answered, as User Consent always has; an
  // SMS faster than that is typed. Start the Retriever before the first send if PHONE-TESTS shows misses.
  useEffect(() => {
    if (isDemo) {
      return;
    }
    const sms = listenForSmsCode(value => {
      setSmsCode(value);
      setCode(value);
      // A new code clears the last problem; the same code already checked keeps its answer.
      if (value !== tried.current) {
        setFailure(undefined);
      }
    }, autoRead);
    let mounted = true;
    sms.started.then(ok => mounted && setListening(ok));
    return () => {
      mounted = false;
      sms.stop();
    };
  }, [sentAt, autoRead]);

  // The SMS arrived: a tick of a buzz, and TalkBack says the code is in.
  useEffect(() => {
    if (smsCode) {
      Vibration.vibrate(SMS_BUZZ_MS);
      AccessibilityInfo.announceForAccessibility(s.codeFilled);
    }
  }, [smsCode, s.codeFilled]);

  async function resend() {
    setSentAt(Date.now());
    setFailure(undefined);
    setSmsCode(undefined);
    setCode('');
    tried.current = '';
    try {
      setAutoRead((await session.beginPhone(phone)).autoRead);
      setResentAt(Date.now());
      AccessibilityInfo.announceForAccessibility(s.newCodeSent);
    } catch (error) {
      // The wait restarted with the tap. A send that failed can be tried again at once, unless the limit on codes said to
      // wait: then the countdown decides, so each tap doesn't hit the limit again.
      const limited = error instanceof AppApiError && (error.code === 'OTP_RESEND_LIMIT' || error.status === 429);
      setFailure({message: signInMessage(error, strings, language), wrong: false, again: false, renew: !limited});
      setAttempt(n => n + 1);
    }
  }

  const wrong = failure?.wrong === true && code.length === LENGTH;
  // The keyboard's Done key and Try again check the code on screen once more; never a code already found wrong.
  const checkAgain = code.length === LENGTH && !busy && !wrong ? () => verify(code) : undefined;

  return (
    <SignInFrame
      testID="rider-sign-in-otp"
      onBack={() => navigation.goBack()}
      footer={
        <OtpBar
          sentAt={sentAt}
          resentAt={resentAt}
          busy={busy}
          right={right}
          filled={smsCode !== undefined && code === smsCode}
          failure={failure}
          attempt={attempt}
          onResend={resend}
          onTryAgain={failure?.again ? checkAgain : undefined}
        />
      }>
      <SignInTitle>{s.otpLabel}</SignInTitle>
      <View style={styles.sentTo}>
        <Text style={styles.number}>{spaced(phone)}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={s.changeNumber}
          onPress={() => navigation.goBack()}
          style={({pressed}) => [styles.change, pressed && styles.changePressed]}
          testID="rider-change-number">
          <Icon name="pencil-outline" size={iconSize.xs} color={colors.textPrimary} surface={false} />
          <Text style={styles.changeText}>{s.changeNumber}</Text>
        </Pressable>
      </View>
      <SmsPicture code={smsCode} />
      <CodeBoxes
        label={s.otpLabel}
        value={code}
        bad={wrong}
        right={right}
        attempt={wrong ? attempt : 0}
        // No maxLength: Android would cut a pasted "482 615" before the app sees it.
        onChangeText={value => {
          // After a wrong code the next key starts a new one, wherever the cursor was (a paste replaces it whole);
          // backspace takes one digit.
          const next = codeDigits(wrong && value.length > code.length ? added(code, value) : value);
          if (next === code) {
            return;
          }
          setCode(next);
          setFailure(undefined);
        }}
        onSubmitEditing={checkAgain}
        testID="rider-code-input"
      />
      {listening && !autoRead && !smsCode ? (
        <View style={styles.hint}>
          <Icon name="message-processing-outline" size={iconSize.sm} color={colors.textPrimary} surface={false} />
          <Text style={styles.hintText}>{s.smsHint}</Text>
        </View>
      ) : null}
      {isDemo ? <Label>{s.demoHint}</Label> : null}
    </SignInFrame>
  );
}

/**
 * The strip above the keyboard; it owns the once-a-second tick, so only it re-renders while the SMS is due. One line at a
 * time: the problem, "Code is right", "Checking the code…", "Code filled from SMS", or the ring and time left; then
 * "Resend code" once the wait is over, or at once when only a new code can help.
 */
const OtpBar = memo(function OtpBarView({
  sentAt,
  resentAt,
  busy,
  right,
  filled,
  failure,
  attempt,
  onResend,
  onTryAgain,
}: {
  sentAt: number;
  resentAt: number;
  busy: boolean;
  right: boolean;
  filled: boolean;
  failure?: Failure;
  attempt: number;
  onResend: () => Promise<void>;
  onTryAgain?: () => Promise<void>;
}) {
  const {strings} = useStrings();
  const s = strings.signIn;
  const [now, setNow] = useState(Date.now());
  // A resend moves sentAt past the last tick; never show more than the full wait.
  const left = Math.max(0, Math.ceil((sentAt + RESEND_AFTER_S * 1000 - Math.max(now, sentAt)) / 1000));
  useEffect(() => {
    if (left <= 0) {
      return;
    }
    const timer = setTimeout(() => setNow(Date.now()), 1000);
    return () => clearTimeout(timer);
  }, [left, now]);
  const waiting = now - resentAt < NEW_CODE_NOTE_MS ? s.newCodeSent : s.waitingSms;

  return (
    <View style={styles.bar}>
      {failure ? (
        <ErrorLine key={attempt} text={failure.message} testID="rider-code-error" />
      ) : right ? (
        <Done text={s.codeRight} testID="rider-code-right" />
      ) : busy ? (
        <View style={styles.row}>
          <LoadingIndicator accessible={false} color={colors.textPrimary} size="small" testID="rider-code-checking" />
          <Text style={styles.waiting}>{s.checking}</Text>
        </View>
      ) : filled ? (
        <Done text={s.codeFilled} testID="rider-code-filled" />
      ) : left > 0 ? (
        <View accessible accessibilityLabel={`${waiting}, ${s.resendIn(left)}`} style={styles.row} testID="rider-resend-wait">
          <Ring left={left} />
          <Text style={styles.waiting}>{waiting}</Text>
          <Text style={styles.clock}>{`0:${String(left).padStart(2, '0')}`}</Text>
        </View>
      ) : null}
      {onTryAgain ? (
        <BottomAction label={strings.common.retry} variant="outline" size="compact" leftIcon="refresh" onPress={onTryAgain} testID="rider-verify" />
      ) : null}
      {!busy && !right && (left <= 0 || failure?.renew) ? (
        <BottomAction label={s.resend} variant="outline" size="compact" leftIcon="refresh" onPress={onResend} testID="rider-resend" />
      ) : null}
    </View>
  );
});

/** A step done, in green words with a tick: the code came in, or the code is right. */
function Done({text, testID}: {text: string; testID: string}) {
  return (
    <View style={styles.row} testID={testID}>
      <Icon name="check-circle" size={iconSize.sm} color={colors.successText} surface={false} />
      <Text style={styles.done}>{text}</Text>
    </View>
  );
}

const R = 10;
const CIRCUMFERENCE = 2 * Math.PI * R;

/** The countdown ring: red empties as the 30 s run out. */
function Ring({left}: {left: number}) {
  return (
    <Svg width={26} height={26} viewBox="0 0 24 24" style={styles.ring}>
      <Circle cx={12} cy={12} r={R} fill="none" stroke={colors.border} strokeWidth={3.5} />
      <Circle
        cx={12}
        cy={12}
        r={R}
        fill="none"
        stroke={colors.flameRed}
        strokeWidth={3.5}
        strokeLinecap="round"
        strokeDasharray={CIRCUMFERENCE}
        strokeDashoffset={CIRCUMFERENCE * (1 - left / RESEND_AFTER_S)}
      />
    </Svg>
  );
}

/**
 * A picture of the SMS to look for, from "Craves" with a red C: dots type in it while waiting, then the code drops in
 * like a notification (still with reduce motion).
 */
function SmsPicture({code}: {code?: string}) {
  const s = useStrings().strings.signIn;
  const reduceMotion = useReducedMotionPreference();
  const arrive = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!code || reduceMotion) {
      return;
    }
    arrive.setValue(0);
    Animated.timing(arrive, {toValue: 1, duration: 300, easing: Easing.out(Easing.cubic), useNativeDriver: true}).start();
  }, [code, reduceMotion, arrive]);
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.sms} testID="rider-sms-picture">
      <View style={styles.smsHead}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>C</Text>
        </View>
        <Text style={styles.from}>Craves</Text>
        {code ? <Text style={styles.when}>{s.smsNow}</Text> : null}
      </View>
      <Animated.View
        style={[
          styles.smsBody,
          {
            opacity: arrive,
            transform: [
              {translateY: arrive.interpolate({inputRange: [0, 1], outputRange: [-16, 0]})},
              {scale: arrive.interpolate({inputRange: [0, 1], outputRange: [0.98, 1]})},
            ],
          },
        ]}>
        <View style={[styles.line, styles.lineLong]} />
        {code ? <Text style={styles.smsCode}>{code}</Text> : <TypingDots />}
        <View style={[styles.line, styles.lineShort]} />
      </Animated.View>
    </View>
  );
}

/** Three dots that rise in turn, like someone typing; still with reduce motion. */
function TypingDots() {
  const reduceMotion = useReducedMotionPreference();
  const dots = useRef([0, 1, 2].map(() => new Animated.Value(0))).current;
  useEffect(() => {
    if (reduceMotion) {
      return undefined;
    }
    const loops = dots.map((dot, i) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(i * 150),
          Animated.timing(dot, {toValue: 1, duration: 360, useNativeDriver: true}),
          Animated.timing(dot, {toValue: 0, duration: 360, useNativeDriver: true}),
          Animated.delay(480 - i * 150),
        ]),
      ),
    );
    loops.forEach(loop => loop.start());
    return () => loops.forEach(loop => loop.stop());
  }, [reduceMotion, dots]);
  return (
    <View style={styles.dots}>
      {dots.map((dot, i) => (
        <Animated.View
          key={i}
          style={[
            styles.dot,
            {
              opacity: dot.interpolate({inputRange: [0, 1], outputRange: [0.35, 1]}),
              transform: [{translateY: dot.interpolate({inputRange: [0, 1], outputRange: [0, -4]})}],
            },
          ]}
        />
      ))}
    </View>
  );
}

/** Pops digits in from small: each new one as it is typed, all six in turn when they arrive at once or are right. */
function useDigitPops(length: number, right: boolean) {
  const reduceMotion = useReducedMotionPreference();
  const pops = useRef(Array.from({length: LENGTH}, () => new Animated.Value(1))).current;
  const shown = useRef(length);
  useEffect(() => {
    const before = shown.current;
    shown.current = length;
    if (!reduceMotion && length > before) {
      pop(pops.slice(before, length), 0.4);
    }
  }, [length, reduceMotion, pops]);
  useEffect(() => {
    if (right && !reduceMotion) {
      pop(pops, 0.7);
    }
  }, [right, reduceMotion, pops]);
  return pops;
}

function pop(values: Animated.Value[], from: number) {
  values.forEach(value => value.setValue(from));
  Animated.stagger(
    45,
    values.map(value => Animated.timing(value, {toValue: 1, duration: 220, easing: POP, useNativeDriver: true})),
  ).start();
}

/**
 * Six boxes, 3 + 3, drawn over one invisible input that takes the typing, the SMS autofill and a paste. The next box
 * has a dark line and a blinking caret; a wrong code turns them red, shakes them and buzzes twice; a right one turns
 * them green.
 */
function CodeBoxes({
  label,
  value,
  bad,
  right,
  attempt,
  onChangeText,
  onSubmitEditing,
  testID,
}: {
  label: string;
  value: string;
  bad: boolean;
  right: boolean;
  attempt: number;
  onChangeText: (text: string) => void;
  onSubmitEditing?: () => void;
  testID: string;
}) {
  const [focused, setFocused] = useState(false);
  const shake = useShake(attempt);
  const pops = useDigitPops(value.length, right);
  return (
    <Animated.View style={shake}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.boxes}>
        {Array.from({length: LENGTH}, (_, i) => {
          const next = focused && !right && i === value.length;
          return (
            <Fragment key={i}>
              {i === LENGTH / 2 ? <View style={styles.groupGap} /> : null}
              <View
                style={[styles.box, value[i] ? styles.boxFilled : null, next && styles.boxNext, bad && styles.boxBad, right && styles.boxRight]}
                testID={`${testID}-box-${i}`}>
                {value[i] ? (
                  <Animated.Text style={[styles.digit, bad && styles.digitBad, right && styles.digitRight, {transform: [{scale: pops[i]}]}]}>
                    {value[i]}
                  </Animated.Text>
                ) : next ? (
                  <Caret />
                ) : null}
              </View>
            </Fragment>
          );
        })}
      </View>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        onSubmitEditing={onSubmitEditing}
        returnKeyType="done"
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        editable={!right}
        keyboardType="number-pad"
        autoComplete="sms-otp"
        textContentType="oneTimeCode"
        autoFocus
        caretHidden
        style={styles.hiddenInput}
        testID={testID}
      />
    </Animated.View>
  );
}

/** The typing caret in the next box: blinks once a second, steady with reduce motion. */
function Caret() {
  const reduceMotion = useReducedMotionPreference();
  const shown = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduceMotion) {
      shown.setValue(1);
      return undefined;
    }
    const blink = Animated.loop(
      Animated.sequence([
        Animated.delay(500),
        Animated.timing(shown, {toValue: 0, duration: 0, useNativeDriver: true}),
        Animated.delay(500),
        Animated.timing(shown, {toValue: 1, duration: 0, useNativeDriver: true}),
      ]),
    );
    blink.start();
    return () => blink.stop();
  }, [reduceMotion, shown]);
  return <Animated.View style={[styles.caret, {opacity: shown}]} />;
}

const styles = themedStyles(c => ({
  sentTo: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginTop: -spacing.xxs},
  number: {fontFamily: font.bold, fontSize: 17, color: c.textPrimary, fontVariant: ['tabular-nums']},
  change: {
    minHeight: touchTarget.minimum,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.sm,
    borderRadius: touchTarget.minimum / 2,
    borderWidth: borderWidth.strong,
    borderColor: c.borderInteractive,
    backgroundColor: c.surface,
  },
  changePressed: {backgroundColor: c.muted},
  changeText: {fontFamily: font.bold, fontSize: typography.small, color: c.textPrimary},
  sms: {gap: spacing.xs, padding: spacing.sm, paddingTop: 10, borderRadius: 20, borderWidth: borderWidth.strong, borderColor: c.border, backgroundColor: c.surface},
  smsHead: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  avatar: {width: 30, height: 30, borderRadius: 15, backgroundColor: c.flameRed, alignItems: 'center', justifyContent: 'center'},
  // White on flame red only as large bold text: 19 sp bold.
  avatarText: {fontFamily: font.bold, fontSize: 19, lineHeight: 22, color: c.white},
  from: {fontFamily: font.bold, fontSize: typography.small, color: c.textPrimary},
  when: {marginLeft: 'auto', fontFamily: font.semibold, fontSize: typography.tiny, color: c.textSecondary},
  smsBody: {
    minHeight: 42,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: 14,
    backgroundColor: c.muted,
  },
  line: {height: 9, borderRadius: 5, backgroundColor: c.border},
  lineLong: {width: '30%'},
  lineShort: {width: '22%'},
  smsCode: {
    fontFamily: font.bold,
    fontSize: typography.button,
    letterSpacing: 1,
    color: c.textPrimary,
    borderBottomWidth: 3,
    borderBottomColor: c.flameRed,
    fontVariant: ['tabular-nums'],
  },
  dots: {flexDirection: 'row', gap: 6, paddingHorizontal: spacing.xxs, paddingVertical: 6},
  dot: {width: 8, height: 8, borderRadius: 4, backgroundColor: c.textSecondary},
  boxes: {flexDirection: 'row', justifyContent: 'center', gap: spacing.xs},
  groupGap: {width: 10},
  box: {
    width: 44,
    height: 58,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    borderWidth: borderWidth.strong,
    borderColor: c.borderInteractive,
    backgroundColor: c.surface,
  },
  boxFilled: {borderColor: c.textPrimary},
  boxNext: {borderWidth: 3, borderColor: c.textPrimary},
  // One red for a problem: the boxes, the digits and the warning line under them.
  boxBad: {borderWidth: 3, borderColor: c.redText},
  boxRight: {borderWidth: 3, borderColor: c.successText, backgroundColor: c.successSoft},
  digit: {fontFamily: font.bold, fontSize: typography.hero, color: c.textPrimary, fontVariant: ['tabular-nums']},
  digitBad: {color: c.redText},
  digitRight: {color: c.successText},
  caret: {width: 3, height: 24, borderRadius: 2, backgroundColor: c.textPrimary},
  // The real input lies over the boxes, invisible, so a tap opens the keyboard and a long press can paste.
  hiddenInput: {position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, opacity: 0.01, color: 'transparent'},
  // The one thing to do while waiting: Allow on Android's sheet. Primary text, so it reads in the sun.
  hint: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  hintText: {flexShrink: 1, fontFamily: font.semibold, fontSize: typography.body, color: c.textPrimary},
  bar: {gap: 10},
  row: {minHeight: 28, flexDirection: 'row', alignItems: 'center', gap: 10},
  ring: {transform: [{rotate: '-90deg'}]},
  waiting: {flexShrink: 1, fontFamily: font.bold, fontSize: 15, color: c.textPrimary},
  done: {flexShrink: 1, fontFamily: font.bold, fontSize: 15, color: c.successText},
  clock: {marginLeft: 'auto', fontFamily: font.semibold, fontSize: 15, color: c.textSecondary, fontVariant: ['tabular-nums']},
}));
