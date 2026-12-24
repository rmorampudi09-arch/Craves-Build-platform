import React from 'react';
import {useAdvancedFeature} from '../../../core/advanced/advancedFeatures';
import {menuOptionsApi} from '../api/menuOptionsApi';
import {cartChoiceLines, checkoutMenuOptions, type CartChoiceLine, type CartDish} from '../domain/cartChoices';
import type {DishOptions, MealWindow} from '../domain/menuOptions';
import {dishPicks, useCheckoutRefusesOptions, useDishPicks} from './dishPicks';
import {useNow} from './useDishOptions';

interface Read {
  key: string;
  options: DishOptions[];
  windows: Map<string, MealWindow[]>;
  failed: boolean;
}

export interface CartChoicesModel {
  /** By dish id; a dish without choices or meal hours is not in it. */
  lines: ReadonlyMap<string, CartChoiceLine>;
  /** What the picks add to the cart's item total. */
  extraPaise: number;
  /** Why the cart cannot be ordered yet, or null. */
  problem: string | null;
  /** The choices themselves could not be read, so `problem` can be tried again. */
  failed: boolean;
  /** Picks were made and are still being checked. */
  checking: boolean;
  /** The checkout's `menuOptions`; undefined when nothing is picked. */
  menuOptions: Record<string, string[]> | undefined;
  reload: () => void;
  /** The order is placed: its picks are done. */
  forget: () => void;
}

/** The choices and meal hours of every dish in the cart (or on the bill being paid). */
export function useCartChoices(dishes: readonly (CartDish & {quantity: number})[]): CartChoicesModel {
  const on = useAdvancedFeature('menu-options');
  const refused = useCheckoutRefusesOptions();
  const picks = useDishPicks();
  const [read, setRead] = React.useState<Read | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  const key = dishes.map(dish => `${dish.menuItemId}@${dish.kitchenId}`).sort().join(',');

  React.useEffect(() => {
    if (!on || !key) {
      return undefined;
    }
    const abort = new AbortController();
    const pairs = key.split(',').map(pair => pair.split('@'));
    const load = async () => {
      const options = await menuOptionsApi.lookup(pairs.map(([id]) => id), abort.signal);
      const timed = new Set(options.filter(item => item.mealPeriods.length > 0).map(item => item.menuItemId));
      const kitchens = [...new Set(pairs.filter(([id]) => timed.has(id)).map(([, kitchenId]) => kitchenId))];
      const windows = await Promise.all(
        // Hours that cannot be read never block the order; the server still checks them.
        kitchens.map(async kitchenId => [kitchenId, await menuOptionsApi.mealHours(kitchenId, abort.signal).catch(() => [])] as const),
      );
      return {options, windows: new Map(windows)};
    };
    load().then(
      loaded => abort.signal.aborted || setRead({key, ...loaded, failed: false}),
      () => abort.signal.aborted || setRead({key, options: [], windows: new Map(), failed: true}),
    );
    return () => abort.abort();
  }, [attempt, key, on]);

  const current = on && read?.key === key ? read : null;
  const now = useNow(Boolean(current?.options.some(item => item.mealPeriods.length > 0)));
  const lines = React.useMemo(
    () =>
      cartChoiceLines(
        dishes,
        refused ? (current?.options ?? []).map(item => ({...item, groups: []})) : current?.options ?? [],
        current?.windows ?? new Map(),
        picks,
        now,
      ),
    // key stands for dishes; the array itself changes on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [current, key, now, picks, refused],
  );
  const picked = on && !refused && dishes.some(dish => picks[dish.menuItemId]?.length);
  const failed = Boolean(picked && current?.failed);

  const idsRef = React.useRef<string[]>([]);
  idsRef.current = dishes.map(dish => dish.menuItemId);
  const forget = React.useCallback(() => {
    dishPicks.forget(idsRef.current).catch(() => undefined);
  }, []);

  return {
    lines,
    extraPaise: dishes.reduce((total, dish) => total + (lines.get(dish.menuItemId)?.extraPaise ?? 0) * dish.quantity, 0),
    problem: failed
      ? 'We couldn’t check the choices you picked. Check your connection and try again.'
      : [...lines.values()].find(line => line.problem)?.problem ?? null,
    failed,
    checking: Boolean(picked && !current),
    menuOptions: checkoutMenuOptions(lines),
    reload: () => setAttempt(value => value + 1),
    forget,
  };
}
