import React, {useCallback, useEffect, useRef, useState, type ReactNode} from 'react';
import {AccessibilityInfo, AppState, Pressable, Text, Vibration, View} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {useQueryClient} from '@tanstack/react-query';
import {Icon, type IconName} from '../../../shared/components';
import {useReducedMotionPreference} from '../../../design/reducedMotion';
import {borderWidth, colors, font, spacing, themedStyles, typography} from '../theme';
import {BottomAction} from '../components/BottomAction';
import {Pop, TickMark} from '../components/Picks';
import {SetupDrawing, type SetupId} from '../components/SetupDrawing';
import {Sheet} from '../components/Sheet';
import {SignInFrame, SignInTitle, signInStyles} from '../components/SignInFrame';
import {StageBar} from '../components/StageBar';
import {riderDevice, type DeviceState} from '../native/riderDevice';
import {riderOnlineService} from '../native/riderOnlineService';
import {useStepBack, type RiderScreenProps} from '../navigation';
import type {RiderMe} from '../api/contract';
import {riderKeys} from '../state/riderQueries';
import {useStrings} from '../strings/StringsProvider';

const ANSWERS_KEY = 'rider.setup.v1';
type Answers = {battery?: boolean; autostart?: boolean; recents?: boolean; ring?: boolean};

export interface PhoneReadiness {
  location: boolean;
  notifications: boolean;
  device: DeviceState | null;
  answers: Answers;
  /** Location and notifications block going online; the rest (offers over the lock screen too) only advise. */
  ready: boolean;
  /** Location and notifications were read at least once; until then `ready` is false without meaning "not set up". */
  checked: boolean;
  refresh(): void;
  answer(key: keyof Answers, value: boolean): void;
}

/**
 * Re-checked whenever the app comes back to the front or gets the screen back (the rider may have just changed a setting,
 * on a settings page or in the quick settings panel).
 */
export function usePhoneReadiness(): PhoneReadiness {
  const [location, setLocation] = useState(false);
  const [notifications, setNotifications] = useState(false);
  const [device, setDevice] = useState<DeviceState | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  const [checked, setChecked] = useState(false);

  const refresh = useCallback(() => {
    // The rider's own answers too: another screen's copy of this hook (phone setup, opened from Home) may have saved one.
    AsyncStorage.getItem(ANSWERS_KEY)
      .then(raw => setAnswers(raw ? JSON.parse(raw) : {}))
      .catch(() => undefined);
    Promise.all([
      riderDevice.locationGranted().then(setLocation, () => setLocation(false)),
      riderDevice.notificationsGranted().then(setNotifications, () => setNotifications(false)),
    ]).then(() => setChecked(true));
    riderDevice.state().then(setDevice);
  }, []);

  useEffect(() => {
    refresh();
    const subscriptions = [
      AppState.addEventListener('change', state => state === 'active' && refresh()),
      // Android: the quick settings panel or a popup closing gives the screen back without leaving the app (no 'change').
      AppState.addEventListener('focus', refresh),
    ];
    // Location or battery saver switched in that panel, even while a pop-up keeps the screen's focus.
    const stopChanges = riderDevice.onChange(refresh);
    return () => {
      subscriptions.forEach(subscription => subscription.remove());
      stopChanges();
    };
  }, [refresh]);

  const answer = useCallback((key: keyof Answers, value: boolean) => {
    setAnswers(current => {
      const next = {...current, [key]: value};
      AsyncStorage.setItem(ANSWERS_KEY, JSON.stringify(next)).catch(() => undefined);
      return next;
    });
  }, []);

  return {location, notifications, device, answers, ready: location && notifications, checked, refresh, answer};
}

export type PhoneBrand = 'xiaomi' | 'coloros' | 'vivo' | 'samsung' | 'other';

/** The settings family for Build.MANUFACTURER: each family hides autostart and the recents lock in its own place. */
export function phoneBrand(manufacturer = ''): PhoneBrand {
  const name = manufacturer.toLowerCase();
  if (/xiaomi|redmi|poco/.test(name)) {
    return 'xiaomi';
  }
  if (/oppo|realme|oneplus/.test(name)) {
    return 'coloros';
  }
  if (/vivo|iqoo/.test(name)) {
    return 'vivo';
  }
  return name.includes('samsung') ? 'samsung' : 'other';
}

