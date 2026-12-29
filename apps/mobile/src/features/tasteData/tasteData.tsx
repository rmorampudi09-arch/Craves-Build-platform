import React from 'react';
import {ActivityIndicator, Alert, Pressable, StyleSheet, Text, View} from 'react-native';
import {useAdvancedFeature} from '../../core/advanced/advancedFeatures';
import {apiClient} from '../../core/http/apiClient';
import {borderWidth, colors, fontWeight, radius, spacing, typography} from '../../design/tokens';

const TASTE = '/api/v1/advanced/my-taste-data';

export const tasteDataApi = {
  /** Everything the newer features hold about the person, as the server sends it. */
  async exportData(): Promise<unknown> {
    return (await apiClient.get<unknown>(`${TASTE}/export`)).data;
  },
  /** One file with what Craves keeps about the person: profile, addresses, orders, saved items and the newer features' data. */
  async exportEverything(): Promise<unknown> {
    return (await apiClient.get<unknown>('/api/v1/advanced/my-data/export')).data;
  },
  async erase(): Promise<void> {
    await apiClient.delete(TASTE, {headers: {'X-Confirm-Erase': 'ERASE'}});
  },
};

/** Saves the export as a file in the app's cache and opens the phone's share sheet (save to Files, send). */
async function shareExport(data: unknown, now = new Date()): Promise<void> {
  const {File, Paths}: typeof import('expo-file-system') = require('expo-file-system');
  const Sharing: typeof import('expo-sharing') = require('expo-sharing');
  const folder = Paths.cache.uri;
  const month = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'][now.getMonth()];
  const file = new File(`${folder}${folder.endsWith('/') ? '' : '/'}craves-my-data-${now.getDate()}-${month}.json`);
  file.create({overwrite: true});
  file.write(JSON.stringify(data, null, 2));
  await Sharing.shareAsync(file.uri, {mimeType: 'application/json', dialogTitle: 'Your Craves data'});
}

export const ERASE_CONFIRM =
  "This deletes your lists, your group orders and your taste settings. Your orders, account and saved dishes stay. This can't be undone.";

/** How many parts of the full export the server could not read this time (its `missing` list). */
export function missingParts(data: unknown): number {
  const missing = data && typeof data === 'object' ? (data as {missing?: unknown}).missing : null;
  return Array.isArray(missing) ? missing.length : 0;
}

/**
 * "Your data" on Privacy & security: a download of what Craves holds about the person, and deleting what the newer
 * features keep. Shows only while the server offers it.
 */
export function YourDataCard() {
  const on = useAdvancedFeature('taste-data');
  // The full copy (profile, addresses, orders, saved items) when the server offers it; else the newer features' data only.
  const fullExport = useAdvancedFeature('my-data');
  const [busy, setBusy] = React.useState<'download' | 'erase' | null>(null);
  const [message, setMessage] = React.useState<{text: string; error: boolean} | null>(null);

  if (!on) {
    return null;
  }
  /** `action` answers what to say when done, `{warning}` for a result with a gap, or null for nothing. */
  const run = (kind: NonNullable<typeof busy>, action: () => Promise<string | {warning: string} | null>, failed: string) => {
    if (busy) {
      return;
    }
    setBusy(kind);
    setMessage(null);
    action()
      .then(done => done && setMessage(typeof done === 'string' ? {text: done, error: false} : {text: done.warning, error: true}))
      .catch(() => setMessage({text: failed, error: true}))
      .finally(() => setBusy(null));
  };

  return (
    <>
      <Text accessibilityRole="header" style={styles.sectionLabel}>Your data</Text>
      <View style={styles.card}>
        <Pressable
          accessibilityHint="Makes a file you can save or send"
          accessibilityLabel="Download my data"
          accessibilityRole="button"
          disabled={busy !== null}
          onPress={() =>
            run(
              'download',
              async () => {
                const data = fullExport ? await tasteDataApi.exportEverything() : await tasteDataApi.exportData();
                await shareExport(data);
                const missing = fullExport ? missingParts(data) : 0;
                return missing
                  ? {warning: `${missing === 1 ? 'One part' : `${missing} parts`} of your data could not be read this time. Try again later for a full copy.`}
                  : null;
              },
              'Your data could not be downloaded. Try again.',
            )
          }
          style={({pressed}) => [styles.row, pressed && styles.pressed]}>
          <View style={styles.rowCopy}>
            <Text style={styles.rowTitle}>Download my data</Text>
            <Text style={styles.rowSubtitle}>
              {fullExport ? 'Profile, addresses, orders and saved items, as a file' : 'Your lists and group orders, as a file'}
            </Text>
          </View>
          {busy === 'download' ? <ActivityIndicator color={colors.flameRed} /> : null}
        </Pressable>
        <View style={styles.divider} />
        <Pressable
          accessibilityLabel="Delete my taste data"
          accessibilityRole="button"
          disabled={busy !== null}
          onPress={() =>
            Alert.alert('Delete my taste data?', ERASE_CONFIRM, [
              {text: 'Keep', style: 'cancel'},
              {
                text: 'Delete',
                style: 'destructive',
                onPress: () =>
                  run(
                    'erase',
                    async () => {
                      await tasteDataApi.erase();
                      return 'Your taste data is deleted.';
                    },
                    "Your taste data wasn't deleted. Try again.",
                  ),
              },
            ])
          }
          style={({pressed}) => [styles.row, pressed && styles.pressed]}>
          <View style={styles.rowCopy}>
            <Text style={[styles.rowTitle, styles.danger]}>Delete my taste data</Text>
            <Text style={styles.rowSubtitle}>Your orders, account and saved dishes stay</Text>
          </View>
          {busy === 'erase' ? <ActivityIndicator color={colors.flameRed} /> : null}
        </Pressable>
      </View>
      {message ? (
        <Text accessibilityLiveRegion="polite" style={message.error ? styles.error : styles.done}>{message.text}</Text>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  pressed: {opacity: 0.7},
  sectionLabel: {color: colors.textSecondary, fontSize: typography.tiny, fontWeight: fontWeight.semibold, textTransform: 'uppercase'},
  card: {borderRadius: radius.lg, borderWidth: borderWidth.standard, borderColor: colors.border, backgroundColor: colors.white},
  row: {minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm},
  rowCopy: {flex: 1, minWidth: 0, gap: 2},
  rowTitle: {color: colors.espressoBrown, fontSize: typography.body, fontWeight: fontWeight.semibold},
  rowSubtitle: {color: colors.textSecondary, fontSize: typography.small},
  danger: {color: colors.error},
  divider: {height: borderWidth.standard, marginLeft: spacing.md, backgroundColor: colors.border},
  error: {color: colors.error, fontSize: typography.small},
  done: {color: colors.successText, fontSize: typography.small, fontWeight: fontWeight.semibold},
});
