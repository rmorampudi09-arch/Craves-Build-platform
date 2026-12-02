import React, {memo, useEffect, useRef, useState, type PropsWithChildren} from 'react';
import {Alert, Animated, Easing, Linking, Pressable, Text, useWindowDimensions, View} from 'react-native';
import {useIsFocused, useNavigation} from '@react-navigation/native';
import {useQueryClient} from '@tanstack/react-query';
import {Icon, type IconName} from '../../../shared/components';
import {useReducedMotionPreference} from '../../../design/reducedMotion';
import {colors, font, iconSize, spacing, themedStyles, typography} from '../theme';
import type {HomeSummary} from '../api/contract';
import {riderApi} from '../api/riderApi';
import {Banner} from '../components/Banner';
import {BottomAction} from '../components/BottomAction';
import {useEntrance} from '../components/Picks';
import {RefusalNotices} from '../components/RefusalNotices';
import {RiderHeader, STEP_NUMBER} from '../components/RiderHeader';
import {Sheet} from '../components/Sheet';
import {CardsSkeleton, ProblemCard} from '../components/StateCard';
import {Card, RiderScreen} from '../components/ui';
import {formatClock, formatDay, formatRupees} from '../domain/format';
import {homeIssues, type HomeIssue, type IssueId} from '../domain/homeIssues';
import {riderMessage} from '../domain/problem';
import {riderDevice} from '../native/riderDevice';
import {riderOnlineService} from '../native/riderOnlineService';
import {takeAfterGate, type RiderNav} from '../navigation';
import {isDemo} from '../riderConfig';
import {riderKeys, useActiveTrip, usePayouts, useRiderHome, useRiderMe} from '../state/riderQueries';
import {useStrings} from '../strings/StringsProvider';
import {usePhoneReadiness} from './PhoneSetupScreen';

const ENDED = ['DELIVERED', 'FAILED', 'CANCELLED'];
const two = (n: number) => String(n).padStart(2, '0');
/** What stops or slows the rider pops up by itself once per app run; a fixed one is forgotten, so it pops again if it comes back. */
const popped = new Set<IssueId>();
/** The pop-up waits a moment, so Home shows first and the sheet reads as about it. */
const POP_MS = 450;

/** "0:42:15": the shift clock always shows hours. */
function shiftClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}

/** Only this leaf re-renders each second. */
const ShiftTimer = memo(function ShiftTimerView({startedAt}: {startedAt: string}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <Text style={[styles.sub, styles.timer]} testID="rider-shift-timer">
      {shiftClock(now - Date.parse(startedAt))}
    </Text>
  );
});

/** The green dot of a rider online, with a ring that keeps widening and fading; just the dot when the phone asks for less motion. */
function LiveDot() {
  const ring = useEntrance(value =>
    Animated.loop(Animated.timing(value, {toValue: 1, duration: 1800, easing: Easing.out(Easing.quad), useNativeDriver: true})),
  );
  const opacity = ring.interpolate({inputRange: [0, 1], outputRange: [0.45, 0]});
  const scale = ring.interpolate({inputRange: [0, 1], outputRange: [1, 1.4]});
  return (
    <>
      <Animated.View style={[styles.ring, {opacity, transform: [{scale}]}]} />
      <View style={[styles.dot, styles.dotLive]} />
    </>
  );
}

/**
 * The status line: a dot or picture, then where the rider is at 26 sp bold. The picture's box is one line tall, so it sits
 * on the first line when the words wrap; Telugu, Hindi and Kannada get taller lines for their vowel signs.
 */
function Status({mark, stop, onLongPress, testID, children}: PropsWithChildren<{mark: React.ReactNode; stop?: boolean; onLongPress?: () => void; testID: string}>) {
  const indic = useStrings().language !== 'en';
  // Android grows the line with the phone's text size; the mark's box grows with it, so it stays on the first line.
  const {fontScale} = useWindowDimensions();
  return (
    <View style={styles.statusRow}>
      <View style={[styles.mark, {height: (indic ? 38 : 30) * fontScale}]}>{mark}</View>
      <Text accessibilityRole="header" onLongPress={onLongPress} style={[styles.status, indic && styles.statusIndic, stop && styles.statusStop]} testID={testID}>
        {children}
      </Text>
    </View>
  );
}

