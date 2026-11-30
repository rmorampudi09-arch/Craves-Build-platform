import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {colors, fontWeight, iconSize, spacing, textDefaults, touchTarget, typography} from '../../../design/tokens';
import {Icon} from '../../../shared/components/Icon';
import {durationWords} from '../../../shared/chefAcceptance/chefAcceptance';
import type {ChefOperationalOrder} from '../../chefShell/api/chefOperationalApi';
import {ChefCard} from '../../chefShell/components/ui';
import {shortOrderNumber} from '../../chefShell/domain/chefFormat';

export interface MissedOrderNoticeProps {
  order: ChefOperationalOrder;
  onOpen: () => void;
  onDismiss: () => void;
}

function waited(order: ChefOperationalOrder): string {
  const from = Date.parse(order.chefAcceptance?.requestedAt ?? '');
  const to = Date.parse(order.chefAcceptance?.expiresAt ?? '');
  return Number.isNaN(from) || Number.isNaN(to) ? 'time' : durationWords(to - from);
}

export function MissedOrderNotice({order, onOpen, onDismiss}: MissedOrderNoticeProps) {
  const number = shortOrderNumber(order.id);
  return (
    <ChefCard style={styles.card}>
      <View style={styles.row}>
        <Icon color={colors.error} name="alert" size={iconSize.md} surface={false} />
        <View style={styles.text}>
          <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.title}>{`You missed order ${number}`}</Text>
          <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.message}>
            {`There was no answer in ${waited(order)}. The order was cancelled and the customer was refunded.`}
          </Text>
        </View>
      </View>
      <View style={styles.actions}>
        <Pressable accessibilityLabel={`See order ${number} in Orders`} accessibilityRole="button" style={styles.action} onPress={onOpen}>
          <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.link}>See it in Orders</Text>
        </Pressable>
        <Pressable accessibilityLabel={`Dismiss missed order ${number}`} accessibilityRole="button" style={styles.action} onPress={onDismiss}>
          <Text allowFontScaling={textDefaults.allowFontScaling} style={[styles.link, styles.dismiss]}>Dismiss</Text>
        </Pressable>
      </View>
    </ChefCard>
  );
}

const styles = StyleSheet.create({
  card: {gap: spacing.sm},
  row: {flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm},
  text: {flex: 1, minWidth: 0, gap: spacing.xxs},
  title: {color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.bold},
  message: {color: colors.textSecondary, fontSize: typography.small},
  actions: {flexDirection: 'row', justifyContent: 'space-between'},
  action: {minHeight: touchTarget.minimum, justifyContent: 'center'},
  link: {color: colors.flameRed, fontSize: typography.small, fontWeight: fontWeight.bold},
  dismiss: {color: colors.textSecondary},
});