/** The phone's own menu names on the way to autostart, per family; they stay in English, as riders' phones show them. */
const AUTOSTART_PATH: Record<PhoneBrand, string[]> = {
  xiaomi: ['Security', 'Permissions', 'Autostart'],
  coloros: ['Settings', 'Apps', 'Auto launch'],
  vivo: ['i Manager', 'App manager', 'Autostart manager'],
  samsung: ['Battery', 'Background usage limits', 'Never sleeping apps'],
  other: ['Settings', 'Apps', 'Craves Riders'],
};

// As the list shows them: the seven needed to go online (the owner's rule, 5 Dec 2026), then the test ring.
const ORDER: SetupId[] = ['location', 'notifications', 'lockScreen', 'battery', 'autostart', 'recents', 'overlay', 'ring'];
const NEEDED: SetupId[] = ORDER.filter(id => id !== 'ring');
const ICON: Record<SetupId, IconName> = {
  location: 'map-marker-outline',
  notifications: 'bell-outline',
  lockScreen: 'cellphone-lock',
  battery: 'battery-outline',
  autostart: 'power',
  recents: 'checkbox-multiple-blank-outline',
  overlay: 'navigation-variant-outline',
  ring: 'bell-ring-outline',
};
// The rows keep the old cards' test IDs.
const ROW_ID: Record<SetupId, string> = {
  location: 'setup-location',
  notifications: 'setup-notifications',
  lockScreen: 'setup-lock-screen',
  battery: 'setup-battery',
  autostart: 'setup-autostart',
  recents: 'setup-recents',
  overlay: 'setup-overlay',
  ring: 'setup-ring',
};
// A setting turned on here: its tick shows this long, then the next one comes (as a saved paper does).
const DONE_BEAT_MS = 800;
const DONE_BUZZ = 14;

type At = 'ready' | 'list' | 'done' | SetupId;

/** Each setting's state and the settings this phone has, in the list's order: phone setup and Home's Go online both read it. */
export function setupSteps(phone: Pick<PhoneReadiness, 'location' | 'notifications' | 'device' | 'answers'>): {
  order: SetupId[];
  done: Record<SetupId, boolean>;
} {
  return {
    // An Android Go phone from Android 10 can never show the Craves button over Maps, so that step isn't there.
    order: phone.device?.overlayPossible === false ? ORDER.filter(id => id !== 'overlay') : ORDER,
    done: {
      location: phone.location,
      notifications: phone.notifications,
      lockScreen: Boolean(phone.device?.fullScreenAllowed),
      // Xiaomi's own "No restrictions" doesn't always clear Android's optimisation: the rider's yes counts too.
      battery: Boolean(phone.device?.ignoringBatteryOptimizations || phone.answers.battery),
      autostart: Boolean(phone.answers.autostart),
      recents: Boolean(phone.answers.recents),
      overlay: Boolean(phone.device?.overlayAllowed),
      ring: Boolean(phone.answers.ring),
    },
  };
}

/**
 * Phone setup as prototype v15 draws it, so offers ring with the screen off. Right after the first pay terms it opens on
 * "You're ready". Then a short list: the two settings needed to go online, five recommended (four on Android Go from
 * Android 10), and a test ring. Each opens its own screen: a drawing of what the phone will show with the button to tap
 * ringed, the steps for this phone's brand, and one button that opens the phone's popup or settings page. A last screen
 * says the phone is ready, or that the rider can go online with the rest still off.
 */
