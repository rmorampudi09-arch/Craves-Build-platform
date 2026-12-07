import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import MaterialDesignIcons from '@react-native-vector-icons/material-design-icons';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {borderWidth, colors, fontWeight, iconSize, radius, spacing, typography} from '../../../design/tokens';
import {SheetModal} from '../../../shared/components/SheetModal';
import type {EmailAccount} from '../api/authApi';

/** "Customer and chef", "Customer" or "Chef": what the account is used for. */
export function emailAccountRoles(roles: readonly string[]): string {
  const customer = roles.includes('CUSTOMER');
  const chef = roles.includes('CHEF');
  if (customer && chef) return 'Customer and chef';
  return chef ? 'Chef' : 'Customer';
}

interface Props {
  /** null hides the sheet. */
  accounts: EmailAccount[] | null;
  email: string;
  onChoose: (accountId: string) => void;
  /** Back, the dim area, or "Use phone OTP instead". */
  onCancel: (usePhone: boolean) => void;
}

/**
 * After an email + password log-in on an email that several accounts hold: pick the account to open.
 * Each account is one mobile number, shown by its last five digits.
 */
export function EmailAccountChooser({accounts, email, onChoose, onCancel}: Props) {
  const insets = useSafeAreaInsets();
  return (
    <SheetModal onRequestClose={() => onCancel(false)} visible={accounts !== null}>
      <View
        accessibilityViewIsModal
        onAccessibilityEscape={() => onCancel(false)}
        style={[styles.sheet, {paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.xs}]}>
        <View style={styles.grab} />
        <Text accessibilityRole="header" style={styles.title}>Choose an account</Text>
        <Text style={styles.body}>
          {email} is on {accounts?.length ?? 0} Craves accounts. Pick the one to open.
        </Text>
        {(accounts ?? []).map(account => (
          <Pressable
            key={account.accountId}
            accessibilityHint={emailAccountRoles(account.roles)}
            accessibilityLabel={`Account ${account.phone}`}
            accessibilityRole="button"
            onPress={() => onChoose(account.accountId)}
            style={({pressed}) => [styles.row, pressed && styles.pressed]}>
            <View style={styles.tile}>
              <MaterialDesignIcons color={colors.flameRedAccessible} name="phone-outline" size={iconSize.md} />
            </View>
            <View style={styles.copy}>
              <Text style={styles.phone}>{account.phone}</Text>
              <Text style={styles.roles}>{emailAccountRoles(account.roles)}</Text>
            </View>
            <MaterialDesignIcons color={colors.placeholder} name="chevron-right" size={iconSize.sm} />
          </Pressable>
        ))}
        <Text style={styles.note}>Each account is shown by the last 5 digits of its mobile number.</Text>
        <Pressable
          accessibilityLabel="Use phone OTP instead"
          accessibilityRole="button"
          onPress={() => onCancel(true)}
          style={({pressed}) => [styles.outline, pressed && styles.pressed]}>
          <Text style={styles.outlineText}>Use phone OTP instead</Text>
        </Pressable>
      </View>
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  pressed: {opacity: 0.7},
  sheet: {
    gap: spacing.sm,
    paddingTop: spacing.xs,
    paddingHorizontal: spacing.lg,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    backgroundColor: colors.white,
  },
  grab: {alignSelf: 'center', width: 50, height: 5, marginBottom: spacing.xxs, borderRadius: 3, backgroundColor: colors.border},
  title: {color: colors.textPrimary, fontSize: 27, fontWeight: fontWeight.bold, textAlign: 'center'},
  body: {color: colors.textSecondary, fontSize: 15, lineHeight: 20, textAlign: 'center'},
  row: {
    minHeight: 76,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.lg,
    borderWidth: borderWidth.standard,
    borderColor: colors.borderStrong,
    backgroundColor: colors.white,
  },
  tile: {width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22, backgroundColor: colors.errorSoft},
  copy: {flex: 1, minWidth: 0, gap: 3},
  phone: {color: colors.textPrimary, fontSize: 17, fontWeight: fontWeight.bold},
  roles: {color: colors.textSecondary, fontSize: typography.small},
  note: {color: colors.textSecondary, fontSize: 13, lineHeight: 18, textAlign: 'center'},
  outline: {
    minHeight: 50,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.lg,
    borderWidth: borderWidth.standard,
    borderColor: colors.flameRedAccessible,
    backgroundColor: colors.white,
  },
  outlineText: {color: colors.flameRedAccessible, fontSize: 17, fontWeight: fontWeight.bold},
});