/** What a fix row shows and does. */
interface Fix {
  icon: IconName;
  title: string;
  text: string;
  label: string;
  act: () => Promise<unknown> | void;
}

const TONE = {stop: 'error', soon: 'warningText', note: 'textPrimary'} as const;

/**
 * One thing to fix (prototype v15): a framed picture in its colour (red: stops the rider; brown: do it soon; ink: to
 * read), what it is, one plain line, and the button that fixes it. In a list each row is framed; in the red box and the
 * pop-up a line divides them.
 */
function IssueRow({issue, fix, framed, divided, testID}: {issue: HomeIssue; fix: Fix; framed?: boolean; divided?: boolean; testID: string}) {
  const tone = colors[TONE[issue.level]];
  return (
    <View style={[styles.issue, framed && [styles.issueFramed, {borderColor: tone}], divided && styles.issueDivided]} testID={`rider-issue-${issue.id}`}>
      <View style={[styles.issueIcon, {borderColor: tone}]}>
        <Icon name={fix.icon} size={iconSize.md} color={tone} surface={false} />
      </View>
      <View style={styles.issueWords}>
        {/* TalkBack reads what is wrong in one stop, then the fix as its own button. */}
        <View accessible style={styles.tight}>
          <Text style={styles.issueTitle}>{fix.title}</Text>
          <Text style={styles.issueText}>{fix.text}</Text>
        </View>
        <BottomAction
          label={fix.label}
          variant={issue.level === 'stop' ? 'primary' : 'outline'}
          size="compact"
          onPress={fix.act}
          style={styles.issueFix}
          testID={testID}
        />
      </View>
    </View>
  );
}

/** The red box of what stops the rider, rising in once when it appears. */
function StopBox({title, children}: PropsWithChildren<{title: string}>) {
  const shown = useEntrance(value =>
    Animated.timing(value, {toValue: 1, duration: 300, easing: Easing.out(Easing.cubic), useNativeDriver: true}),
  );
  const rise = {opacity: shown, transform: [{translateY: shown.interpolate({inputRange: [0, 1], outputRange: [12, 0]})}]};
  return (
    <Animated.View style={[styles.stop, rise]} testID="rider-home-stop">
      <View style={styles.stopHead}>
        <Icon name="alert-outline" size={iconSize.md} color={colors.error} surface={false} />
        <Text accessibilityRole="header" style={styles.stopTitle}>
          {title}
        </Text>
      </View>
      {children}
    </Animated.View>
  );
}

/** A framed row that opens another screen: a picture, a bold line, a small line, and the chevron. */
function LinkRow({icon, title, line, onPress, testID}: {icon: IconName; title: string; line?: string; onPress: () => void; testID: string}) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({pressed}) => [styles.link, pressed && styles.linkPressed]} testID={testID}>
      <Icon name={icon} size={iconSize.lg} color={colors.textPrimary} surface={false} />
      <View style={styles.grow}>
        <Text style={styles.linkTitle}>{title}</Text>
        {line ? <Text style={styles.small}>{line}</Text> : null}
      </View>
      <Icon name="chevron-right" size={iconSize.lg} color={colors.textSecondary} surface={false} />
    </Pressable>
  );
}

/** Today so far, one tap from Earnings: the total, then trips and time online. */
function TodayRow({home}: {home: HomeSummary}) {
  const h = useStrings().strings.home;
  const navigation = useNavigation<RiderNav>();
  const minutes = home.todayOnlineMinutes ?? 0;
  const line = [h.trips(home.todayTrips), minutes > 0 ? h.onlineToday(Math.floor(minutes / 60), minutes % 60) : null]
    .filter(Boolean)
    .join(' · ');
  return (
    <LinkRow
      icon="currency-inr"
      title={`${h.today} ${formatRupees(home.todayEarningsPaise)}`}
      line={line}
      onPress={() => navigation.navigate('Tabs', {screen: 'Earnings'})}
      testID="rider-home-today"
    />
  );
}

