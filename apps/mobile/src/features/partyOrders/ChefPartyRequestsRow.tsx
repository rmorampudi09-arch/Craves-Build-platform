import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {useFocusEffect} from '@react-navigation/native';
import {useAdvancedFeature} from '../../core/advanced/advancedFeatures';
import {colors, fontWeight, iconSize, spacing, textDefaults, typography} from '../../design/tokens';
import {Icon} from '../../shared/components/Icon';
import {ChefCard, StatusChip} from '../chefShell/components/ui';
import {ChefPartyOrdersModal} from './ChefPartyOrders';
import {useLoad} from './pageParts';
import {partyOrdersApi, partyState} from './partyOrdersApi';

interface ChefPartyRequestsRowProps {
  /** Shown only while a customer waits for a price. */
  onlyWaiting?: boolean;
}

/** Opens the party requests from the chef's Orders. Renders nothing (no space either) while the feature is off. */
export function ChefPartyRequestsRow(props: ChefPartyRequestsRowProps) {
  return useAdvancedFeature('bulk-orders') ? <Row {...props} /> : null;
}

function Row({onlyWaiting}: ChefPartyRequestsRowProps) {
  const {data, reload} = useLoad(partyOrdersApi.chefRequests);
  const [open, setOpen] = React.useState(false);
  useFocusEffect(reload);
  const waiting = (data ?? []).filter(request => request.status === 'REQUESTED' && partyState(request, 'chef').tone === 'warning').length;
  if (onlyWaiting && !waiting && !open) {
    return null;
  }
  return (
    <>
      <ChefCard
        accessibilityLabel={waiting > 0 ? `Party requests, ${waiting} need your price` : 'Party requests'}
        onPress={() => setOpen(true)}>
        <View style={styles.line}>
          <View style={styles.copy}>
            <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.title}>
              Party requests
            </Text>
            <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.subtitle}>
              Big orders for an event. You send the price
            </Text>
          </View>
          {waiting > 0 ? <StatusChip label={`${waiting} to price`} tone="new" /> : null}
          <Icon color={colors.borderStrong} name="chevron-right" size={iconSize.sm} surface={false} />
        </View>
      </ChefCard>
      <ChefPartyOrdersModal
        onClose={() => {
          setOpen(false);
          reload();
        }}
        visible={open}
      />
    </>
  );
}

const styles = StyleSheet.create({
  line: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  copy: {flex: 1, minWidth: 0, gap: spacing.xxs},
  title: {color: colors.textPrimary, fontSize: typography.button, fontWeight: fontWeight.bold},
  subtitle: {color: colors.textSecondary, fontSize: typography.small},
});
