import React from 'react';
import {useAdvancedFeature} from '../../../core/advanced/advancedFeatures';
import {menuOptionsApi} from '../api/menuOptionsApi';
import type {DishOptions, MealWindow} from '../domain/menuOptions';
import {useCheckoutRefusesOptions} from './dishPicks';

const NO_WINDOWS: MealWindow[] = [];

/** The time, refreshed twice a minute, so Add opens and closes with the meal while a screen stays open. */
export function useNow(active: boolean): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (!active) {
      return undefined;
    }
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

/** The meal hours of one kitchen; empty while unknown, which never blocks an order (the server decides). */
export function useKitchenMealHours(kitchenId: string | null): MealWindow[] {
  const [windows, setWindows] = React.useState<MealWindow[]>(NO_WINDOWS);
  React.useEffect(() => {
    setWindows(NO_WINDOWS);
    if (!kitchenId) {
      return undefined;
    }
    const abort = new AbortController();
    menuOptionsApi.mealHours(kitchenId, abort.signal).then(
      loaded => abort.signal.aborted || setWindows(loaded),
      () => undefined,
    );
    return () => abort.abort();
  }, [kitchenId]);
  return windows;
}

export interface DishOptionsModel {
  /** Null when the dish has none, the feature is off, or they could not be read. */
  options: DishOptions | null;
  windows: MealWindow[];
  now: number;
  failed: boolean;
  reload: () => void;
}

/** The choices and meal hours of one dish, for the dish page. */
export function useDishOptions(menuItemId: string, kitchenId: string | null): DishOptionsModel {
  const on = useAdvancedFeature('menu-options');
  const refused = useCheckoutRefusesOptions();
  const [loaded, setLoaded] = React.useState<{id: string; options: DishOptions | null; failed: boolean} | null>(null);
  const [attempt, setAttempt] = React.useState(0);

  React.useEffect(() => {
    if (!on) {
      setLoaded(null);
      return undefined;
    }
    const abort = new AbortController();
    menuOptionsApi.dish(menuItemId, abort.signal).then(
      options => abort.signal.aborted || setLoaded({id: menuItemId, options, failed: false}),
      () => abort.signal.aborted || setLoaded({id: menuItemId, options: null, failed: true}),
    );
    return () => abort.abort();
  }, [attempt, menuItemId, on]);

  const current = loaded?.id === menuItemId ? loaded : null;
  const options = React.useMemo(
    () => (current?.options && refused ? {...current.options, groups: []} : current?.options ?? null),
    [current?.options, refused],
  );
  const timed = Boolean(options?.mealPeriods.length);
  const windows = useKitchenMealHours(timed ? kitchenId : null);
  const now = useNow(timed);
  return {options, windows, now, failed: Boolean(current?.failed), reload: () => setAttempt(value => value + 1)};
}
