import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {colors, fontWeight, iconSize, radius, spacing, typography} from '../../../design/tokens';
import {Icon} from '../../../shared/components/Icon';
import {rupees, type CartCoupon} from '../domain/couponModel';

/** The coupon row in the cart: applied coupon with its saving, or "Apply coupon". */
export function CouponCard({
  applied,
  workingCount,
  dropped,
  onOpen,
  readOnly = false,
  summary,
}: {
  applied: CartCoupon | null;
  /** Checkout step: the coupon already on the bill, shown without a way to change it there. */
  summary?: {label: string; saving: string};
  workingCount: number;
  dropped?: string | null;
  onOpen?: () => void;
  readOnly?: boolean;
}) {
  const on = Boolean(applied || summary);
  const title = summary
    ? `${summary.label} applied`
    : applied ? `${applied.offer.code ?? applied.offer.title} applied` : 'Apply coupon';
  const others = applied ? workingCount - 1 : workingCount;
  const subtitle = summary
    ? `You save ${summary.saving} on this order`
    : applied
    ? `You save ${rupees(applied.discountPaise)} on this order`
    : workingCount > 0
      ? `${workingCount} ${workingCount === 1 ? 'coupon works' : 'coupons work'} on this order`
      : 'See coupons and offers';
  return (
    <View style={styles.stack}>
      {dropped ? (
        <View accessibilityRole="alert" style={styles.dropped}>
          <Icon name="alert" size={iconSize.sm} color={colors.warningText} surface={false} />
          <Text style={styles.droppedText}>{dropped}</Text>
        </View>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}. ${subtitle}`}
        disabled={readOnly || !onOpen}
        onPress={onOpen}
        style={({pressed}) => [styles.card, on && styles.cardApplied, pressed && styles.pressed]}>
        <View style={styles.row}>
          <View style={[styles.tile, on ? styles.tileApplied : null]}>
            <Icon
              name="ticket"
              size={iconSize.md}
              color={on ? colors.successText : colors.flameRedAccessible}
              surface={false}
            />
          </View>
          <View style={styles.copy}>
            <Text style={styles.title} numberOfLines={1}>{title}</Text>
            <Text style={[styles.subtitle, on && styles.saving]}>{subtitle}</Text>
          </View>
          {readOnly ? null : applied ? (
            <Text style={styles.change}>Change</Text>
          ) : (
            <Icon name="chevron-right" size={iconSize.sm} color={colors.textSecondary} surface={false} />
          )}
        </View>
        {applied && !readOnly && others > 0 ? (
          <View style={styles.more}>
            <Text style={styles.moreText}>
              {others} more {others === 1 ? 'coupon' : 'coupons'} for this order
            </Text>
            <Icon name="chevron-right" size={iconSize.xs} color={colors.textSecondary} surface={false} />
          </View>
        ) : null}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: {gap: spacing.sm},
  card: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.white,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: spacing.sm,
  },
  cardApplied: {borderColor: colors.successText, borderWidth: 1.5},
  pressed: {opacity: 0.85},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  tile: {
    width: 40,
    height: 40,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.muted,
  },
  tileApplied: {backgroundColor: colors.successSoft},
  copy: {flex: 1, minWidth: 0, gap: 2},
  title: {color: colors.espressoBrown, fontSize: typography.body, fontWeight: fontWeight.bold},
  subtitle: {color: colors.textSecondary, fontSize: typography.small},
  saving: {color: colors.successText, fontWeight: fontWeight.semibold},
  change: {color: colors.flameRedAccessible, fontSize: typography.small, fontWeight: fontWeight.bold},
  more: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  moreText: {color: colors.textSecondary, fontSize: typography.small},
  dropped: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.warningSoft,
  },
  droppedText: {flex: 1, color: colors.warningText, fontSize: typography.small},
});