export function PhoneSetupScreen({navigation, route}: RiderScreenProps<'PhoneSetup'>) {
  const {strings} = useStrings();
  const s = strings.setup;
  const phone = usePhoneReadiness();
  const brand = phoneBrand(phone.device?.manufacturer);
  // Xiaomi, Oppo and Vivo leave "No restrictions" out of Android's battery list: it is on the app's own settings page.
  const batteryPage = brand === 'samsung' ? 'other' : brand;
  // Read once here, so each setting's screen opens already knowing it.
  const still = useReducedMotionPreference();
  // Help's number from /me as the app already holds it: this screen asks the server for nothing new.
  const supportPhone = useQueryClient().getQueryData<RiderMe>(riderKeys.me)?.supportPhone;
  // From Home's pop-up: straight to the one setting that still stops Go online.
  const opened = ORDER.find(id => id === route.params?.at);
  const [at, setAt] = useState<At>(route.params?.first ? 'ready' : (opened ?? 'list'));

  const {order, done} = setupSteps(phone);
  // The settings count (REDESIGN.md, PhoneSetup); the test ring is a check, not a setting.
  const settings = order.filter(id => id !== 'ring');
  const doneCount = settings.filter(id => done[id]).length;
  const first = order.find(id => !done[id]);
  const setting = order.find(id => id === at);
  // The phone's Back goes from a setting to the list.
  useStepBack(setting ? () => setAt('list') : undefined);

  // Android can't always tell whether battery or autostart is set, or the test rang, so the rider says, in a sheet as prototype v15 asks.
  // The question stays while its sheet slides away; `open` shows it.
  const [ask, setAsk] = useState<{key: 'battery' | 'autostart' | 'ring'; open: boolean}>({key: 'autostart', open: false});
  // The phone itself says battery is set: nothing left to ask.
  const batterySet = Boolean(phone.device?.ignoringBatteryOptimizations);
  useEffect(() => {
    if (batterySet) {
      setAsk(current => (current.key === 'battery' ? {...current, open: false} : current));
    }
  }, [batterySet]);
  const reply = (yes: boolean) => {
    phone.answer(ask.key, yes);
    setAsk({...ask, open: false});
  };
  // A permission the rider refused for good can only be turned on in the app's settings.
  const allow = async (request: () => Promise<boolean>) => {
    if (!(await request())) {
      await riderDevice.openAppSettings();
    }
    phone.refresh();
  };
  const ring = () => riderOnlineService.testRing();
  const action: Record<SetupId, [string, () => Promise<unknown> | void]> = {
    location: [s.allowLocation, () => allow(riderDevice.requestLocation)],
    notifications: [s.allowNotifications, () => allow(riderDevice.requestNotifications)],
    lockScreen: [s.allowLockScreen, () => riderDevice.openFullScreenSettings()],
    // The sheet waits behind the phone's settings page, so the question is there when the rider comes back.
    battery: [
      s.openBattery,
      () =>
        (batteryPage === 'other' ? riderDevice.openBatterySettings() : riderDevice.openAppSettings()).finally(() => setAsk({key: 'battery', open: true})),
    ],
    autostart: [s.openAutostart, () => riderDevice.openAutostartSettings().finally(() => setAsk({key: 'autostart', open: true}))],
    recents: [s.locked, () => phone.answer('recents', true)],
    overlay: [s.allowOverlay, () => riderDevice.openOverlaySettings()],
    ring: [phone.answers.ring === false ? s.ringAgain : s.ring, () => ring().then(() => setAsk({key: 'ring', open: true}))],
  };
  const name: Record<SetupId, string> = {
    location: s.location,
    notifications: s.notifications,
    lockScreen: s.lockScreen,
    battery: s.battery,
    autostart: s.autostart,
    recents: s.recents,
    overlay: s.overlay,
    ring: s.testRing,
  };
  const how: Record<SetupId, string> = {
    location: s.locationSteps,
    notifications: s.notificationsSteps,
    lockScreen: s.lockScreenSteps,
    battery: s.batterySteps[batteryPage],
    autostart: s.autostartSteps[brand],
    recents: s.recentsSteps[brand],
    overlay: s.overlaySteps,
    // It didn't ring: what to check before ringing again.
    ring: phone.answers.ring === false ? s.ringNotHeard : s.ringSteps,
  };
  /** After `from`: the next one still to do, or the list when none is left after it. */
  const advance = (from: SetupId) => setAt(order.slice(order.indexOf(from) + 1).find(id => !done[id]) ?? 'list');

  if (at === 'ready' || at === 'done') {
    const finished = at === 'done';
    const allDone = !first;
    return (
      <SignInFrame
        supportPhone={supportPhone}
        footer={
          finished ? (
            // Back to where the rider came from (Home, Profile, or Home under a closed go-online screen).
            <BottomAction label={s.done} onPress={() => navigation.goBack()} testID="rider-setup-finish" />
          ) : (
            <BottomAction label={s.setUp} onPress={() => setAt('list')} testID="rider-setup-begin" />
          )
        }
        testID={finished ? 'rider-setup-finished' : 'rider-setup-ready'}>
        <View style={styles.hero}>
          <TickMark />
          <SignInTitle style={styles.center}>{finished ? (allDone ? s.allSetTitle : s.canGoTitle) : s.readyTitle}</SignInTitle>
          <Text style={[signInStyles.sub, styles.center]}>{finished ? (allDone ? s.allSetSub : s.canGoSub) : s.readySub}</Text>
        </View>
      </SignInFrame>
    );
  }

  if (setting) {
    const [label, run] = action[setting];
    return (
      <>
        <SettingStep
          key={setting}
          id={setting}
          done={done[setting]}
          title={name[setting]}
          how={how[setting]}
          doneLine={setting === 'ring' ? s.rang : s.doneLines[setting]}
          label={label}
          run={run}
          path={setting === 'autostart' ? AUTOSTART_PATH[brand] : undefined}
          page={brand === 'other' ? undefined : AUTOSTART_PATH[brand][2]}
          still={still}
          supportPhone={supportPhone}
          bar={<StageBar name={s.title} marks={order.map(id => (id === setting ? 'now' : done[id] ? 'done' : 'todo'))} />}
          onBack={() => setAt('list')}
          onNext={() => advance(setting)}
          onRingAgain={setting === 'ring' ? ring : undefined}
        />
        <Sheet
          visible={ask.open}
          still={still}
          modal
          title={{battery: s.askBattery, autostart: s.askAutostart, ring: s.askRing}[ask.key]}
          onClose={() => setAsk({...ask, open: false})}
          testID="rider-setup-ask">
          <BottomAction label={s.yes} onPress={() => reply(true)} testID="rider-setup-yes" />
          <BottomAction label={s.notYet} variant="outline" onPress={() => reply(false)} testID="rider-setup-not-yet" />
        </Sheet>
      </>
    );
  }

  const group = (title: string | undefined, ids: SetupId[]) => (
    <View style={styles.group}>
      {title ? (
        <Text accessibilityRole="header" style={styles.groupTitle}>
          {title}
        </Text>
      ) : null}
      <View style={styles.list}>
        {ids.map((id, index) => (
          <Pressable
            key={id}
            accessibilityRole="button"
            accessibilityLabel={`${name[id]}: ${done[id] ? s.done : s.notDone}`}
            onPress={() => setAt(id)}
            style={({pressed}) => [styles.row, index === 0 && styles.rowFirst, pressed && styles.rowPressed]}
            testID={ROW_ID[id]}>
            <View style={[styles.rowIcon, id === first && styles.rowIconNext]}>
              <Icon name={ICON[id]} size={21} color={id === first ? colors.flameRed : colors.textPrimary} surface={false} />
            </View>
            <Text style={styles.rowTitle}>{name[id]}</Text>
            {done[id] ? (
              <View style={styles.rowState}>
                <Icon name="check" size={18} color={colors.successText} surface={false} />
                <Text style={styles.rowDone}>{s.done}</Text>
              </View>
            ) : (
              <Icon name="chevron-right" size={20} color={colors.textSecondary} surface={false} />
            )}
          </Pressable>
        ))}
      </View>
    </View>
  );

  return (
    <SignInFrame
      // Back to where the rider came from (Home, Profile, or Home under a closed go-online screen).
      onBack={() => navigation.goBack()}
      supportPhone={supportPhone}
      footer={
        first ? (
          <>
            <BottomAction label={order.some(id => done[id]) ? s.goOn : s.start} onPress={() => setAt(first)} testID="rider-setup-start" />
            {/* Leaving is always allowed; Go online waits for every step. */}
            {phone.ready ? <BottomAction label={s.doneForNow} variant="outline" onPress={() => setAt('done')} testID="rider-setup-done" /> : null}
          </>
        ) : (
          <BottomAction label={s.done} onPress={() => setAt('done')} testID="rider-setup-done" />
        )
      }
      testID="rider-phone-setup">
      <SignInTitle>{s.heading}</SignInTitle>
      <Text style={signInStyles.sub}>{s.intro}</Text>
      <View accessible accessibilityLabel={s.progress(doneCount, settings.length)} style={styles.progress} testID="rider-setup-progress">
        <View style={styles.bar}>
          {settings.map(id => (
            <View key={id} style={[styles.segment, done[id] && styles.segmentDone]} />
          ))}
        </View>
        <Text style={styles.count}>{s.progress(doneCount, settings.length)}</Text>
      </View>
      {group(s.required, settings)}
      {group(undefined, ['ring'])}
    </SignInFrame>
  );
}

