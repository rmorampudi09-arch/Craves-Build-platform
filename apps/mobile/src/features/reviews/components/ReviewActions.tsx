import React, {useState} from 'react';
import {Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import MaterialDesignIcons from '@react-native-vector-icons/material-design-icons';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useAppSelector} from '../../../app/store/hooks';
import {toAppApiError} from '../../../core/http/apiError';
import {borderWidth, colors, fontWeight, iconSize, radius, spacing, typography} from '../../../design/tokens';
import {Button} from '../../../shared/components/Button';
import {SheetModal} from '../../../shared/components/SheetModal';
import {CUSTOMER_REVIEW_EXTRAS_AVAILABLE, customerReviewsApi} from '../api/customerReviewsApi';

/** The server takes any code of this shape; these five are the ones Craves staff read (owner's design, 6 Dec 2026). */
export const REVIEW_REPORT_REASONS = [
  {code: 'OFF_TOPIC', label: 'It is not about this kitchen'},
  {code: 'ABUSIVE', label: 'Abusive or hateful words'},
  {code: 'SPAM', label: 'Spam or advertising'},
  {code: 'FALSE_INFORMATION', label: 'False information'},
  {code: 'OTHER', label: 'Something else'},
] as const;
const DETAIL_LIMIT = 1000;

function failureText(failure: unknown, fallback: string): string {
  const error = toAppApiError(failure);
  // 409: the server's own reason (your own review, already reported).
  return (error.status === 409 && error.backendMessage) || fallback;
}

/**
 * Helpful and Report under a published review. The public review carries only the count, so the button
 * shows "marked" from the moment the server confirms this person's tap, not after a reload.
 */
export function ReviewActions({reviewId, helpfulCount}: {reviewId: string; helpfulCount: number}) {
  const signedIn = useAppSelector(state => Boolean(state.auth.identity?.id));
  const insets = useSafeAreaInsets();
  const [helpful, setHelpful] = useState({marked: false, count: helpfulCount});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [reporting, setReporting] = useState(false);
  const [reported, setReported] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const [detail, setDetail] = useState('');
  const [reportError, setReportError] = useState('');

  if (!CUSTOMER_REVIEW_EXTRAS_AVAILABLE || !signedIn) return null;

  async function toggleHelpful() {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      const saved = helpful.marked
        ? await customerReviewsApi.removeHelpful(reviewId)
        : await customerReviewsApi.markHelpful(reviewId);
      setHelpful({marked: saved.helpfulByCaller, count: saved.helpfulCount});
    } catch (failure) {
      setMessage(failureText(failure, 'That could not be saved. Try again.'));
    } finally {
      setBusy(false);
    }
  }
  async function sendReport() {
    if (!reason || busy) return;
    setBusy(true);
    setReportError('');
    try {
      await customerReviewsApi.report(reviewId, {reasonCode: reason, detail: detail.trim() || null});
      setReporting(false);
      setReported(true);
      setMessage('Report sent. Craves will check this review.');
    } catch (failure) {
      setReportError(failureText(failure, 'The report could not be sent. Try again.'));
    } finally {
      setBusy(false);
    }
  }
  const closeReport = () => {
    if (!busy) setReporting(false);
  };

  const helpfulColor = helpful.marked ? colors.flameRedAccessible : colors.textSecondary;
  const helpfulLabel = helpful.count > 0 ? `Helpful · ${helpful.count}` : 'Helpful';
  return (
    <>
      <View style={styles.row}>
        <Pressable
          accessibilityLabel={helpfulLabel}
          accessibilityRole="button"
          accessibilityState={{selected: helpful.marked, busy}}
          disabled={busy}
          hitSlop={spacing.xxs}
          onPress={() => { toggleHelpful().catch(() => undefined); }}
          style={({pressed}) => [styles.action, pressed && styles.pressed]}>
          <MaterialDesignIcons color={helpfulColor} name={helpful.marked ? 'thumb-up' : 'thumb-up-outline'} size={iconSize.sm} />
          <Text style={[styles.actionText, {color: helpfulColor}]}>{helpfulLabel}</Text>
        </Pressable>
        <Pressable
          accessibilityLabel={reported ? 'Reported' : 'Report'}
          accessibilityRole="button"
          accessibilityState={{disabled: reported}}
          disabled={reported || busy}
          hitSlop={spacing.xxs}
          onPress={() => {
            setReportError('');
            setReporting(true);
          }}
          style={({pressed}) => [styles.action, pressed && styles.pressed]}>
          <MaterialDesignIcons color={colors.textSecondary} name={reported ? 'flag' : 'flag-outline'} size={iconSize.sm} />
          <Text style={styles.actionText}>{reported ? 'Reported' : 'Report'}</Text>
        </Pressable>
      </View>
      {message ? <Text accessibilityLiveRegion="polite" style={styles.message}>{message}</Text> : null}

      <SheetModal onRequestClose={closeReport} visible={reporting}>
        <View
          accessibilityViewIsModal
          onAccessibilityEscape={closeReport}
          style={[styles.sheet, {paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.xs}]}>
          <View style={styles.grab} />
          <Text accessibilityRole="header" style={styles.sheetTitle}>Report this review</Text>
          <Text style={styles.sheetText}>Tell Craves what is wrong with it. One report for each review.</Text>
          <View accessibilityRole="radiogroup" style={styles.group}>
            {REVIEW_REPORT_REASONS.map((item, index) => (
              <Pressable
                key={item.code}
                accessibilityLabel={item.label}
                accessibilityRole="radio"
                accessibilityState={{checked: reason === item.code}}
                onPress={() => setReason(item.code)}
                style={({pressed}) => [styles.reason, index > 0 && styles.reasonDivider, pressed && styles.pressed]}>
                <Text style={styles.reasonText}>{item.label}</Text>
                <View style={[styles.radio, reason === item.code && styles.radioOn]} />
              </Pressable>
            ))}
          </View>
          <View>
            <Text style={styles.label}>Add details <Text style={styles.optional}>(optional)</Text></Text>
            <TextInput
              accessibilityLabel="Add details, optional"
              editable={!busy}
              maxLength={DETAIL_LIMIT}
              multiline
              onChangeText={setDetail}
              placeholder="What should Craves know?"
              placeholderTextColor={colors.placeholder}
              style={styles.input}
              value={detail}
            />
            <Text style={styles.counter}>{detail.length} / {DETAIL_LIMIT}</Text>
          </View>
          {reportError ? <Text accessibilityRole="alert" style={styles.error}>{reportError}</Text> : null}
          <Button
            disabled={!reason || busy}
            label={busy ? 'Sending…' : 'Send report'}
            loading={busy}
            onPress={() => { sendReport().catch(() => undefined); }}
          />
        </View>
      </SheetModal>
    </>
  );
}

