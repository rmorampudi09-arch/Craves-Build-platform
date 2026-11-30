import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {useFocusEffect, useNavigation, type NavigationProp} from '@react-navigation/native';
import type {ChefProductStackParamList} from '../../../app/navigation/types';
import {colors, fontWeight, iconSize, spacing, textDefaults, typography} from '../../../design/tokens';
import {Icon} from '../../../shared/components/Icon';
import {ChefCard, StatusChip} from '../../chefShell/components/ui';
import {useCustomPlansConfig} from '../../customPlans/query/customPlanQueries';
import {toAnswerCount} from '../domain/chefPlanRequestPresentation';
import {useChefPlanRequestsQuery} from '../query/chefPlanRequestQueries';

/** Entry row on the chef's Meal plans list. Renders nothing (no space either) while the feature is off. */
export function PlanRequestsRow() {
  const {enabled} = useCustomPlansConfig();
  return enabled ? <Row /> : null;
}

function Row() {
  const navigation = useNavigation<NavigationProp<ChefProductStackParamList>>();
  const {data, refetch} = useChefPlanRequestsQuery();
  // The list is read elsewhere too: refresh it each time the screen holding this row is shown again.
  useFocusEffect(
    React.useCallback(() => {
      refetch();
    }, [refetch]),
  );
  const count = toAnswerCount(data ?? []);
  return (
    <ChefCard
      accessibilityLabel={count > 0 ? `Plan requests, ${count} to answer` : 'Plan requests'}
      onPress={() => navigation.navigate('ChefPlanRequests')}>
      <View style={styles.line}>
        <View style={styles.copy}>
          <View style={styles.titleLine}>
            <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.title}>
              Plan requests
            </Text>
            {count > 0 ? <StatusChip label="New" tone="new" /> : null}
          </View>
          <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.subtitle}>
            Customers ask you to cook on their days
          </Text>
        </View>
        <Icon color={colors.borderStrong} name="chevron-right" size={iconSize.sm} surface={false} />
      </View>
      {count > 0 ? (
        <View style={styles.chip}>
          <StatusChip label={`${count} to answer`} tone="cooking" />
        </View>
      ) : null}
    </ChefCard>
  );
}

const styles = StyleSheet.create({
  line: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  copy: {flex: 1, minWidth: 0, gap: spacing.xxs},
  titleLine: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  title: {color: colors.textPrimary, fontSize: typography.button, fontWeight: fontWeight.bold},
  subtitle: {color: colors.textSecondary, fontSize: typography.small},
  chip: {alignSelf: 'flex-start', marginTop: spacing.xs},
});
