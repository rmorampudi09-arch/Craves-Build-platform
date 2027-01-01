import React, {useState} from 'react';
import {Alert, Image, Linking, Text, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import {useQueryClient} from '@tanstack/react-query';
import * as ImagePicker from 'expo-image-picker';
import {Icon} from '../../../shared/components';
import {borderWidth, colors, font, iconSize, spacing, themedStyles, typography, useRiderTheme} from '../theme';
import type {RiderProfile} from '../api/contract';
import {riderApi} from '../api/riderApi';
import {Banner} from '../components/Banner';
import {BottomAction} from '../components/BottomAction';
import {RiderHeader} from '../components/RiderHeader';
import {CardsSkeleton} from '../components/StateCard';
import {StatusBadge} from '../components/StatusBadge';
import {Body, Card, RiderScreen} from '../components/ui';
import {isOptional} from '../domain/application';
import {formatDay} from '../domain/format';
import {problemOf, riderMessage} from '../domain/problem';
import {useRiderShell, type RiderNav} from '../navigation';
import {riderKeys, useProfile, useRiderMe} from '../state/riderQueries';
import {usePendingActions} from '../state/tripQueue';
import {RIDER_LANGUAGES, useStrings} from '../strings/StringsProvider';
import {SettingsList, type SettingsItem} from './ProfilePages';
import {LoadFailed} from './TripDetailScreen';

const SOON_MS = 30 * 24 * 3_600_000;

type Doc = RiderProfile['documents'][number];

/** Expired documents say so; ones expiring within 30 days warn before anything blocks the rider. */
export function documentBadge(doc: Doc, now = Date.now()): {label: 'EXPIRED' | 'SOON' | Doc['status']} {
  const expires = doc.expiresOn ? Date.parse(doc.expiresOn) : null;
  if (doc.status === 'EXPIRED' || (expires !== null && expires < now)) {
    return {label: 'EXPIRED'};
  }
  if (expires !== null && expires - now < SOON_MS) {
    return {label: 'SOON'};
  }
  return {label: doc.status};
}

/** Profile's tab dot (prototype v15): a document has expired or expires soon. */
export function documentsNeedYou(documents: Doc[], now = Date.now()): boolean {
  return documents.some(doc => ['EXPIRED', 'SOON'].includes(documentBadge(doc, now).label));
}

const DOC_ORDER: Partial<Record<string, number>> = {EXPIRED: 0, REJECTED: 1, SOON: 2};

/** What needs the rider first: expired, not accepted, expiring soon, then the rest in the server's order. */
export function documentsInOrder(documents: Doc[], now = Date.now()): Doc[] {
  return documents
    .map((doc, i) => ({doc, i, rank: DOC_ORDER[documentBadge(doc, now).label] ?? 3}))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map(({doc}) => doc);
}

/** "8 Nov" this year, "2 May 2031" otherwise. */
function dayWithYear(value: string) {
  const year = new Date(value).getFullYear();
  return year === new Date().getFullYear() ? formatDay(value) : `${formatDay(value)} ${year}`;
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part[0].toUpperCase())
    .join('');

/**
 * Profile as agreed in round 9: the rider's card, documents and payout account, then one list of rows. Language and
 * Screen (Day or Night), the accident cover and the rider's data each open a page of their own (ProfilePages).
 */
export function ProfileScreen() {
  const {strings, language} = useStrings();
  const theme = useRiderTheme();
  const p = strings.profile;
  const navigation = useNavigation<RiderNav>();
  const shell = useRiderShell();
  const queryClient = useQueryClient();
  const me = useRiderMe();
  const profile = useProfile();
  const pending = usePendingActions(shell.riderId);
  const [docProblem, setDocProblem] = useState<{type: string; text: string; settings?: boolean} | null>(null);

  function signOut() {
    if (pending > 0) {
      Alert.alert(p.signOutBlocked);
      return;
    }
    shell.signOut();
  }

  /** Back camera (front for the reference selfie) → upload → fresh profile; ops then checks the photo by hand. */
  async function upload(type: string) {
    setDocProblem(null);
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        setDocProblem({type, text: p.cameraDenied, settings: true});
        return;
      }
      const camera = type === 'SELFIE' ? ImagePicker.CameraType.front : ImagePicker.CameraType.back;
      const shot = await ImagePicker.launchCameraAsync({cameraType: camera, mediaTypes: ['images'], quality: 0.6});
      const uri = shot.canceled ? null : shot.assets[0]?.uri;
      if (!uri) {
        return;
      }
      await riderApi.uploadDocument(type, uri);
      await queryClient.invalidateQueries({queryKey: riderKeys.profile});
    } catch (error) {
      // The server's reason (a file it can't read, storage down), or "check your internet" when it never got there.
      setDocProblem({type, text: problemOf(error) === 'offline' ? p.uploadFailed : riderMessage(error, strings, language)});
    }
  }

  function documentRow(doc: Doc, index: number) {
    const badge = documentBadge(doc).label;
    const sub =
      doc.status === 'PENDING'
        ? p.checking
        : doc.expiresOn
          ? (badge === 'EXPIRED' ? p.expired : p.expires)(dayWithYear(doc.expiresOn))
          : undefined;
    // The RC holds nothing back (FleetRules.REQUIRED_DOCUMENTS), so its reminder must not say it stops going online.
    const optional = isOptional(doc.type);
    const action =
      badge === 'SOON' && doc.expiresOn
        ? (optional ? p.renewByOptional : p.renewBy)(dayWithYear(doc.expiresOn))
        : badge === 'EXPIRED'
          ? (optional ? p.renewNowOptional : p.renewNow)
          : badge === 'REJECTED'
            ? doc.reason
            : undefined;
    const canUpload = Boolean(doc.type) && (badge === 'SOON' || badge === 'EXPIRED' || badge === 'REJECTED');
    const problem = docProblem && docProblem.type === doc.type ? docProblem : null;
    return (
      <View key={doc.label} style={[styles.doc, index > 0 && styles.divider]} testID={`doc-${doc.label}`}>
        <View style={styles.docTop}>
          <View style={styles.docIcon}>
            <Icon name={doc.type === 'SELFIE' ? 'account-outline' : 'card-account-details-outline'} size={iconSize.sm} color={colors.textPrimary} surface={false} />
          </View>
          <View style={styles.grow}>
            <Text style={styles.docName}>{doc.label}</Text>
            {sub ? <Text style={styles.small}>{sub}</Text> : null}
          </View>
          <StatusBadge status={badge} label={badge === 'SOON' ? p.expiresSoon : p.docStatus[badge]} />
        </View>
        {action ? <Body>{action}</Body> : null}
        {canUpload ? (
          <BottomAction
            label={doc.type === 'INSURANCE' ? p.uploadInsurance : p.upload}
            variant="outline"
            size="compact"
            onPress={() => upload(doc.type as string)}
            style={styles.upload}
            testID={`rider-upload-${doc.type}`}
          />
        ) : null}
        {problem ? (
          <View style={styles.problem}>
            <Banner tone="warning" inset text={problem.text} />
            {problem.settings ? (
              <BottomAction label={p.openSettings} variant="ghost" onPress={() => Linking.openSettings().catch(() => undefined)} style={styles.link} />
            ) : null}
          </View>
        ) : null}
      </View>
    );
  }

  const insurance = profile.data?.insurance;
  // The order Profile reads in: earnings and language, the documents, then the screen and the rest.
  const firstRows: SettingsItem[] = [
    {id: 'earnings', label: strings.tabs.earnings, icon: 'currency-inr', open: () => navigation.navigate('Tabs', {screen: 'Earnings'})},
    ...(RIDER_LANGUAGES.length > 1
      ? [{id: 'language', label: p.language, sub: strings.languages[language], icon: 'translate' as const, open: () => navigation.navigate('ChooseLanguage')}]
      : []),
  ];
  const rows: SettingsItem[] = [
    {id: 'screen', label: p.screenTitle, sub: p[theme], icon: 'theme', open: () => navigation.navigate('ScreenTheme')},
    {id: 'setup', label: p.setup, icon: 'bell-ring-outline', open: () => navigation.navigate('PhoneSetup')},
    {id: 'terms', label: p.terms, icon: 'document', open: () => navigation.navigate('Terms', {mode: 'view'})},
    {id: 'rules', label: p.rules, icon: 'book-open-variant', open: () => navigation.navigate('Rules')},
    ...(insurance
      ? [{id: 'insurance', label: p.insurance, sub: insurance.label, icon: 'shield-check-outline' as const, open: () => navigation.navigate('Insurance')}]
      : []),
    // What is under it, so the privacy notice and account deletion are seen from here.
    {id: 'data', label: p.dataTitle, sub: `${p.privacy} · ${p.deleteAccount}`, icon: 'account-outline', open: () => navigation.navigate('YourData')},
    {id: 'help', label: p.help, icon: 'phone-outline', open: () => navigation.navigate('Help')},
  ];

  return (
    <RiderScreen plain header={<RiderHeader title={p.title} chip={false} help />} testID="rider-profile">
      {me.data ? (
        <View style={styles.person}>
          {me.data.photoUrl ? (
            <Image source={{uri: me.data.photoUrl}} style={styles.avatar} accessibilityIgnoresInvertColors accessible={false} />
          ) : (
            <View style={styles.avatar} importantForAccessibility="no-hide-descendants">
              <Text style={styles.initials}>{initials(me.data.name)}</Text>
            </View>
          )}
          <View style={styles.grow}>
            <Text accessibilityRole="header" style={styles.name}>
              {me.data.name}
            </Text>
            {profile.data ? (
              <Text style={styles.small} testID="rider-profile-vehicle">
                {[profile.data.vehicle.label, profile.data.vehicle.regNumberMasked].filter(Boolean).join(' · ')}
              </Text>
            ) : null}
            <Text style={styles.small}>{me.data.phoneMasked}</Text>
          </View>
        </View>
      ) : null}
      <SettingsList items={firstRows} />
      {profile.data ? (
        <>
          {profile.data.documents.length ? (
            <>
              <Text accessibilityRole="header" style={styles.section}>
                {p.documents}
              </Text>
              <Card style={styles.list}>{documentsInOrder(profile.data.documents).map(documentRow)}</Card>
            </>
          ) : null}
          {profile.data.payoutAccountMasked ? (
            <>
              <Text accessibilityRole="header" style={styles.section}>
                {p.payoutAccount}
              </Text>
              <Card style={styles.account}>
                <Icon name="bank-outline" size={iconSize.lg} color={colors.textPrimary} surface={false} />
                <View style={styles.grow}>
                  <Text style={styles.docName}>{profile.data.payoutAccountMasked}</Text>
                  <Text style={styles.small}>{p.payoutChange}</Text>
                </View>
              </Card>
            </>
          ) : null}
        </>
      ) : profile.isError ? (
        <LoadFailed error={profile.error} onRetry={profile.refetch} />
      ) : (
        <CardsSkeleton cards={3} testID="rider-profile-loading" />
      )}
      <SettingsList items={rows} />
      <BottomAction label={p.signOut} variant="outline" size="compact" onPress={signOut} testID="rider-sign-out" />
    </RiderScreen>
  );
}

