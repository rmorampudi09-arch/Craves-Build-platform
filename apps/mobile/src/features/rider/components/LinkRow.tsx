import React from 'react';
import {Pressable, Text, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import {Icon, type IconName} from '../../../shared/components';
import {colors, font, iconSize, spacing, themedStyles, typography} from '../theme';
import {formatDay, formatRupees} from '../domain/format';
import type {RiderNav} from '../navigation';
import {usePayouts} from '../state/riderQueries';
import {useStrings} from '../strings/StringsProvider';

/** A framed row that opens another screen (prototype v15 "lrow"): its picture, a bold line and a quiet one, a chevron. */
export function LinkRow({icon, title, line, onPress, testID}: {icon: IconName; title: string; line?: string; onPress: () => void; testID: string}) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({pressed}) => [styles.link, pressed && styles.pressed]} testID={testID}>
      <Icon name={icon} size={iconSize.lg} color={colors.textPrimary} surface={false} />
      <View style={styles.words}>
        <Text style={styles.title}>{title}</Text>
        {line ? <Text style={styles.line}>{line}</Text> : null}
      </View>
      <Icon name="chevron-right" size={iconSize.lg} color={colors.textSecondary} surface={false} />
    </Pressable>
  );
}

/**
 * What is ready to pay out and when the next weekly payout goes, one tap from Payouts: the server's figures only. `always`
 * keeps the row (as plain "Payouts") while the figures are loading or failed, where it is the only way to Payouts.
 */
export function PayoutRow({testID, always = false}: {testID: string; always?: boolean}) {
  const {strings} = useStrings();
  const p = strings.payouts;
  const navigation = useNavigation<RiderNav>();
  const payouts = usePayouts();
  if (!payouts.data) {
    return always ? <LinkRow icon="bank-outline" title={p.title} onPress={() => navigation.navigate('Payouts')} testID={testID} /> : null;
  }
  const next = payouts.data.nextPayoutOn;
  const day = next ? `${strings.earnings.weekdays[new Date(next).getDay()]} ${formatDay(next)}` : undefined;
  return (
    <LinkRow
      icon="bank-outline"
      title={`${p.canWithdraw} ${formatRupees(payouts.data.walletPaise ?? payouts.data.withdrawablePaise)}`}
      line={day ? p.next(day) : undefined}
      onPress={() => navigation.navigate('Payouts')}
      testID={testID}
    />
  );
}

const styles = themedStyles(c => ({
  link: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 18,
    borderWidth: 2,
    borderColor: c.borderInteractive,
    backgroundColor: c.surface,
  },
  pressed: {backgroundColor: c.muted},
  words: {flex: 1, gap: 2},
  title: {fontFamily: font.bold, fontSize: typography.body, color: c.textPrimary, fontVariant: ['tabular-nums']},
  line: {fontFamily: font.semibold, fontSize: typography.small, color: c.textSecondary},
}));