/** What is ready to pay out and when the next weekly payout goes, one tap from Payouts: the server's figures only. */
function PayoutRow() {
  const {strings} = useStrings();
  const p = strings.payouts;
  const navigation = useNavigation<RiderNav>();
  const payouts = usePayouts();
  if (!payouts.data) {
    return null;
  }
  const next = payouts.data.nextPayoutOn;
  const day = next ? `${strings.earnings.weekdays[new Date(next).getDay()]} ${formatDay(next)}` : undefined;
  return (
    <LinkRow
      icon="bank-outline"
      title={`${p.canWithdraw} ${formatRupees(payouts.data.withdrawablePaise)}`}
      line={day ? p.next(day) : undefined}
      onPress={() => navigation.navigate('Payouts')}
      testID="rider-home-payout"
    />
  );
}

/**
 * Phase 5: heading home. The app no longer starts it (Home online stays simple); one already running, started before this
 * version, can still be stopped here. Ending it near home is the server's job.
 */
function HeadingHomeCard({home, onChange}: {home: HomeSummary; onChange: () => void}) {
  const {strings, language} = useStrings();
  const h = strings.home;

  async function run(work: () => Promise<unknown>) {
    try {
      await work();
      onChange();
    } catch (error) {
      Alert.alert(riderMessage(error, strings, language));
    }
  }

  if (home.headingHomeUntil && Date.parse(home.headingHomeUntil) > Date.now()) {
    return (
      <Card style={styles.card}>
        <View style={styles.tight}>
          <Text style={styles.strong} testID="rider-heading-home">
            {h.headingHome(formatClock(home.headingHomeUntil))}
          </Text>
          <Text style={styles.secondary}>{h.headingHomeBody}</Text>
        </View>
        <BottomAction
          label={h.stopHeadingHome}
          variant="outline"
          size="compact"
          onPress={() => run(() => riderApi.stopHeadingHome())}
          testID="rider-heading-home-stop"
        />
      </Card>
    );
  }
  return null;
}

/** An Android settings page by its action; the fallback when the phone has no such page. */
async function openSettings(action: string, fallback: () => Promise<unknown>) {
  try {
    await Linking.sendIntent(action);
  } catch {
    await fallback();
  }
}

/**
 * Home as prototype v15 draws it: where the rider is (offline, online, on a break), then what stops them (a red box) and
 * what to do soon (framed rows), each with the button that fixes it, then today and the money ready to pay out. Something
 * new that stops or slows them pops up once as a sheet; a locked Go online opens it again.
 */
