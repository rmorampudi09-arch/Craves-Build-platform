import React from 'react';
import {ActivityIndicator, Alert, FlatList, Image, Pressable, StyleSheet, Switch, Text, View} from 'react-native';
import {useAdvancedFeature} from '../../core/advanced/advancedFeatures';
import {apiClient} from '../../core/http/apiClient';
import {borderWidth, colors, fontWeight, radius, spacing, touchTarget, typography} from '../../design/tokens';
import {formatPrice} from '../../shared/format/rupees';

const TASTE = '/api/v1/advanced/my-taste-data';
const RANK = '/api/v1/advanced/personalized/rank';
/** Owner's design (2 Nov 2026): send up to 20 nearby dishes, show the best 8 that have a reason. */
export const PICKS_SEND_MAX = 20;
export const PICKS_SHOW_MAX = 8;

export interface TasteConsent {
  personalization: boolean;
  productAnalytics: boolean;
}

export function parseTasteConsent(value: unknown): TasteConsent | null {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  return raw && typeof raw.personalization === 'boolean' && typeof raw.productAnalytics === 'boolean'
    ? {personalization: raw.personalization, productAnalytics: raw.productAnalytics}
    : null;
}

const REASONS = {
  ORDERED_DISH: 'You ordered it before',
  SAVED_DISH: 'You saved it',
  SAVED_KITCHEN: 'From a kitchen you saved',
  ORDERED_KITCHEN: 'From a kitchen you order from',
} as const;
type Reason = keyof typeof REASONS;

/** The dish ids the server picked for this person, best first, each with the one reason to show. Empty when it picked nothing. */
export function parsePicks(value: unknown): {menuItemId: string; reason: string}[] {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  // Without the person's consent the server sends the dishes back as they were, marked not personalized.
  if (!raw || raw.personalized !== true || !Array.isArray(raw.items)) {
    return [];
  }
  const picks: {menuItemId: string; reason: string}[] = [];
  for (const entry of raw.items) {
    const item = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : null;
    const reasons = Array.isArray(item?.reasons) ? item.reasons : [];
    const reason = (Object.keys(REASONS) as Reason[]).find(candidate => reasons.includes(candidate));
    if (item && typeof item.menuItemId === 'string' && reason) {
      picks.push({menuItemId: item.menuItemId, reason: REASONS[reason]});
    }
  }
  return picks.slice(0, PICKS_SHOW_MAX);
}

