import React, {useState} from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {AppApiError} from '../../../core/http/apiError';
import {colors, fontWeight, iconSize, radius, spacing, touchTarget, typography} from '../../../design/tokens';
import {Button} from '../../../shared/components/Button';
import {Icon} from '../../../shared/components/Icon';
import {
  COUPON_CODE_PATTERN,
  discountLine,
  groupCoupons,
  lockedReasonText,
  normalizeCouponCode,
  payWays,
  paymentWords,
  rupees,
  savingText,
  termsLine,
  whenTakenOff,
  type CartCoupon,
  type CartCoupons,
} from '../domain/couponModel';
import {usePageMargin, wideLayout} from '../../../shared/components/WideLayout';

interface Props {
  visible: boolean;
  coupons: CartCoupons | null;
  applied: CartCoupon | null;
  onClose: () => void;
  onPick: (coupon: CartCoupon) => void;
  onRemove: () => void;
  tryCode: (code: string) => Promise<CartCoupons>;
}

/** "Apply coupon": type a code, or pick from what works, what needs more, and what can't be used. */
export function CouponsScreen({visible, coupons, applied, onClose, onPick, onRemove, tryCode}: Props) {
  const insets = useSafeAreaInsets();
  const pageMargin = usePageMargin();
  const [typed, setTyped] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [details, setDetails] = useState<CartCoupon | null>(null);
  const groups = groupCoupons(coupons);

  const close = () => {
    setTyped('');
    setCodeError(null);
    setDetails(null);
    onClose();
  };

  const applyTyped = async () => {
    const code = normalizeCouponCode(typed);
    if (!COUPON_CODE_PATTERN.test(code)) {
      setCodeError('A coupon code is 4 to 20 letters or digits.');
      return;
    }
    setChecking(true);
    setCodeError(null);
    try {
      const result = await tryCode(code);
      const found = result.offers.find(coupon => coupon.offer.code === code);
      if (!found) setCodeError(`${code} is not a Craves coupon. Check the spelling.`);
      else if (found.state === 'APPLICABLE') {
        setTyped('');
        onPick(found);
      } else if (found.state === 'ADD_MORE') {
        setCodeError(`Add ${rupees(found.addMorePaise)} more to use ${code}.`);
      } else setCodeError(`${code}: ${lockedReasonText(found)}.`);
    } catch (error) {
      setCodeError(
        error instanceof AppApiError && (error.code === 'PROMO_CODE_UNKNOWN' || error.status === 404)
          ? `${code} is not a Craves coupon. Check the spelling.`
          : 'Coupons could not be checked. Try again.',
      );
    } finally {
      setChecking(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={close}>
      <View style={[styles.screen, {paddingTop: insets.top, paddingHorizontal: pageMargin}]}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={close} style={styles.back}>
            <Icon name="arrow-left" size={iconSize.md} color={colors.espressoBrown} surface={false} />
          </Pressable>
          <View style={styles.headerCopy}>
            <Text style={styles.headerTitle}>Apply coupon</Text>
            <Text style={styles.headerSub}>
              {coupons?.subtotalPaise ? `Your order: ${rupees(coupons.subtotalPaise)} · ` : ''}one coupon per order
            </Text>
          </View>
        </View>

        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.content, {paddingBottom: insets.bottom + spacing.xl}]}>
          <View style={styles.codeRow}>
            <TextInput
              accessibilityLabel="Coupon code"
              value={typed}
              onChangeText={value => {
                setTyped(value.toUpperCase());
                setCodeError(null);
              }}
              placeholder="Type a coupon code"
              placeholderTextColor={colors.textSecondary}
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={24}
              returnKeyType="done"
              onSubmitEditing={applyTyped}
              style={[styles.input, codeError ? styles.inputError : null]}
            />
            <Pressable
              accessibilityRole="button"
              disabled={checking || typed.trim().length === 0}
              onPress={applyTyped}
              style={[styles.applyTyped, (checking || !typed.trim()) && styles.disabled]}>
              {checking ? <ActivityIndicator color={colors.white} /> : <Text style={styles.applyTypedText}>Apply</Text>}
            </Pressable>
          </View>
          {codeError ? (
            <Text accessibilityRole="alert" style={styles.codeError}>{codeError}</Text>
          ) : null}

          {groups.best.length > 0 ? <Text style={styles.label}>BEST FOR THIS ORDER</Text> : null}
          {groups.best.map(coupon => {
            const on = applied?.offer.id === coupon.offer.id;
            return (
              <View key={coupon.offer.id} style={[styles.card, on && styles.cardOn]}>
                <View style={styles.cardTop}>
                  <Text style={styles.cardTitle}>{coupon.offer.title}</Text>
                  {on ? (
                    <Pressable accessibilityRole="button" onPress={onRemove} style={styles.smallButton}>
                      <Text style={styles.removeText}>Remove</Text>
                    </Pressable>
                  ) : (
                    <Pressable accessibilityRole="button" onPress={() => onPick(coupon)} style={styles.pickButton}>
                      <Text style={styles.pickText}>Apply</Text>
                    </Pressable>
                  )}
                </View>
                <Text style={styles.saving}>
                  {on ? 'Applied · ' : ''}{savingText(coupon)}
                </Text>
                <CodeAndDetails coupon={coupon} onDetails={() => setDetails(coupon)} />
              </View>
            );
          })}

          {groups.addMore.length > 0 ? <Text style={styles.label}>ADD MORE TO UNLOCK</Text> : null}
          {groups.addMore.map(coupon => {
            const total = coupon.offer.minOrderPaise || 1;
            const filled = Math.max(0.05, Math.min(1, 1 - coupon.addMorePaise / total));
            return (
              <View key={coupon.offer.id} style={styles.card}>
                <Text style={styles.cardTitle}>{coupon.offer.title}</Text>
                <Text style={styles.terms}>
                  Add <Text style={styles.strong}>{rupees(coupon.addMorePaise)}</Text> more to{' '}
                  {coupon.discountPaise > 0
                    ? `save ${rupees(coupon.discountPaise)}`
                    : coupon.offer.discountKind === 'FREE_DELIVERY' ? 'get free delivery' : `get ${discountLine(coupon.offer)}`}
                </Text>
                <View style={styles.bar}><View style={[styles.barFill, {width: `${filled * 100}%`}]} /></View>
                <CodeAndDetails coupon={coupon} onDetails={() => setDetails(coupon)} />
              </View>
            );
          })}

          {groups.locked.length > 0 ? <Text style={styles.label}>NOT FOR THIS ORDER</Text> : null}
          {groups.locked.length > 0 ? (
            <View style={styles.lockedCard}>
              {groups.locked.map((coupon, index) => (
                <Pressable
                  key={coupon.offer.id}
                  accessibilityRole="button"
                  onPress={() => setDetails(coupon)}
                  style={[styles.lockedRow, index > 0 && styles.divider]}>
                  <View style={styles.lockedCopy}>
                    <Text style={styles.lockedTitle}>{coupon.offer.title}</Text>
                    <Text style={styles.terms}>{lockedReasonText(coupon)}</Text>
                  </View>
                  {coupon.offer.code ? <Text style={[styles.code, styles.codeMuted]}>{coupon.offer.code}</Text> : null}
                </Pressable>
              ))}
            </View>
          ) : null}

          {coupons && coupons.offers.length === 0 ? (
            <Text style={styles.empty}>No coupons right now. If you have a code, type it above.</Text>
          ) : null}
          {!coupons ? <Text style={styles.empty}>Coupons could not be loaded. Go back and try again.</Text> : null}
        </ScrollView>
      </View>

      <CouponDetailsSheet
        coupon={details}
        applied={applied?.offer.id === details?.offer.id}
        onClose={() => setDetails(null)}
        onApply={coupon => {
          setDetails(null);
          onPick(coupon);
        }}
      />
    </Modal>
  );
}

