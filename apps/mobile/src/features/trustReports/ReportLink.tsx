import React from 'react';
import {Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import MaterialDesignIcons from '@react-native-vector-icons/material-design-icons';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useAppSelector} from '../../app/store/hooks';
import {useAdvancedFeature} from '../../core/advanced/advancedFeatures';
import {apiClient} from '../../core/http/apiClient';
import {toAppApiError} from '../../core/http/apiError';
import {borderWidth, colors, fontWeight, iconSize, radius, spacing, touchTarget, typography} from '../../design/tokens';
import {Button} from '../../shared/components/Button';
import {SheetModal} from '../../shared/components/SheetModal';

/** The reasons the server knows (`NewTrustReport.reason`), in the order of the owner's design. */
export const REPORT_REASONS = [
  {code: 'FOOD_SAFETY', label: 'Food safety'},
  {code: 'HYGIENE', label: 'Hygiene'},
  {code: 'WRONG_LABEL', label: 'Wrong label'},
  {code: 'MISLEADING', label: 'Misleading'},
  {code: 'ABUSE', label: 'Abuse'},
  {code: 'FRAUD', label: 'Fraud'},
  {code: 'SPAM', label: 'Spam'},
  {code: 'OTHER', label: 'Other'},
] as const;
export const REPORT_DETAILS_LIMIT = 1000;

export const trustReportsApi = {
  async send(report: {targetType: 'KITCHEN' | 'DISH'; targetId: string; reason: string; details: string}): Promise<void> {
    await apiClient.post('/api/v1/advanced/trust/reports', {...report, details: report.details.trim()});
  },
};

/**
 * "Report this dish" / "Report this kitchen": a quiet link that opens a sheet with what is wrong and the details.
 * Craves staff read the reports; the chef is not shown them. Shown to signed-in people while the server offers it.
 */
export function ReportLink({targetType, targetId, name}: {targetType: 'KITCHEN' | 'DISH'; targetId: string; name: string}) {
  const on = useAdvancedFeature('trust');
  const signedIn = useAppSelector(state => Boolean(state.auth?.identity?.id));
  const insets = useSafeAreaInsets();
  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState<string | null>(null);
  const [details, setDetails] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [sent, setSent] = React.useState(false);

  if (!on || !signedIn) {
    return null;
  }
  const what = targetType === 'DISH' ? 'dish' : 'kitchen';
  const ready = reason !== null && details.trim().length > 0 && !busy;
  const close = () => {
    if (!busy) setOpen(false);
  };
  const send = () => {
    if (!ready || !reason) {
      return;
    }
    setBusy(true);
    setError('');
    trustReportsApi
      .send({targetType, targetId, reason, details})
      .then(() => {
        setOpen(false);
        setSent(true);
      })
      .catch(failure => {
        const problem = toAppApiError(failure);
        // 409: already reported, or too many reports today, in the server's own words.
        setError((problem.status === 409 && problem.backendMessage) || 'The report could not be sent. Try again.');
      })
      .finally(() => setBusy(false));
  };

  return (
    <>
      {sent ? (
        <Text accessibilityLiveRegion="polite" style={styles.sent}>Report sent. Craves staff will look at it.</Text>
      ) : (
        <Pressable
          accessibilityLabel={`Report this ${what}`}
          accessibilityRole="button"
          onPress={() => {
            setError('');
            setOpen(true);
          }}
          style={({pressed}) => [styles.link, pressed && styles.pressed]}>
          <MaterialDesignIcons color={colors.textSecondary} name="flag-outline" size={iconSize.xs} />
          <Text style={styles.linkText}>Report this {what}</Text>
        </Pressable>
      )}

      <SheetModal onRequestClose={close} visible={open}>
        <View
          accessibilityViewIsModal
          onAccessibilityEscape={close}
          style={[styles.sheet, {paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.xs}]}>
          <View style={styles.grab} />
          <Text accessibilityRole="header" numberOfLines={2} style={styles.title}>Report {name}</Text>
          <Text style={styles.muted}>Craves staff look at every report. The chef doesn’t see who reported.</Text>
          <Text style={styles.label}>What’s wrong?</Text>
          <View accessibilityRole="radiogroup" style={styles.chips}>
            {REPORT_REASONS.map(item => {
              const checked = item.code === reason;
              return (
                <Pressable
                  key={item.code}
                  accessibilityLabel={item.label}
                  accessibilityRole="radio"
                  accessibilityState={{checked}}
                  onPress={() => setReason(item.code)}
                  style={[styles.chip, checked && styles.chipOn]}>
                  <Text style={[styles.chipText, checked && styles.chipTextOn]}>{item.label}</Text>
                </Pressable>
              );
            })}
          </View>
          <View>
            <Text style={styles.label}>Tell Craves more</Text>
            <TextInput
              accessibilityLabel="Tell Craves more"
              editable={!busy}
              maxLength={REPORT_DETAILS_LIMIT}
              multiline
              onChangeText={setDetails}
              placeholder="What happened?"
              placeholderTextColor={colors.placeholder}
              style={styles.input}
              value={details}
            />
            <Text style={styles.counter}>{details.length} / {REPORT_DETAILS_LIMIT}</Text>
          </View>
          {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
          <Button disabled={!ready} label={busy ? 'Sending…' : 'Send report'} loading={busy} onPress={send} />
        </View>
      </SheetModal>
    </>
  );
}

const styles = StyleSheet.create({
  pressed: {opacity: 0.6},
  link: {minHeight: touchTarget.minimum, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: spacing.xxs, marginTop: spacing.xs},
  linkText: {color: colors.textSecondary, fontSize: 13, fontWeight: fontWeight.semibold},
  sent: {marginTop: spacing.sm, color: colors.successText, fontSize: 13, fontWeight: fontWeight.semibold},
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
  muted: {color: colors.textSecondary, fontSize: typography.small, lineHeight: 20},
  label: {marginBottom: spacing.xs, color: colors.textPrimary, fontSize: 16, fontWeight: fontWeight.semibold},
  chips: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: -spacing.xs},
  chip: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    borderWidth: borderWidth.standard,
    borderColor: colors.borderStrong,
    backgroundColor: colors.white,
  },
  chipOn: {borderColor: colors.flameRedAccessible, backgroundColor: colors.errorSoft},
  chipText: {color: colors.textPrimary, fontSize: typography.small, fontWeight: fontWeight.semibold},
  chipTextOn: {color: colors.flameRedAccessible},
  input: {
    minHeight: 96,
    maxHeight: 150,
    padding: spacing.sm,
    borderWidth: borderWidth.standard,
    borderColor: colors.border,
    borderRadius: radius.md,
    color: colors.textPrimary,
    fontSize: typography.small,
    textAlignVertical: 'top',
  },
  counter: {marginTop: spacing.xxs, color: colors.textSecondary, fontSize: 13, textAlign: 'right'},
  error: {color: colors.error, fontSize: typography.small},
});
