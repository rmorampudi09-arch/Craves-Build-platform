import React, {useEffect, useRef, useState, type PropsWithChildren} from 'react';
import {AccessibilityInfo, Animated, Easing, Pressable, Text, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import {useQueryClient} from '@tanstack/react-query';
import {Icon, type IconName} from '../../../../shared/components';
import {borderWidth, colors, font, indicLine, spacing, themedStyles, typography} from '../../theme';
import type {RiderMe, RiderProfile} from '../../api/contract';
import {BottomAction} from '../../components/BottomAction';
import {ErrorLine} from '../../components/ErrorLine';
import {SignInFrame, SignInTitle, signInStyles} from '../../components/SignInFrame';
import type {Application} from '../../domain/application';
import {riderMessage} from '../../domain/problem';
import {riderDevice} from '../../native/riderDevice';
import {useRiderShell, type RiderNav} from '../../navigation';
import {riderKeys} from '../../state/riderQueries';
import {useStrings} from '../../strings/StringsProvider';
import {useEntrance} from '../../components/Picks';
import {DetailsCard, PayoutAccountCard} from '../SignUpForms';
import {ITEM_ICON, paperName} from './parts';
import {usePaperPhoto} from './PaperStep';

/**
 * Everything is in, ops's turn (prototype v15 "Sent"): the plane flies into the red circle, who checks and how long, and
 * Check now. The answer arrives here by itself. Until ops decides, the rider can turn notifications on so the answer
 * reaches a closed app, read the rate card, and still correct their details and payout account (Change details).
 */
export function Sent({
  me,
  profile,
  again,
  onCheck,
}: {
  me: RiderMe;
  profile: RiderProfile;
  again: boolean;
  /** Asks again; resolves with the error when a request failed. */
  onCheck: () => Promise<unknown>;
}) {
  const {strings, language} = useStrings();
  const ap = strings.account.apply;
  const shell = useRiderShell();
  const navigation = useNavigation<RiderNav>();
  // A press that finds no decision yet still says it looked, or why it couldn't (a decision moves the screen on by itself).
  const [checked, setChecked] = useState<string>();
  const [changing, setChanging] = useState(false);
  const check = async () => {
    const error = await onCheck();
    const words = error ? riderMessage(error, strings, language) : ap.three.stillChecking;
    setChecked(words);
    AccessibilityInfo.announceForAccessibility(words);
  };
  return (
    <SignInFrame
      supportPhone={me.supportPhone}
      // The details and payout forms below keep the room while typing; the footer is only Check now.
      keyboardHidesFooter
      footer={
        <>
          {checked ? (
            <Text style={styles.checked} testID="rider-application-checked">
              {checked}
            </Text>
          ) : null}
          <BottomAction label={ap.checkNow} variant="outline" leftIcon="refresh" onPress={check} testID="rider-application-check" />
        </>
      }
      testID="rider-application-sent">
      <View style={styles.hero}>
        <SentMark />
        <SignInTitle style={styles.center}>{ap.stepSent}</SignInTitle>
        <Text style={[signInStyles.sub, styles.center]}>{again ? ap.sentAgain : ap.sentBody}</Text>
      </View>
      <NotifyWhenDecided />
      <View style={styles.panel}>
        <Text style={styles.panelText}>{ap.whileYouWait}</Text>
        <BottomAction
          label={ap.readRateCard}
          variant="outline"
          size="compact"
          onPress={() => navigation.navigate('Terms', {mode: 'view'})}
          testID="rider-application-rate-card"
        />
      </View>
      {changing ? (
        <>
          <Framed>
            <DetailsCard me={me} profile={profile} />
          </Framed>
          <Framed>
            <PayoutAccountCard key={me.name} profile={profile} kycName={me.name} />
          </Framed>
        </>
      ) : (
        <BottomAction
          label={strings.account.details.change}
          variant="neutral"
          size="compact"
          onPress={() => setChanging(true)}
          style={styles.quiet}
          testID="rider-application-change"
        />
      )}
      <BottomAction label={strings.account.signOut} variant="neutral" size="compact" onPress={() => shell.signOut()} style={styles.quiet} testID="rider-sign-out" />
    </SignInFrame>
  );
}

/**
 * Ops sent things back (prototype v15 "Fix"): only those, each with ops's reason. A paper opens the camera at once; the
 * payout account opens its own screen. The main button starts on the first.
 */
export function Fixes({
  me,
  application,
  again,
  onFixPayout,
  onFixed,
}: {
  me: RiderMe;
  application: Application;
  again: boolean;
  onFixPayout: () => void;
  /** A fix went; called before the account reloads, so the screen the reload brings can say so. */
  onFixed: () => void;
}) {
  const {strings, language} = useStrings();
  const a = strings.account;
  const ap = a.apply;
  const shell = useRiderShell();
  const queryClient = useQueryClient();
  const takePhoto = usePaperPhoto();
  const [problems, setProblems] = useState<Record<string, string | undefined>>({});
  // One photo at a time: a second tap during the upload would open another camera.
  const sending = useRef(false);
  const returned = application.payout === 'RETURNED';
  const papers = application.toFix.flatMap(doc => (doc.type ? [{...doc, type: doc.type}] : []));

  async function fix(type: string) {
    if (sending.current) {
      return;
    }
    sending.current = true;
    setProblems(current => ({...current, [type]: undefined}));
    try {
      if (await takePhoto(type)) {
        onFixed();
        await queryClient.invalidateQueries({queryKey: riderKeys.profile});
      }
    } catch (caught) {
      setProblems(current => ({...current, [type]: riderMessage(caught, strings, language)}));
    } finally {
      sending.current = false;
    }
  }

  const first = papers[0]?.type;
  return (
    <SignInFrame
      supportPhone={me.supportPhone}
      footer={
        first ? (
          <BottomAction
            label={ap.newPhoto}
            leftIcon="camera-outline"
            accessibilityHint={paperName(first, strings)}
            onPress={() => fix(first)}
            testID="rider-fix-first"
          />
        ) : returned ? (
          <BottomAction label={ap.three.changePayout} onPress={onFixPayout} testID="rider-fix-first" />
        ) : null
      }
      testID="rider-application-fixes">
      <SignInTitle>{ap.fixTitle(papers.length + (returned ? 1 : 0))}</SignInTitle>
      <Text style={signInStyles.sub}>{ap.fixBody}</Text>
      {again ? (
        <View style={styles.fixedNote} testID="rider-application-fixed">
          <Icon name="check" size={20} color={colors.successText} surface={false} />
          <Text style={styles.fixedText}>{ap.fixedNote}</Text>
        </View>
      ) : null}
      <View style={styles.fixes}>
        {papers.map(doc => (
          <FixCard
            key={doc.type}
            icon={ITEM_ICON[doc.type] ?? 'document'}
            name={paperName(doc.type, strings)}
            why={doc.reason ?? (doc.status === 'EXPIRED' ? a.expiredReason : a.docStatus[doc.status])}
            problem={problems[doc.type]}
            onPress={() => fix(doc.type)}
            testID={`rider-upload-${doc.type}`}
            problemTestID={`rider-upload-error-${doc.type}`}
          />
        ))}
        {returned ? (
          <FixCard icon="bank-outline" name={ap.three.payoutFix} why={ap.three.payoutFixWhy} onPress={onFixPayout} testID="rider-fix-payout" />
        ) : null}
      </View>
      <BottomAction label={a.signOut} variant="neutral" size="compact" onPress={() => shell.signOut()} style={styles.quiet} testID="rider-sign-out" />
    </SignInFrame>
  );
}

/** One thing to fix: its picture with a red mark, its name, ops's reason, and the way in. */
function FixCard({
  icon,
  name,
  why,
  problem,
  onPress,
  testID,
  problemTestID,
}: {
  icon: IconName;
  name: string;
  why: string;
  problem?: string;
  onPress: () => void;
  testID: string;
  problemTestID?: string;
}) {
  const indic = useStrings().language !== 'en';
  return (
    <View style={styles.fixGroup}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name}: ${why}`}
        onPress={onPress}
        style={({pressed}) => [styles.fixCard, pressed && styles.pressed]}
        testID={testID}>
        <View style={styles.thumb}>
          <Icon name={icon} size={30} color={colors.textPrimary} surface={false} />
          <View style={styles.cross}>
            <Icon name="close" size={16} color={colors.white} surface={false} />
          </View>
        </View>
        <View style={styles.fixWords}>
          <Text style={[styles.fixName, indic && styles.fixNameIndic]}>{name}</Text>
          <Text style={styles.why}>{why}</Text>
        </View>
        <Icon name="chevron-right" size={24} color={colors.textPrimary} surface={false} />
      </Pressable>
      {problem ? <ErrorLine text={problem} testID={problemTestID} /> : null}
    </View>
  );
}

/** While ops checks: asks for notifications if they are off, so the decision reaches the phone with the app closed. */
function NotifyWhenDecided() {
  const ap = useStrings().strings.account.apply;
  const [allowed, setAllowed] = useState<boolean>();
  useEffect(() => {
    let live = true;
    riderDevice
      .notificationsGranted()
      .then(granted => live && setAllowed(granted))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  if (allowed !== false) {
    return null;
  }
  return (
    <View style={styles.panel}>
      <Text style={styles.panelText}>{ap.notifyBody}</Text>
      <BottomAction
        label={ap.notifyAction}
        size="compact"
        leftIcon="bell"
        onPress={async () => {
          // Refused for good, notifications can only be turned on in the app's settings (as phone setup does).
          const granted = await riderDevice.requestNotifications();
          if (!granted) {
            await riderDevice.openAppSettings();
          }
          setAllowed(granted);
        }}
        testID="rider-application-notify-on"
      />
    </View>
  );
}

/** A card on the white page needs its own edge. */
function Framed({children}: PropsWithChildren) {
  return <View style={styles.framed}>{children}</View>;
}

/**
 * The application on its way, as drawn: the flame-red circle grows in, the paper plane flies into it, then one soft ring
 * spreads out and stops. Still when the phone asks for less motion; decoration only (the title says it was sent).
 */
function SentMark() {
  const t = useEntrance(value => Animated.timing(value, {toValue: 1, duration: 1100, easing: Easing.linear, useNativeDriver: true}));
  // 0 to 0.3 the circle grows in with a small overshoot; 0.15 to 0.6 the plane flies in; 0.4 to 1 one ring spreads.
  const circle = {
    opacity: t.interpolate({inputRange: [0, 0.12, 1], outputRange: [0, 1, 1]}),
    transform: [{scale: t.interpolate({inputRange: [0, 0.22, 0.3, 1], outputRange: [0.6, 1.06, 1, 1]})}],
  };
  const plane = {
    opacity: t.interpolate({inputRange: [0, 0.15, 0.45, 1], outputRange: [0, 0, 1, 1]}),
    transform: [
      {translateX: t.interpolate({inputRange: [0, 0.15, 0.6, 1], outputRange: [-18, -18, 0, 0]})},
      {translateY: t.interpolate({inputRange: [0, 0.15, 0.6, 1], outputRange: [12, 12, 0, 0]})},
    ],
  };
  const ring = {
    opacity: t.interpolate({inputRange: [0, 0.4, 0.5, 1], outputRange: [0, 0, 0.6, 0]}),
    transform: [{scale: t.interpolate({inputRange: [0, 0.4, 1], outputRange: [1, 1, 1.45]})}],
  };
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.mark} testID="rider-sent-mark">
      <Animated.View style={[styles.ring, ring]} />
      <Animated.View style={[styles.circle, circle]}>
        <Animated.View style={plane}>
          <Icon name="send" size={46} color={colors.white} surface={false} />
        </Animated.View>
      </Animated.View>
    </View>
  );
}

const MARK = 96;

const styles = themedStyles(c => ({
  center: {textAlign: 'center'},
  hero: {alignItems: 'center', gap: spacing.sm, paddingTop: 30},
  mark: {width: MARK, height: MARK, alignItems: 'center', justifyContent: 'center'},
  circle: {width: MARK, height: MARK, borderRadius: MARK / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: c.flameRed},
  ring: {position: 'absolute', width: MARK, height: MARK, borderRadius: MARK / 2, borderWidth: 3, borderColor: c.flameRed},
  checked: {fontFamily: font.semibold, fontSize: typography.small, color: c.textSecondary, textAlign: 'center'},
  quiet: {alignSelf: 'center'},
  // A line that says why, with its one button, on a soft panel.
  panel: {gap: spacing.sm, padding: spacing.md, borderRadius: 20, backgroundColor: c.muted},
  panelText: {fontFamily: font.semibold, fontSize: 15, color: c.textPrimary},
  framed: {borderRadius: 20, borderWidth: borderWidth.strong, borderColor: c.border, overflow: 'hidden'},
  fixedNote: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  fixedText: {flexShrink: 1, fontFamily: font.bold, fontSize: 15, color: c.successText},
  fixes: {gap: spacing.sm},
  fixGroup: {gap: spacing.xs},
  fixCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: spacing.sm,
    borderRadius: 18,
    borderWidth: borderWidth.strong,
    borderColor: c.borderInteractive,
    backgroundColor: c.surface,
  },
  pressed: {transform: [{scale: 0.98}]},
  thumb: {
    width: 60,
    height: 60,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: c.border,
    backgroundColor: c.muted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cross: {
    position: 'absolute',
    right: -6,
    bottom: -6,
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.error,
  },
  fixWords: {flex: 1, gap: 2},
  fixName: {fontFamily: font.bold, fontSize: 17, lineHeight: 22, color: c.textPrimary},
  fixNameIndic: indicLine(17),
  why: {fontFamily: font.regular, fontSize: 15, color: c.textSecondary},
}));