const styles = themedStyles(c => ({
  grow: {flex: 1},
  person: {flexDirection: 'row', alignItems: 'center', gap: spacing.md},
  avatar: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: borderWidth.standard,
    borderColor: c.border,
    backgroundColor: c.cream,
  },
  initials: {fontSize: typography.hero, fontFamily: font.bold, color: c.textPrimary},
  name: {fontSize: typography.heading, fontFamily: font.bold, color: c.textPrimary},
  small: {fontFamily: font.semibold, fontSize: typography.small, color: c.textSecondary},
  // Section names as drawn: small, bold and quiet, right above their list.
  section: {marginTop: spacing.xs, marginBottom: -spacing.xs, fontSize: typography.small, fontFamily: font.bold, color: c.textSecondary},
  list: {gap: 0, paddingVertical: 0},
  doc: {gap: spacing.xs, paddingVertical: 10},
  divider: {borderTopWidth: 1.5, borderTopColor: c.border},
  docTop: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  docIcon: {width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: c.borderInteractive},
  docName: {fontSize: 15, fontFamily: font.semibold, color: c.textPrimary},
  account: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  upload: {marginTop: spacing.xxs},
  problem: {gap: spacing.xxs},
  link: {alignSelf: 'flex-start', marginLeft: -spacing.xs},
}));