/**
 * One setting: the drawing of what the phone will show, its name, needed or recommended, where to find it (autostart),
 * and the steps; then its button, and Not now for those that only advise. Turned on here, a tick and its line show for a
 * beat, then the next setting comes by itself (with TalkBack on, the rider moves on with Next).
 */
function SettingStep({
  id,
  done,
  title,
  how,
  doneLine,
  label,
  run,
  path,
  page,
  still,
  supportPhone,
  bar,
  onBack,
  onNext,
  onRingAgain,
}: {
  id: SetupId;
  done: boolean;
  title: string;
  how: string;
  doneLine: string;
  label: string;
  run: () => Promise<unknown> | void;
  path?: string[];
  page?: string;
  still: boolean;
  supportPhone?: string;
  bar: ReactNode;
  onBack: () => void;
  onNext: () => void;
  onRingAgain?: () => Promise<unknown>;
}) {
  const {strings} = useStrings();
  const s = strings.setup;
  const need = NEEDED.includes(id);
  // The rider pressed this screen's button: once the setting is on, a beat, then the next one. A setting that was
  // already on (or only reads as on once the phone answers) shows Next instead.
  const [acted, setActed] = useState(false);
  const justDone = acted && done;
  // The beat ends with the newest onNext (the readiness may have changed meanwhile) and says the line on screen.
  const next = useRef(onNext);
  next.current = onNext;
  const line = useRef(doneLine);
  line.current = doneLine;

  useEffect(() => {
    if (!justDone) {
      return undefined;
    }
    AccessibilityInfo.announceForAccessibility(line.current);
    Vibration.vibrate(DONE_BUZZ);
    let live = true;
    let beat: ReturnType<typeof setTimeout> | undefined;
    // With TalkBack on, the rider moves on with Next: a screen that changed by itself would cut the words off.
    AccessibilityInfo.isScreenReaderEnabled().then(
      reading => {
        if (live && !reading) {
          beat = setTimeout(() => next.current(), DONE_BEAT_MS);
        }
      },
      () => undefined,
    );
    return () => {
      live = false;
      clearTimeout(beat);
    };
  }, [justDone]);

  return (
    <SignInFrame
      onBack={onBack}
      supportPhone={supportPhone}
      bar={bar}
      footer={
        done ? (
          <>
            <BottomAction key="next" label={s.next} onPress={onNext} testID="rider-setup-next" />
            {onRingAgain ? (
              <BottomAction key="again" label={s.ringAgain} variant="outline" onPress={onRingAgain} testID="rider-ring-again" />
            ) : null}
          </>
        ) : (
          <>
            <BottomAction
              key="do"
              label={label}
              onPress={() => {
                setActed(true);
                return run();
              }}
              testID="rider-setup-action"
            />
            {need ? null : <BottomAction key="later" label={s.notNow} variant="outline" onPress={onNext} testID="rider-setup-later" />}
          </>
        )
      }
      testID={`rider-setup-${id}`}>
      <View style={styles.drawing}>
        <SetupDrawing id={id} page={page} newOrder={strings.offer.title} still={still} />
        {done ? (
          <Pop still={still || !justDone} style={styles.badge}>
            <Icon name="check" size={26} color={colors.onSuccess} surface={false} />
          </Pop>
        ) : null}
      </View>
      <SignInTitle>{title}</SignInTitle>
      {id === 'ring' ? null : (
        <View style={[styles.tag, need && styles.tagNeed]}>
          <Text style={[styles.tagText, need && styles.tagTextNeed]}>{need ? s.required : s.recommended}</Text>
        </View>
      )}
      {path && !done ? (
        <View accessible accessibilityLabel={`${s.where}: ${path.join(', ')}`} style={styles.crumbs} testID="rider-setup-path">
          {path.map((step, index) => (
            <View key={step} style={styles.crumb}>
              {index ? <Icon name="chevron-right" size={16} color={colors.textSecondary} surface={false} /> : null}
              <View style={styles.crumbBox}>
                <Text style={styles.crumbText}>{step}</Text>
              </View>
            </View>
          ))}
        </View>
      ) : null}
      {done ? (
        <View style={styles.state} testID="rider-setup-on">
          <Icon name="check" size={20} color={colors.successText} surface={false} />
          <Text style={styles.stateText}>{doneLine}</Text>
        </View>
      ) : (
        <Text style={styles.how}>{how}</Text>
      )}
    </SignInFrame>
  );
}

