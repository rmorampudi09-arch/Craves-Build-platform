import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {colors, fontWeight, iconSize, spacing, touchTarget, typography} from '../../design/tokens';
import {Icon} from './Icon';

interface Money {
  amount: string;
  currency: string;
}

export interface OrderBillProps {
  /** "To pay" before payment, "Total" after. */
  label: string;
  total: Money;
  food: Money;
  delivery: Money;
  platformFee: Money;
  tax: Money;
  /** What a coupon took off, with its code when known. */
  coupon?: {label: string; saving: Money} | null;
}

const amountOf = (money: Money) => Number(money.amount) || 0;

/** Whole rupees stay whole, paise are never rounded away: this is exactly what Razorpay charges. */
export function billMoney(amount: number): string {
  const digits = Number.isInteger(amount) ? 0 : 2;
  return `₹${amount.toLocaleString('en-IN', {minimumFractionDigits: digits, maximumFractionDigits: digits})}`;
}

/** The whole bill in one line: "Food ₹200 + delivery ₹40 + fees and taxes ₹21.99 − coupon ₹50". */
export function billLine({food, delivery, platformFee, tax, coupon}: Omit<OrderBillProps, 'label' | 'total'>): string {
  // Added in paise, so 8.47 + 13.52 is 21.99 and not 21.990000000000002.
  const feesAndTaxes = Math.round((amountOf(platformFee) + amountOf(tax)) * 100) / 100;
  const line = [
    `Food ${billMoney(amountOf(food))}`,
    amountOf(delivery) > 0 ? `delivery ${billMoney(amountOf(delivery))}` : null,
    feesAndTaxes > 0 ? `${amountOf(platformFee) > 0 ? 'fees and taxes' : 'taxes'} ${billMoney(feesAndTaxes)}` : null,
  ]
    .filter(Boolean)
    .join(' + ');
  return coupon ? `${line} − coupon ${billMoney(amountOf(coupon.saving))}` : line;
}

/** One number, one line that says what it is made of, and every amount one tap away. */
export function OrderBill(props: OrderBillProps) {
  const [open, setOpen] = React.useState(false);
  const {label, total, food, delivery, platformFee, tax, coupon} = props;
  const line = billLine(props);
  const rows = [
    {name: 'Food', amount: amountOf(food)},
    {name: 'Delivery', amount: amountOf(delivery)},
    {name: 'Platform fee', amount: amountOf(platformFee)},
    {name: 'GST', amount: amountOf(tax)},
  ].filter(row => row.amount > 0);
  return (
    <View>
      <Pressable
        accessibilityHint={open ? 'Hides every amount' : 'Shows every amount'}
        accessibilityLabel={`${label} ${billMoney(amountOf(total))}. ${line}`}
        accessibilityRole="button"
        accessibilityState={{expanded: open}}
        onPress={() => setOpen(value => !value)}
        style={({pressed}) => [styles.summary, pressed && styles.pressed]}>
        <View style={styles.row}>
          <Text style={styles.label}>{label}</Text>
          <View style={styles.amount}>
            <Text style={styles.total}>{billMoney(amountOf(total))}</Text>
            <View style={open && styles.flipped}>
              <Icon name="chevron-down" size={iconSize.sm} color={colors.textSecondary} surface={false} />
            </View>
          </View>
        </View>
        <Text style={styles.line}>{line}</Text>
      </Pressable>
      {open ? (
        <View style={styles.rows}>
          {rows.map(row => (
            <View key={row.name} style={styles.row}>
              <Text style={styles.part}>{row.name}</Text>
              <Text style={styles.part}>{billMoney(row.amount)}</Text>
            </View>
          ))}
          {coupon ? (
            <View style={styles.row}>
              <Text style={[styles.part, styles.saving]}>{coupon.label}</Text>
              <Text style={[styles.part, styles.saving]}>{`−${billMoney(amountOf(coupon.saving))}`}</Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  summary: {minHeight: touchTarget.minimum, justifyContent: 'center'},
  pressed: {opacity: 0.6},
  row: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm},
  label: {color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.semibold},
  amount: {flexDirection: 'row', alignItems: 'center', gap: spacing.xxs},
  total: {color: colors.textPrimary, fontSize: typography.heading, fontWeight: fontWeight.bold},
  flipped: {transform: [{rotate: '180deg'}]},
  line: {marginTop: 2, color: colors.textSecondary, fontSize: 13},
  rows: {
    gap: spacing.xs,
    marginTop: spacing.sm,
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderStrong,
  },
  part: {color: colors.textSecondary, fontSize: typography.small},
  saving: {color: colors.successText},
});
