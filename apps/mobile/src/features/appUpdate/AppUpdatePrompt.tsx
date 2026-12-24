import React from 'react';
import {AppState, Linking, NativeModules, StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {colors, fontWeight, radius, spacing, typography} from '../../design/tokens';
import {Button} from '../../shared/components/Button';
import {SheetModal} from '../../shared/components/SheetModal';

interface CravesAppUpdateNativeModule {
  isAvailable: () => Promise<boolean>;
  start: () => Promise<boolean>;
}

/** Coming back after this long counts as opening the app again. Short trips (a UPI app, a call) never do. */
const REOPEN_AFTER_MS = 30 * 60 * 1000;
const STORE_PAGE = 'details?id=com.cravesapp';

const openStorePage = () =>
  Linking.openURL(`market://${STORE_PAGE}`)
    .catch(() => Linking.openURL(`https://play.google.com/store/apps/${STORE_PAGE}`))
    .catch(() => undefined);

/**
 * "Update available", shown when the app is opened while Google Play has a newer version.
 * Android only: the native module is missing on iOS, so nothing shows there.
 */
export function AppUpdatePrompt() {
  const insets = useSafeAreaInsets();
  const [open, setOpen] = React.useState(false);

  React.useEffect(() => {
    const native = NativeModules.CravesAppUpdate as CravesAppUpdateNativeModule | undefined;
    if (!native) return undefined;
    let mounted = true;
    let leftAt: number | null = null;
    const check = () => {
      native.isAvailable().then(available => mounted && setOpen(available), () => undefined);
    };
    check();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'background') {
        leftAt = Date.now();
      } else if (state === 'active' && leftAt !== null) {
        if (Date.now() - leftAt >= REOPEN_AFTER_MS) check();
        leftAt = null;
      }
    });
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  const later = () => setOpen(false);
  const update = () => {
    setOpen(false);
    (NativeModules.CravesAppUpdate as CravesAppUpdateNativeModule)
      .start()
      .then(handled => (handled ? undefined : openStorePage()), openStorePage);
  };

  return (
    <SheetModal onRequestClose={later} scrimLabel="Later" visible={open}>
      <View
        accessibilityViewIsModal
        onAccessibilityEscape={later}
        style={[styles.sheet, {paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.xs}]}>
        <View style={styles.grab} />
        <Text accessibilityRole="header" style={styles.title}>Update available</Text>
        <Text style={styles.body}>A new version of Craves is ready on Google Play. Update to get the latest fixes and features.</Text>
        <Button label="Update" onPress={update} />
        <Button label="Later" onPress={later} variant="ghost" />
      </View>
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  sheet: {
    gap: spacing.sm,
    paddingTop: spacing.xs,
    paddingHorizontal: spacing.md,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    backgroundColor: colors.white,
  },
  grab: {alignSelf: 'center', width: 40, height: 4, marginBottom: spacing.xxs, borderRadius: 2, backgroundColor: colors.border},
  title: {color: colors.textPrimary, fontSize: typography.heading, fontWeight: fontWeight.bold},
  body: {color: colors.textSecondary, fontSize: typography.small, lineHeight: 20},
});
