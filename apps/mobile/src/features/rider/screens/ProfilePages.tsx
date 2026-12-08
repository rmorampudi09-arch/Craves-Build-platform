// Profile's own pages (round 9, as agreed with the owner): Language and Screen (Day or Night) each on a page of their own,
// the accident cover, and the rider's data with the privacy notice and account deletion. Profile itself keeps the rider's
// card, documents, payout account and one list of rows (SettingsList) that opens these.
import React from 'react';
import {Alert, Linking, Pressable, Share, Text, View} from 'react-native';
import {Icon, type IconName} from '../../../shared/components';
import {chooseRiderTheme, colors, font, iconSize, spacing, themedStyles, typography, useRiderTheme} from '../theme';
import {riderApi} from '../api/riderApi';
import {BottomAction} from '../components/BottomAction';
import {Segmented} from '../components/Choices';
import {RiderHeader} from '../components/RiderHeader';
import {CardsSkeleton} from '../components/StateCard';
import {Body, Card, RiderScreen, Value} from '../components/ui';
import {riderMessage} from '../domain/problem';
import {RIDER_ACCOUNT_DELETION_URL, RIDER_PRIVACY_URL} from '../riderConfig';
import {useProfile} from '../state/riderQueries';
import {RIDER_LANGUAGES, useStrings} from '../strings/StringsProvider';
import {LoadFailed} from './TripDetailScreen';

/** Android's share sheet carries about 1 MB: a larger copy goes through rider support. */
const SHARE_LIMIT = 400_000;

const openUrl = (url: string) => Linking.openURL(url).catch(() => undefined);

export interface SettingsItem {
  /** Names the row's testID: rider-open-<id>. */
  id: string;
  label: string;
  /** What is set now, on a quiet line under the label ("English", "Day"). */
  sub?: string;
  icon: IconName;
  open: () => void;
}

/** One framed list of rows, as prototype v15 draws Profile's: icon, words, chevron; each row is one button. */
export function SettingsList({items}: {items: SettingsItem[]}) {
  return (
    <Card style={styles.list}>
      {items.map((item, index) => (
        <Pressable
          key={item.id}
          accessibilityRole="button"
          onPress={item.open}
          style={({pressed}) => [styles.row, index > 0 && styles.divider, pressed && styles.pressed]}
          testID={`rider-open-${item.id}`}>
          <Icon name={item.icon} size={iconSize.lg} color={colors.textSecondary} surface={false} />
          <View style={styles.words}>
            <Text style={styles.label}>{item.label}</Text>
            {item.sub ? <Text style={styles.sub}>{item.sub}</Text> : null}
          </View>
          <Icon name="chevron-right" size={iconSize.lg} color={colors.textSecondary} surface={false} />
        </Pressable>
      ))}
    </Card>
  );
}

/** The app's language: one row each, in its own script; a tap switches the app at once. */
export function ChooseLanguageScreen() {
  const {strings, language, setLanguage} = useStrings();
  const p = strings.profile;
  return (
    <RiderScreen plain header={<RiderHeader title={p.language} back />} testID="rider-choose-language">
      <View accessibilityRole="radiogroup" accessibilityLabel={p.language}>
        <Card style={styles.list}>
          {RIDER_LANGUAGES.map((code, index) => {
            const chosen = code === language;
            return (
              <Pressable
                key={code}
                accessibilityRole="radio"
                accessibilityLabel={strings.languages[code]}
                accessibilityState={{checked: chosen}}
                onPress={() => setLanguage(code)}
                style={({pressed}) => [styles.row, index > 0 && styles.divider, pressed && styles.pressed]}
                testID={`rider-language-${code}`}>
                <Text style={[styles.label, styles.words]}>{strings.languages[code]}</Text>
                {chosen ? <Icon name="check" size={iconSize.lg} color={colors.textPrimary} surface={false} /> : null}
              </Pressable>
            );
          })}
        </Card>
      </View>
    </RiderScreen>
  );
}

/** Day or Night, as Profile chose it before: the choice stays on the phone. */
export function ScreenThemeScreen() {
  const p = useStrings().strings.profile;
  const theme = useRiderTheme();
  return (
    <RiderScreen plain header={<RiderHeader title={p.screenTitle} back />} testID="rider-screen-theme">
      <Segmented
        value={theme}
        options={[
          {value: 'day', label: p.day},
          {value: 'night', label: p.night},
        ]}
        onChange={chooseRiderTheme}
        label={p.screenTitle}
        testID="rider-theme"
      />
      <Text style={styles.note}>{p.screenNote}</Text>
    </RiderScreen>
  );
}

/** The accident cover Craves gives every rider: what it is, any claim, and the number to call for one. */
export function InsuranceScreen() {
  const p = useStrings().strings.profile;
  const profile = useProfile();
  const insurance = profile.data?.insurance;
  return (
    <RiderScreen plain header={<RiderHeader title={p.insurance} back />} testID="rider-insurance">
      {insurance ? (
        <Card>
          <Value>{insurance.label}</Value>
          {insurance.claimStatus ? <Body>{insurance.claimStatus}</Body> : null}
          <BottomAction
            label={p.claimCall}
            variant="outline"
            size="compact"
            leftIcon="phone-outline"
            onPress={() => openUrl(`tel:${insurance.claimPhone}`)}
            style={styles.action}
            testID="rider-claim-call"
          />
        </Card>
      ) : profile.isError ? (
        <LoadFailed error={profile.error} onRetry={profile.refetch} />
      ) : profile.data ? null : (
        <CardsSkeleton cards={1} testID="rider-insurance-loading" />
      )}
    </RiderScreen>
  );
}

/** A copy of everything Craves keeps about the rider, the privacy notice, and how to delete the account. */
export function YourDataScreen() {
  const {strings, language} = useStrings();
  const p = strings.profile;

  /** Phase 4: the rider's copy of their data, shared as text from the phone's share sheet. */
  async function shareData() {
    try {
      const text = JSON.stringify(await riderApi.getMyData(), null, 1);
      if (text.length > SHARE_LIMIT) {
        Alert.alert(p.dataTooLarge);
        return;
      }
      await Share.share({title: p.dataTitle, message: text});
    } catch (error) {
      Alert.alert(riderMessage(error, strings, language));
    }
  }

  return (
    <RiderScreen plain header={<RiderHeader title={p.dataTitle} back />} testID="rider-your-data">
      <Card>
        <Body>{p.dataBody}</Body>
        <BottomAction label={p.dataShare} variant="outline" size="compact" onPress={shareData} style={styles.action} testID="rider-share-data" />
      </Card>
      <SettingsList
        items={[
          {id: 'privacy', label: p.privacy, icon: 'lock-outline', open: () => openUrl(RIDER_PRIVACY_URL)},
          {id: 'delete-account', label: p.deleteAccount, icon: 'trash', open: () => openUrl(RIDER_ACCOUNT_DELETION_URL)},
        ]}
      />
    </RiderScreen>
  );
}

const styles = themedStyles(c => ({
  list: {padding: 0, gap: 0, overflow: 'hidden'},
  row: {minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: 14, paddingVertical: 10},
  divider: {borderTopWidth: 1.5, borderTopColor: c.border},
  pressed: {backgroundColor: c.muted},
  words: {flex: 1, gap: 2},
  label: {fontFamily: font.semibold, fontSize: 15, color: c.textPrimary},
  sub: {fontFamily: font.semibold, fontSize: typography.small, color: c.textSecondary},
  note: {fontFamily: font.regular, fontSize: typography.body, color: c.textSecondary},
  action: {marginTop: spacing.xxs},
}));
