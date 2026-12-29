import React from 'react';
import {AppState, Linking, Pressable, StyleSheet, Switch, Text, View} from 'react-native';
import {colors, fontWeight, spacing, typography} from '../../../design/tokens';
import {isChannelEnabled, notificationPreferencesApi} from '../../chefPreferences/api/notificationPreferencesApi';
import {phoneAllowsNotices} from './pushNotices';

/** The customer's switch for notices on the phone. Android's own switch comes first: with that one off this one cannot help. */
export function PushNoticesRow() {
  const [on, setOn] = React.useState<boolean | null>(null);
  const [allowed, setAllowed] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    let active = true;
    const readPhone = () => {
      phoneAllowsNotices().then(
        value => active && setAllowed(value),
        () => undefined,
      );
    };
    readPhone();
    notificationPreferencesApi.list().then(
      saved => active && setOn(isChannelEnabled(saved, 'PUSH')),
      () => active && setFailed(true),
    );
    // Back from Android's settings.
    const subscription = AppState.addEventListener('change', state => state === 'active' && readPhone());
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  const change = (next: boolean) => {
    setBusy(true);
    setFailed(false);
    notificationPreferencesApi
      .set('PUSH', next)
      .then(saved => setOn(saved.enabled), () => setFailed(true))
      .finally(() => setBusy(false));
  };

  return (
    <View style={styles.row}>
      <View style={styles.copy}>
        <Text style={styles.title}>Push notifications</Text>
        <Text style={styles.subtitle}>
          {failed ? "That didn't work. Check your connection and try again." : 'Order and meal plan news on this phone'}
        </Text>
        {allowed ? null : (
          <Pressable accessibilityRole="button" hitSlop={spacing.sm} onPress={() => Linking.openSettings()}>
            <Text style={styles.link}>{'Off in your phone’s settings. Open settings'}</Text>
          </Pressable>
        )}
      </View>
      <Switch
        accessibilityLabel="Push notifications"
        disabled={busy || on === null}
        onValueChange={change}
        thumbColor={colors.white}
        trackColor={{false: colors.borderStrong, true: colors.success}}
        value={on === true}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 72,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  copy: {minWidth: 0, flex: 1},
  title: {color: colors.espressoBrown, fontSize: typography.body, fontWeight: fontWeight.semibold},
  subtitle: {marginTop: 3, color: colors.textSecondary, fontSize: typography.small},
  link: {marginTop: spacing.xxs, color: colors.flameRedAccessible, fontSize: typography.small, fontWeight: fontWeight.semibold},
});