const styles = themedStyles(c => ({
  hero: {alignItems: 'center', gap: spacing.sm, paddingTop: 30},
  center: {textAlign: 'center'},
  progress: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  bar: {flex: 1, flexDirection: 'row', gap: 6},
  segment: {flex: 1, height: 10, borderRadius: 5, backgroundColor: c.border},
  segmentDone: {backgroundColor: c.success},
  count: {fontFamily: font.bold, fontSize: typography.small, color: c.textSecondary},
  group: {gap: 6},
  groupTitle: {fontFamily: font.bold, fontSize: typography.small, color: c.textSecondary},
  list: {borderRadius: 18, borderWidth: borderWidth.strong, borderColor: c.borderInteractive, overflow: 'hidden', backgroundColor: c.surface},
  row: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
    paddingHorizontal: 14,
    borderTopWidth: 1.5,
    borderTopColor: c.border,
  },
  rowFirst: {borderTopWidth: 0},
  rowPressed: {backgroundColor: c.muted},
  rowIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: c.borderInteractive,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // The next one to do: a flame-red square, as the next step on the apply hub.
  rowIconNext: {borderWidth: 2, borderColor: c.flameRed},
  rowTitle: {flex: 1, fontFamily: font.semibold, fontSize: 15, color: c.textPrimary},
  rowState: {flexDirection: 'row', alignItems: 'center', gap: 4},
  rowDone: {fontFamily: font.bold, fontSize: typography.small, color: c.successText},
  // The drawing on a soft panel, as the papers are drawn.
  drawing: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.sm,
    marginTop: spacing.xxs,
    borderRadius: 20,
    borderWidth: borderWidth.strong,
    borderColor: c.border,
    backgroundColor: c.muted,
  },
  badge: {
    position: 'absolute',
    top: spacing.sm,
    right: spacing.sm,
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.success,
  },
  tag: {
    alignSelf: 'flex-start',
    marginTop: -spacing.xs,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: c.borderInteractive,
  },
  tagNeed: {borderColor: c.flameRed},
  tagText: {fontFamily: font.bold, fontSize: typography.tiny, color: c.textSecondary},
  tagTextNeed: {color: c.redText},
  crumbs: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4},
  crumb: {flexDirection: 'row', alignItems: 'center', gap: 4},
  crumbBox: {paddingHorizontal: spacing.xs, paddingVertical: 4, borderRadius: 10, borderWidth: 1.5, borderColor: c.borderInteractive, backgroundColor: c.surface},
  crumbText: {fontFamily: font.bold, fontSize: typography.small, color: c.textPrimary},
  // The steps are the screen's point: primary text, so they read in the sun.
  how: {fontFamily: font.semibold, fontSize: typography.body, color: c.textPrimary},
  state: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  stateText: {flexShrink: 1, fontFamily: font.bold, fontSize: 15, color: c.successText},
}));