export function HomeScreen() {
  const {strings, language} = useStrings();
  const h = strings.home;
  const s = strings.setup;
  const navigation = useNavigation<RiderNav>();
  const focused = useIsFocused();
  const still = useReducedMotionPreference();
  const queryClient = useQueryClient();
  const home = useRiderHome();
  const me = useRiderMe();
  const trip = useActiveTrip();
  const phone = usePhoneReadiness();
  const [sheet, setSheet] = useState<'issues' | 'break' | 'offline' | null>(null);

  const tripInProgress = Boolean(trip.data && !ENDED.includes(trip.data.step));
  const online = home.data?.online ?? false;
  const pausedUntil = home.data?.offersPausedUntil;
  const onBreak = online && Boolean(pausedUntil && Date.parse(pausedUntil) > Date.now());
  // The break ends by itself: redraw then (and ask the server), so Home stops saying "On a break".
  const [, setBreakOver] = useState(0);
  useEffect(() => {
    const left = pausedUntil ? Date.parse(pausedUntil) - Date.now() : 0;
    if (left <= 0) {
      return undefined;
    }
    const timer = setTimeout(() => {
      setBreakOver(n => n + 1);
      queryClient.invalidateQueries({queryKey: riderKeys.home});
    }, left + 500);
    return () => clearTimeout(timer);
  }, [pausedUntil, queryClient]);
  // A break starts between trips, with rider choices on; one already running can always be ended.
  const breakable = online && !onBreak && !tripInProgress && Boolean(me.data?.features.riderChoices);
  const notice = me.data?.notice;
  const refresh = () => queryClient.invalidateQueries({queryKey: riderKeys.all});
  const refreshHome = () => queryClient.invalidateQueries({queryKey: riderKeys.home});

  const issues = homeIssues({
    checked: phone.checked,
    location: phone.location,
    notifications: phone.notifications,
    device: phone.device,
    online,
    notice: Boolean(notice),
  });
  const stops = issues.filter(issue => issue.level === 'stop');
  const later = issues.filter(issue => issue.level !== 'stop');
  // The pop-up lists what stops the rider; with nothing stopping them, what to do soon.
  const sheetIssues = stops.length ? stops : issues.filter(issue => issue.level === 'soon');
  const issueKey = issues.map(issue => `${issue.id}:${issue.level}`).join(',');

  // Right after the first pay terms: the next step opens by itself.
  useEffect(() => {
    const next = takeAfterGate();
    if (next) {
      navigation.navigate(next, {first: true});
    }
  }, [navigation]);

  // The server may still say "online" after a restart; keep the location loop in step with it.
  useEffect(() => {
    if (online) {
      riderOnlineService.start().catch(() => undefined);
    }
  }, [online]);

  // Back on Home from phone setup or a settings page: read the phone again, so nothing fixed there still shows.
  const wasFocused = useRef(focused);
  const {refresh: recheck} = phone;
  useEffect(() => {
    if (focused && !wasFocused.current) {
      recheck();
    }
    if (!focused) {
      // Leaving Home (an offer, the trip) closes any sheet, so none comes back by itself later.
      setSheet(null);
    }
    wasFocused.current = focused;
  }, [focused, recheck]);

  // Something new that stops or slows the rider pops up once (battery saver only shows on Home); only on Home itself.
  const {checked, device} = phone;
  useEffect(() => {
    // Forget what is fixed, once the phone has answered for it (not while it is still being asked), so it can pop again.
    popped.forEach(id => {
      const known = id === 'location' || id === 'notifications' ? checked : device !== null;
      if (known && !issues.some(issue => issue.id === id)) {
        popped.delete(id);
      }
    });
    const fresh = issues.filter(
      issue => (issue.level === 'stop' || (issue.level === 'soon' && issue.id !== 'battery')) && !popped.has(issue.id),
    );
    // While another sheet is open it waits for that one to close.
    if (!focused || sheet || !fresh.length) {
      return undefined;
    }
    const timer = setTimeout(() => {
      fresh.forEach(issue => popped.add(issue.id));
      setSheet('issues');
    }, POP_MS);
    return () => clearTimeout(timer);
    // issueKey stands for issues: the list is new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focused, issueKey, checked, device, sheet]);

  // Fixed while open: the pop-up goes once nothing is left in it.
  useEffect(() => {
    if (sheet === 'issues' && !sheetIssues.length) {
      setSheet(null);
    }
  }, [sheet, sheetIssues.length]);

  const close = () => setSheet(null);

  async function run(work: () => Promise<unknown>) {
    try {
      await work();
      close();
      refreshHome();
    } catch (error) {
      Alert.alert(riderMessage(error, strings, language));
    }
  }

  function goOnline() {
    navigation.navigate(phone.ready ? 'GoOnline' : 'PhoneSetup');
  }

  // A pocket tap must not end a shift: going offline always asks once, in plain words.
  async function goOffline() {
    await riderOnlineService.stop();
    await riderApi.endShift().catch(() => undefined);
    close();
    refresh();
  }

  // A permission the rider refused for good can only be turned on in the app's settings.
  const allow = async (request: () => Promise<boolean>) => {
    if (!(await request())) {
      await riderDevice.openAppSettings();
    }
    phone.refresh();
  };
  const fixes: Record<IssueId, Fix> = {
    location: {icon: 'map-marker-outline', title: h.location, text: h.gpsOff, label: s.allowLocation, act: () => allow(riderDevice.requestLocation)},
    notifications: {
      icon: 'bell-outline',
      title: s.notifications,
      text: h.notificationsNeeded,
      label: s.allowNotifications,
      act: () => allow(riderDevice.requestNotifications),
    },
    gps: {
      icon: 'map-marker-outline',
      title: h.location,
      text: h.gpsOff,
      label: h.turnOnLocation,
      act: () => openSettings('android.settings.LOCATION_SOURCE_SETTINGS', riderDevice.openAppSettings),
    },
    // Allowed, but switched off for this app on the phone: its notification switches are on the app's page.
    alerts: {icon: 'bell-outline', title: s.notifications, text: h.notificationsOff, label: s.allowNotifications, act: () => riderDevice.openAppSettings()},
    battery: {
      icon: 'battery-outline',
      title: h.battery,
      text: h.batterySaver,
      label: s.openBattery,
      act: () => openSettings('android.settings.BATTERY_SAVER_SETTINGS', riderDevice.openBatterySettings),
    },
    notice: {icon: 'message-processing-outline', title: h.noticeTitle, text: notice?.title ?? '', label: h.openNotice, act: () => navigation.navigate('Notice')},
  };
  const fixID = (id: IssueId) => (id === 'notice' ? 'rider-open-notice' : `rider-fix-${id}`);

  const banner = home.data?.banner;
  const firstName = me.data?.name.split(' ')[0];
  // The demo controls, which the status chip held: long-press where the status now is (demo builds and development only).
  const devPanel = isDemo || __DEV__ ? () => navigation.navigate('DevPanel') : undefined;

  // Where the rider is, as the status chip said it elsewhere: offline, waiting, which trip step, or that offers can't reach them.
  const step = tripInProgress && trip.data ? STEP_NUMBER[trip.data.step] : undefined;
  const cantReach = online && stops.length > 0;
  const status = onBreak ? (
    <Status mark={<Icon name="pause" size={iconSize.lg} color={colors.textPrimary} surface={false} />} onLongPress={devPanel} testID="rider-on-break">
      {h.onBreak(formatClock(pausedUntil ?? ''))}
    </Status>
  ) : (
    <Status
      mark={
        cantReach ? (
          <Icon name="alert-outline" size={iconSize.lg} color={colors.error} surface={false} />
        ) : online || step ? (
          <LiveDot />
        ) : (
          <View style={styles.dot} />
        )
      }
      stop={cantReach}
      onLongPress={devPanel}
      testID="rider-status">
      {cantReach ? h.offersCantReach : step ? strings.status.trip(step) : online ? strings.status.waiting : strings.status.offline}
    </Status>
  );

  const footer = online ? (
    onBreak ? (
      <>
        <BottomAction label={h.backNow} onPress={() => run(() => riderApi.resumeShift())} testID="rider-break-end" />
        <BottomAction label={h.goOffline} variant="outline" onPress={() => setSheet('offline')} testID="rider-go-offline" />
      </>
    ) : (
      <BottomAction label={h.goOffline} variant="outline" onPress={() => setSheet('offline')} testID="rider-go-offline" />
    )
  ) : stops.length ? (
    <BottomAction
      label={h.goOnline}
      leftIcon="lock-outline"
      locked
      accessibilityHint={h.lockedHint}
      onPress={() => setSheet('issues')}
      disabled={!home.data}
      style={styles.go}
      testID="rider-go-online"
    />
  ) : (
    <>
      <BottomAction label={h.goOnline} leftIcon="power" onPress={goOnline} disabled={!home.data} style={styles.go} testID="rider-go-online" />
      {phone.ready ? (
        <Text style={[styles.small, styles.center]}>{issues.some(issue => issue.level === 'soon') ? h.selfieOnly : h.selfieFirst}</Text>
      ) : null}
    </>
  );

  return (
    <RiderScreen
      plain
      header={<RiderHeader title={firstName ? h.greeting(firstName) : strings.tabs.home} chip={false} help />}
      testID="rider-home"
      footer={footer}>
      {/* Until Home has loaded, where the rider is isn't known: no status rather than a wrong "Offline". */}
      {home.data ? (
        <View style={styles.tight}>
          {status}
          {onBreak ? (
            <Text style={styles.sub}>{h.onBreakBody}</Text>
          ) : online && home.data.shiftStartedAt ? (
            <View style={styles.subRow}>
              <Text style={styles.sub}>{h.onShift}</Text>
              <ShiftTimer startedAt={home.data.shiftStartedAt} />
            </View>
          ) : null}
        </View>
      ) : null}
      {home.isError ? <ProblemCard error={home.error} onRetry={refresh} testID="rider-home-problem" /> : null}
      <RefusalNotices />
      {tripInProgress ? (
        <Card>
          <Text style={styles.strong}>{h.resumeTitle}</Text>
          <BottomAction label={h.resume} size="compact" onPress={() => navigation.navigate('Trip')} testID="rider-resume-trip" />
        </Card>
      ) : null}
      {stops.length ? (
        <StopBox title={online ? h.fixToGetOffers : h.cantGoOnline}>
          {stops.map((issue, index) => (
            <IssueRow key={issue.id} issue={issue} fix={fixes[issue.id]} divided={index > 0} testID={fixID(issue.id)} />
          ))}
        </StopBox>
      ) : null}
      {later.map(issue => (
        <IssueRow key={issue.id} issue={issue} fix={fixes[issue.id]} framed testID={fixID(issue.id)} />
      ))}
      {banner ? <Banner tone={banner.tone} text={banner.text} testID="rider-home-banner" /> : null}
      {/* One order per ride: no offer rings during a trip, so the line waits for the next wait. */}
      {online && !onBreak && !stops.length && !tripInProgress ? <Text style={styles.small}>{h.ringsScreenOff}</Text> : null}
      {breakable ? (
        <BottomAction label={h.takeBreak} leftIcon="pause" variant="outline" size="compact" onPress={() => setSheet('break')} testID="rider-break-start" />
      ) : null}
      {home.data ? (
        <>
          {online ? <HeadingHomeCard home={home.data} onChange={refreshHome} /> : null}
          <TodayRow home={home.data} />
          <PayoutRow />
        </>
      ) : home.isLoading ? (
        <CardsSkeleton testID="rider-home-loading" />
      ) : null}

      <Sheet
        visible={focused && sheet === 'issues' && sheetIssues.length > 0}
        still={still}
        modal
        title={stops.length ? (online ? h.offersCantReachTitle : h.cantGoOnline) : h.doSoon}
        icon={stops.length ? 'alert-outline' : 'clock-outline'}
        tone={stops.length ? 'stop' : 'soon'}
        onClose={close}
        testID="rider-issues-sheet">
        {sheetIssues.map((issue, index) => (
          <IssueRow key={issue.id} issue={issue} fix={fixes[issue.id]} divided={index > 0} testID={`rider-sheet-fix-${issue.id}`} />
        ))}
        <BottomAction label={h.notNow} variant="ghost" onPress={close} style={styles.center} testID="rider-issues-later" />
      </Sheet>
      <Sheet visible={focused && sheet === 'break' && breakable} still={still} title={h.takeBreak} onClose={close} testID="rider-break-sheet">
        <Text style={styles.secondary}>{h.breakHowLong}</Text>
        <View style={styles.choices}>
          {[10, 20, 30].map(minutes => (
            <BottomAction
              key={minutes}
              label={h.breakMinutes(minutes)}
              variant="outline"
              size="compact"
              onPress={() => run(() => riderApi.pauseShift(minutes))}
              style={styles.flex}
              testID={`rider-break-${minutes}`}
            />
          ))}
        </View>
        <BottomAction label={strings.common.cancel} variant="ghost" onPress={close} testID="rider-break-cancel" />
      </Sheet>
      <Sheet
        visible={focused && sheet === 'offline'}
        still={still}
        title={tripInProgress ? h.confirmOfflineTitle : h.confirmIdleOfflineTitle}
        onClose={close}
        testID="rider-offline-sheet">
        <Text style={styles.secondary}>{tripInProgress ? h.confirmOfflineBody : h.confirmIdleOfflineBody}</Text>
        <BottomAction label={h.stayOnline} onPress={close} testID="rider-stay-online" />
        <BottomAction label={h.goOffline} variant="outline" onPress={goOffline} testID="rider-offline-confirm" />
      </Sheet>
    </RiderScreen>
  );
}

const styles = themedStyles(c => ({
  flex: {flex: 1},
  grow: {flex: 1, gap: 2},
  tight: {gap: spacing.xxs},
  card: {gap: spacing.md},
  choices: {flexDirection: 'row', gap: 10},
  center: {textAlign: 'center', alignSelf: 'center'},
  // The status: 26 sp bold, after its dot or picture.
  statusRow: {flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm},
  status: {flex: 1, fontFamily: font.bold, fontSize: typography.hero, lineHeight: 30, color: c.textPrimary},
  statusIndic: {lineHeight: 38},
  statusStop: {color: c.error},
  // One status line tall (set by Status), so the dot or picture centres on the first line.
  mark: {width: 24, alignItems: 'center', justifyContent: 'center'},
  dot: {width: 14, height: 14, borderRadius: 7, backgroundColor: c.borderInteractive},
  dotLive: {backgroundColor: c.success},
  ring: {position: 'absolute', width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: c.success},
  subRow: {flexDirection: 'row', alignItems: 'center', gap: 6},
  sub: {fontFamily: font.semibold, fontSize: 15, color: c.textSecondary},
  timer: {fontVariant: ['tabular-nums']},
  // What stops the rider: a 3 dp red frame, its title in red, the rows divided by a line.
  stop: {gap: 14, padding: 14, borderRadius: 20, borderWidth: 3, borderColor: c.error, backgroundColor: c.surface},
  stopHead: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  stopTitle: {flex: 1, fontFamily: font.bold, fontSize: 19, lineHeight: 24, color: c.error},
  issue: {flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm},
  issueFramed: {padding: spacing.sm, borderRadius: 18, borderWidth: 2},
  issueDivided: {paddingTop: 14, borderTopWidth: 1.5, borderTopColor: c.border},
  issueIcon: {width: 40, height: 40, borderRadius: 12, borderWidth: 2, alignItems: 'center', justifyContent: 'center'},
  issueWords: {flex: 1, gap: spacing.xxs},
  issueTitle: {fontFamily: font.bold, fontSize: typography.body, color: c.textPrimary},
  issueText: {fontFamily: font.semibold, fontSize: typography.small, color: c.textSecondary},
  issueFix: {marginTop: 6},
  link: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 18,
    borderWidth: 2,
    borderColor: c.borderInteractive,
    backgroundColor: c.surface,
  },
  linkPressed: {backgroundColor: c.muted},
  linkTitle: {fontFamily: font.bold, fontSize: typography.body, color: c.textPrimary, fontVariant: ['tabular-nums']},
  // Go online: 64 dp, the one big action.
  go: {minHeight: 64, borderRadius: 18},
  small: {fontFamily: font.semibold, fontSize: typography.small, color: c.textSecondary},
  secondary: {fontFamily: font.regular, fontSize: typography.body, color: c.textSecondary},
  strong: {fontSize: typography.body, fontFamily: font.bold, color: c.textPrimary},
}));