const styles = StyleSheet.create({
  pressed: {opacity: 0.6},
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: spacing.xs,
    marginBottom: -spacing.sm,
    borderTopWidth: borderWidth.standard,
    borderTopColor: colors.surfaceMuted,
  },
  action: {minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.xxs},
  actionText: {color: colors.textSecondary, fontSize: typography.small, fontWeight: fontWeight.semibold},
  message: {marginTop: spacing.sm, color: colors.textSecondary, fontSize: 13, lineHeight: 18},
  sheet: {
    gap: spacing.sm,
    paddingTop: spacing.xs,
    paddingHorizontal: spacing.md,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    backgroundColor: colors.white,
  },
  grab: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    marginBottom: spacing.xxs,
    borderRadius: 2,
    backgroundColor: colors.border,
  },
  sheetTitle: {color: colors.textPrimary, fontSize: typography.heading, fontWeight: fontWeight.bold},
  sheetText: {color: colors.textSecondary, fontSize: typography.small, lineHeight: 20},
  group: {borderWidth: borderWidth.standard, borderColor: colors.border, borderRadius: radius.md, overflow: 'hidden'},
  reason: {minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md},
  reasonDivider: {borderTopWidth: borderWidth.standard, borderTopColor: colors.border},
  reasonText: {flex: 1, color: colors.textPrimary, fontSize: typography.body},
  radio: {width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: colors.borderStrong},
  radioOn: {borderWidth: 7, borderColor: colors.flameRedAccessible},
  label: {marginBottom: spacing.xs, color: colors.textPrimary, fontSize: 16, fontWeight: fontWeight.semibold},
  optional: {color: colors.textSecondary, fontWeight: fontWeight.regular},
  input: {
    minHeight: 80,
    maxHeight: 140,
    padding: spacing.sm,
    borderWidth: borderWidth.standard,
    borderColor: colors.border,
    borderRadius: radius.md,
    color: colors.textPrimary,
    fontSize: typography.body,
    textAlignVertical: 'top',
  },
  counter: {marginTop: spacing.xxs, color: colors.textSecondary, fontSize: 13, textAlign: 'right'},
  error: {color: colors.error, fontSize: typography.small},
});