function CodeAndDetails({coupon, onDetails}: {coupon: CartCoupon; onDetails: () => void}) {
  return (
    <View style={styles.codeLine}>
      {coupon.offer.code ? <Text style={styles.code}>{coupon.offer.code}</Text> : <Text style={styles.terms}>Applies by itself</Text>}
      <Pressable accessibilityRole="button" accessibilityLabel={`Details of ${coupon.offer.title}`} onPress={onDetails} style={styles.smallButton}>
        <Text style={styles.detailsText}>Details</Text>
      </Pressable>
    </View>
  );
}

function endsText(endsAt: string | null): string | null {
  if (!endsAt || Number.isNaN(Date.parse(endsAt))) return null;
  const date = new Date(endsAt);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${date.getDate()} ${months[date.getMonth()]}`;
}

function CouponDetailsSheet({
  coupon,
  applied,
  onClose,
  onApply,
}: {
  coupon: CartCoupon | null;
  applied: boolean;
  onClose: () => void;
  onApply: (coupon: CartCoupon) => void;
}) {
  const insets = useSafeAreaInsets();
  if (!coupon) return null;
  const {offer} = coupon;
  const ends = endsText(offer.endsAt);
  const rows: [string, string][] = [
    ['Discount', discountLine(offer)],
    ['Minimum order', offer.minOrderPaise > 0 ? rupees(offer.minOrderPaise) : 'None'],
    ...(payWays(offer).length ? [['Pay with', paymentWords(offer)] as [string, string]] : []),
    ...(offer.newCustomersOnly ? [['Who', 'Your first Craves order'] as [string, string]] : []),
    ...(ends ? [['Valid till', ends] as [string, string]] : []),
  ];
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <Pressable accessibilityLabel="Close details" style={styles.dim} onPress={onClose} />
      <View style={[styles.sheet, wideLayout.capped, {paddingBottom: insets.bottom + spacing.md}]}>
        <View style={styles.grab} />
        <View style={styles.cardTop}>
          <View style={styles.sheetHead}>
            <Text style={styles.sheetTitle}>{offer.title}</Text>
            {offer.code ? <Text style={styles.code}>{offer.code}</Text> : null}
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={styles.back}>
            <Icon name="close" size={iconSize.sm} color={colors.espressoBrown} surface={false} />
          </Pressable>
        </View>
        {offer.description ? <Text style={styles.terms}>{offer.description}</Text> : null}
        <View style={styles.lockedCard}>
          {rows.map(([label, value], index) => (
            <View key={label} style={[styles.termRow, index > 0 && styles.divider]}>
              <Text style={styles.terms}>{label}</Text>
              <Text style={styles.termValue}>{value}</Text>
            </View>
          ))}
        </View>
        {coupon.state === 'LOCKED' ? (
          <Text style={styles.lockedNote}>{lockedReasonText(coupon)}.</Text>
        ) : null}
        <View style={styles.infoBox}>
          <Icon name="info" size={iconSize.sm} color={colors.textSecondary} surface={false} />
          <Text style={styles.infoText}>
            If the order is cancelled before the chef starts cooking, the coupon comes back to you.
          </Text>
        </View>
        {coupon.state === 'APPLICABLE' && !applied ? (
          <Button
            label={`Apply ${offer.code ?? 'offer'}${coupon.discountPaise > 0 ? ` · save ${rupees(coupon.discountPaise)}` : ''}`}
            onPress={() => onApply(coupon)}
          />
        ) : null}
      </View>
    </Modal>
  );
}

/** "You save ₹X": shown once when a coupon goes on. */
export function CouponAppliedDialog({coupon, onDone}: {coupon: CartCoupon | null; onDone: () => void}) {
  if (!coupon) return null;
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onDone}>
      <View style={styles.dialogDim}>
        <View accessibilityRole="alert" style={styles.dialog}>
          <View style={styles.tick}>
            <Icon name="check" size={iconSize.xl} color={colors.successText} surface={false} />
          </View>
          <Text style={styles.dialogEyebrow}>{(coupon.offer.code ?? 'Offer').toUpperCase()} APPLIED</Text>
          <Text style={styles.dialogTitle}>{coupon.discountPaise > 0 ? savingText(coupon) : discountLine(coupon.offer)}</Text>
          <Text style={styles.dialogBody}>
            {coupon.discountPaise > 0 ? termsLine(coupon.offer) : `Taken off ${whenTakenOff(coupon.offer)}`}
          </Text>
          <Button label="Done" onPress={onDone} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: colors.white},
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  back: {
    width: touchTarget.minimum,
    height: touchTarget.minimum,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCopy: {flex: 1, minWidth: 0},
  headerTitle: {color: colors.espressoBrown, fontSize: 21, fontWeight: fontWeight.extrabold},
  headerSub: {color: colors.textSecondary, fontSize: typography.small},
  content: {padding: spacing.md, gap: spacing.sm},
  codeRow: {flexDirection: 'row', gap: spacing.xs},
  input: {
    flex: 1,
    minHeight: touchTarget.minimum,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    color: colors.espressoBrown,
    fontSize: typography.body,
    fontWeight: fontWeight.semibold,
    letterSpacing: 0.5,
  },
  inputError: {borderColor: colors.error, borderWidth: 1.5},
  applyTyped: {
    minHeight: touchTarget.minimum,
    minWidth: 88,
    borderRadius: radius.md,
    backgroundColor: colors.flameRedAccessible,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  applyTypedText: {color: colors.white, fontSize: typography.body, fontWeight: fontWeight.bold},
  disabled: {opacity: 0.45},
  codeError: {color: colors.error, fontSize: typography.small, fontWeight: fontWeight.semibold},
  label: {
    color: colors.textSecondary,
    fontSize: typography.tiny,
    fontWeight: fontWeight.bold,
    letterSpacing: 0.6,
    marginTop: spacing.sm,
    marginLeft: 2,
  },
  card: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: 6,
    backgroundColor: colors.white,
  },
  cardOn: {borderColor: colors.successText, borderWidth: 1.5},
  cardTop: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm},
  cardTitle: {flex: 1, color: colors.espressoBrown, fontSize: typography.body, fontWeight: fontWeight.bold},
  saving: {color: colors.successText, fontSize: typography.small, fontWeight: fontWeight.semibold},
  terms: {color: colors.textSecondary, fontSize: typography.small},
  strong: {color: colors.espressoBrown, fontWeight: fontWeight.bold},
  pickButton: {
    minHeight: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radius.sm,
    backgroundColor: colors.flameRedAccessible,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pickText: {color: colors.white, fontSize: typography.small, fontWeight: fontWeight.bold},
  smallButton: {minHeight: touchTarget.minimum, justifyContent: 'center', paddingHorizontal: 4},
  removeText: {color: colors.flameRedAccessible, fontSize: typography.small, fontWeight: fontWeight.bold},
  detailsText: {color: colors.flameRedAccessible, fontSize: typography.small, fontWeight: fontWeight.semibold},
  codeLine: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: -8},
  code: {
    alignSelf: 'flex-start',
    color: colors.espressoBrown,
    fontSize: 14,
    fontWeight: fontWeight.bold,
    letterSpacing: 0.8,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.borderStrong,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  codeMuted: {color: colors.textSecondary, alignSelf: 'center'},
  bar: {height: 8, borderRadius: 4, backgroundColor: colors.muted, overflow: 'hidden'},
  barFill: {height: '100%', borderRadius: 4, backgroundColor: colors.flameRedAccessible},
  lockedCard: {borderRadius: radius.lg, backgroundColor: colors.muted, paddingHorizontal: spacing.md},
  lockedRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 56, paddingVertical: spacing.sm},
  lockedCopy: {flex: 1, minWidth: 0, gap: 2},
  lockedTitle: {color: colors.textSecondary, fontSize: typography.body, fontWeight: fontWeight.semibold},
  divider: {borderTopWidth: 1, borderTopColor: colors.border},
  empty: {color: colors.textSecondary, fontSize: typography.small, textAlign: 'center', marginTop: spacing.lg},
  dim: {flex: 1, backgroundColor: 'rgba(38,26,21,0.42)'},
  sheet: {
    backgroundColor: colors.white,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
    gap: spacing.md,
  },
  grab: {alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: colors.borderStrong, marginTop: spacing.xs},
  sheetHead: {flex: 1, gap: spacing.xs},
  sheetTitle: {color: colors.espressoBrown, fontSize: typography.heading, fontWeight: fontWeight.bold},
  termRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, minHeight: 48},
  termValue: {flexShrink: 1, textAlign: 'right', color: colors.espressoBrown, fontSize: typography.small, fontWeight: fontWeight.semibold},
  lockedNote: {color: colors.warningText, fontSize: typography.small, fontWeight: fontWeight.semibold},
  infoBox: {flexDirection: 'row', gap: spacing.sm, backgroundColor: colors.muted, borderRadius: radius.md, padding: spacing.sm},
  infoText: {flex: 1, color: colors.textSecondary, fontSize: typography.small},
  dialogDim: {flex: 1, backgroundColor: 'rgba(38,26,21,0.42)', alignItems: 'center', justifyContent: 'center', padding: spacing.lg},
  dialog: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: colors.white,
    borderRadius: radius.xl,
    padding: spacing.lg,
    alignItems: 'center',
    gap: spacing.sm,
  },
  tick: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.successSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dialogEyebrow: {color: colors.textSecondary, fontSize: typography.tiny, fontWeight: fontWeight.bold, letterSpacing: 0.8},
  dialogTitle: {color: colors.espressoBrown, fontSize: typography.hero, fontWeight: fontWeight.extrabold},
  dialogBody: {color: colors.textSecondary, fontSize: typography.small, textAlign: 'center', marginBottom: spacing.xs},
});
