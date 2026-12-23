import React from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {createPrivateQueryKey} from '../../../app/query/queryKeys';
import {useAppSelector} from '../../../app/store/hooks';
import {useAdvancedFeature} from '../../../core/advanced/advancedFeatures';
import {menuOptionsApi} from '../api/menuOptionsApi';
import type {MealWindow} from '../domain/menuOptions';

/** When the kitchen serves each meal: read by the dish form, changed on Meal hours. */
export function useChefMealHours() {
  const on = useAdvancedFeature('menu-options');
  const userId = useAppSelector(state => state.auth.identity?.id ?? null);
  const client = useQueryClient();
  const queryKey = React.useMemo(
    () => createPrivateQueryKey('chef-meal-hours', {userId: userId ?? 'signed-out', role: 'CHEF'}),
    [userId],
  );
  const query = useQuery({queryKey, queryFn: () => menuOptionsApi.chefMealHours(), enabled: on && userId !== null});
  const save = async (periods: readonly MealWindow[]) => {
    client.setQueryData(queryKey, await menuOptionsApi.saveChefMealHours(periods));
  };
  return {windows: query.data ?? null, failed: query.isError, reload: () => query.refetch(), save};
}