export const tasteDataApi = {
  async consent(): Promise<TasteConsent> {
    const parsed = parseTasteConsent((await apiClient.get<unknown>(`${TASTE}/consent`)).data);
    if (!parsed) throw new Error('TASTE_CONSENT_INVALID_RESPONSE');
    return parsed;
  },
  async setConsent(consent: TasteConsent): Promise<TasteConsent> {
    const parsed = parseTasteConsent((await apiClient.put<unknown>(`${TASTE}/consent`, consent)).data);
    if (!parsed) throw new Error('TASTE_CONSENT_INVALID_RESPONSE');
    return parsed;
  },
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
  async picks(dishes: readonly {id: string; kitchenId: string}[]): Promise<{menuItemId: string; reason: string}[]> {
    const items = dishes.slice(0, PICKS_SEND_MAX).map(dish => ({menuItemId: dish.id, kitchenId: dish.kitchenId}));
    return parsePicks((await apiClient.post<unknown>(RANK, {items})).data);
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
  "This deletes your lists, your group orders and your picks setting. Your orders, account and saved dishes stay. This can't be undone.";

/** How many parts of the full export the server could not read this time (its `missing` list). */
export function missingParts(data: unknown): number {
  const missing = data && typeof data === 'object' ? (data as {missing?: unknown}).missing : null;
  return Array.isArray(missing) ? missing.length : 0;
}

/**
 * "Your data" on Privacy & security: the Picks for you switch, a download of what the newer features hold about
 * the person, and deleting it. Shows only while the server offers it and the setting could be read.
 */
export function YourDataCard() {
  const on = useAdvancedFeature('taste-data');
  // The full copy (profile, addresses, orders, saved items) when the server offers it; else the newer features' data only.
  const fullExport = useAdvancedFeature('my-data');
  const [consent, setConsent] = React.useState<TasteConsent | null>(null);
  const [busy, setBusy] = React.useState<'picks' | 'download' | 'erase' | null>(null);
  const [message, setMessage] = React.useState<{text: string; error: boolean} | null>(null);

  React.useEffect(() => {
    if (!on) {
      return undefined;
    }
    let live = true;
    tasteDataApi.consent().then(
      loaded => live && setConsent(loaded),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [on]);

  if (!on || !consent) {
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
        <View style={styles.row}>
          <View style={styles.rowCopy}>
            <Text style={styles.rowTitle}>Picks for you</Text>
            <Text style={styles.rowSubtitle}>Show dishes on Home from what you saved and ordered</Text>
          </View>
          <Switch
            accessibilityLabel="Picks for you"
            disabled={busy !== null}
            onValueChange={personalization =>
              run(
                'picks',
                async () => {
                  setConsent(await tasteDataApi.setConsent({...consent, personalization}));
                  return null;
                },
                "That didn't save. Try again.",
              )
            }
            thumbColor={colors.white}
            trackColor={{false: colors.borderStrong, true: colors.success}}
            value={consent.personalization}
          />
        </View>
        <View style={styles.divider} />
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
              {fullExport ? 'Profile, addresses, orders and saved items, as a file' : 'Your lists, group orders and picks, as a file'}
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
                      setConsent(await tasteDataApi.consent());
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

export interface PickableDish {
  id: string;
  kitchenId: string;
  itemName: string;
  price: number;
  primaryImageUrl: string | null;
  kitchenName: string;
  kitchenDisplayName: string | null;
}

/**
 * "Picked for you" on Home: nearby dishes the server ranks from what the person saved and ordered, each with its
 * reason. Hidden when the person has not switched picks on, when nothing has a reason, or when the read fails.
 */
export function PickedForYouRow({
  dishes,
  focused,
  onOpenDish,
}: {
  dishes: readonly PickableDish[];
  /** Home is on screen: the picks are read again each time it comes back, so a changed setting shows at once. */
  focused: boolean;
  onOpenDish: (menuItemId: string) => void;
}) {
  const on = useAdvancedFeature('personalized');
  const [picks, setPicks] = React.useState<{menuItemId: string; reason: string}[]>([]);
  const sent = dishes.slice(0, PICKS_SEND_MAX);
  const key = sent.map(dish => dish.id).join(',');
  const sentRef = React.useRef(sent);
  sentRef.current = sent;

  React.useEffect(() => {
    if (!on || !focused || !key) {
      return undefined;
    }
    let live = true;
    tasteDataApi.picks(sentRef.current).then(
      loaded => live && setPicks(loaded),
      () => live && setPicks([]),
    );
    return () => {
      live = false;
    };
  }, [focused, key, on]);

  const cards = picks
    .map(pick => ({pick, dish: dishes.find(dish => dish.id === pick.menuItemId)}))
    .filter((card): card is {pick: {menuItemId: string; reason: string}; dish: PickableDish} => card.dish !== undefined);
  if (!on || !cards.length) {
    return null;
  }
  return (
    <View testID="picked-for-you">
      <View style={styles.pickHeader}>
        <Text accessibilityRole="header" style={styles.pickTitle}>Picked for you</Text>
        <Text style={styles.pickCaption}>From what you saved and ordered</Text>
      </View>
      <FlatList
        contentContainerStyle={styles.pickRow}
        data={cards}
        horizontal
        keyExtractor={card => card.dish.id}
        nestedScrollEnabled
        renderItem={({item: {pick, dish}}) => (
          <Pressable
            accessibilityHint="Opens the dish"
            accessibilityLabel={`${dish.itemName}, ${formatPrice(dish.price)}. ${pick.reason}`}
            accessibilityRole="button"
            onPress={() => onOpenDish(dish.id)}
            style={({pressed}) => [styles.pickCard, pressed && styles.pressed]}>
            <View style={styles.pickPhoto}>
              {dish.primaryImageUrl ? (
                <Image accessibilityIgnoresInvertColors source={{uri: dish.primaryImageUrl}} style={styles.fill} />
              ) : null}
              <View style={styles.reason}>
                <Text numberOfLines={1} style={styles.reasonText}>{pick.reason}</Text>
              </View>
            </View>
            <Text numberOfLines={1} style={styles.pickName}>{dish.itemName}</Text>
            <Text numberOfLines={1} style={styles.pickMeta}>
              {formatPrice(dish.price)} · {dish.kitchenDisplayName ?? dish.kitchenName}
            </Text>
          </Pressable>
        )}
        showsHorizontalScrollIndicator={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  pressed: {opacity: 0.7},
  fill: {width: '100%', height: '100%'},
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
  pickHeader: {minHeight: touchTarget.minimum, justifyContent: 'center', paddingHorizontal: spacing.md},
  pickTitle: {color: colors.espressoBrown, fontSize: typography.heading, fontWeight: fontWeight.bold},
  pickCaption: {color: colors.textSecondary, fontSize: typography.small},
  pickRow: {gap: spacing.sm, paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.md},
  pickCard: {width: 200, gap: 2},
  pickPhoto: {height: 134, marginBottom: spacing.xs, overflow: 'hidden', borderRadius: radius.lg, backgroundColor: colors.surfaceMuted},
  reason: {
    position: 'absolute',
    left: spacing.xs,
    right: spacing.xs,
    bottom: spacing.xs,
    alignSelf: 'flex-start',
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xxs,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(38,26,21,0.72)',
  },
  reasonText: {color: colors.white, fontSize: 13, fontWeight: fontWeight.semibold},
  pickName: {color: colors.espressoBrown, fontSize: typography.body, fontWeight: fontWeight.bold},
  pickMeta: {color: colors.textSecondary, fontSize: typography.small},
});
