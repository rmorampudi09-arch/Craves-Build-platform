import {
  missingGroups,
  picksExtraPaise,
  picksText,
  servedNow,
  mealHoursText,
  validPicks,
  type DishOptions,
  type MealWindow,
} from './menuOptions';

export interface CartDish {
  menuItemId: string;
  kitchenId: string;
  itemName: string;
}
export interface CartChoiceLine {
  picks: string[];
  /** "Half · Extra butter"; empty when nothing is picked. */
  text: string;
  extraPaise: number;
  hasChoices: boolean;
  /** Why this dish stops the order, or null. */
  problem: string | null;
}

/** What each dish in the cart was picked with, and what still stops it from being ordered. */
export function cartChoiceLines(
  dishes: readonly CartDish[],
  options: readonly DishOptions[],
  windowsByKitchen: ReadonlyMap<string, readonly MealWindow[]>,
  picks: Readonly<Record<string, readonly string[]>>,
  now: number,
): Map<string, CartChoiceLine> {
  const lines = new Map<string, CartChoiceLine>();
  for (const dish of dishes) {
    const mine = options.find(item => item.menuItemId === dish.menuItemId);
    if (!mine) {
      continue;
    }
    const windows = windowsByKitchen.get(dish.kitchenId) ?? [];
    const chosen = validPicks(mine, picks[dish.menuItemId] ?? []);
    const missing = missingGroups(mine, chosen)[0];
    const hours = mealHoursText(mine.mealPeriods, windows);
    lines.set(dish.menuItemId, {
      picks: chosen,
      text: picksText(mine, chosen),
      extraPaise: picksExtraPaise(mine, chosen),
      hasChoices: mine.groups.length > 0,
      problem: missing
        ? `Choose ${missing.name} for ${dish.itemName}.`
        : servedNow(mine.mealPeriods, windows, now).served
          ? null
          : `${dish.itemName} is not served now.${hours ? ` ${hours}` : ''}`,
    });
  }
  return lines;
}

/**
 * The checkout's `menuOptions`: once one dish has a pick, every dish with choices is sent, an empty list included.
 * With no pick at all nothing is sent, so the order can still use a coupon.
 */
export function checkoutMenuOptions(lines: ReadonlyMap<string, CartChoiceLine>): Record<string, string[]> | undefined {
  const withChoices = [...lines].filter(([, line]) => line.hasChoices);
  return withChoices.some(([, line]) => line.picks.length > 0)
    ? Object.fromEntries(withChoices.map(([id, line]) => [id, line.picks]))
    : undefined;
}
