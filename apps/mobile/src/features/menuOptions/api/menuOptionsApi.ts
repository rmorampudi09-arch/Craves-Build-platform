import {apiClient} from '../../../core/http/apiClient';
import {toAppApiError} from '../../../core/http/apiError';
import {publicApiClient} from '../../../core/http/transport';
import {
  parseDishOptions,
  parseMealWindows,
  type DishOptions,
  type MealPeriod,
  type MealWindow,
} from '../domain/menuOptions';

const BASE = '/api/v1/advanced/menu-options';
const LOOKUP_MAX = 100;

export interface OptionsQuote {
  unitPricePaise: number;
  totalPaise: number;
}
/** A group as the chef saves it: known ids go back, new ones have none. */
export interface ChefOptionGroupInput {
  id?: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  choices: {id?: string; name: string; priceDeltaPaise: number; available: boolean}[];
}
export interface ChefDishOptionsInput {
  groups: ChefOptionGroupInput[];
  mealPeriods: MealPeriod[];
}

function dishOptions(value: unknown): DishOptions {
  const parsed = parseDishOptions(value);
  if (!parsed) throw new Error('MENU_OPTIONS_INVALID_RESPONSE');
  return parsed;
}
function mealWindows(value: unknown): MealWindow[] {
  const parsed = parseMealWindows(value);
  if (!parsed) throw new Error('MEAL_HOURS_INVALID_RESPONSE');
  return parsed;
}

export const menuOptionsApi = {
  /** Null when the dish has no choices and no meal hours. */
  async dish(menuItemId: string, signal?: AbortSignal): Promise<DishOptions | null> {
    try {
      return dishOptions((await publicApiClient.get<unknown>(`${BASE}/menu-items/${encodeURIComponent(menuItemId)}`, {signal})).data);
    } catch (error) {
      if (toAppApiError(error).status === 404) return null;
      throw error;
    }
  },
  /** Only the dishes that have choices or meal hours come back. */
  async lookup(menuItemIds: readonly string[], signal?: AbortSignal): Promise<DishOptions[]> {
    const response = await publicApiClient.post<unknown>(
      `${BASE}/menu-items/lookup`,
      {menuItemIds: menuItemIds.slice(0, LOOKUP_MAX)},
      {signal},
    );
    if (!Array.isArray(response.data)) throw new Error('MENU_OPTIONS_INVALID_RESPONSE');
    return response.data.map(parseDishOptions).filter((item): item is DishOptions => item !== null);
  },
  async mealHours(kitchenId: string, signal?: AbortSignal): Promise<MealWindow[]> {
    return mealWindows((await publicApiClient.get<unknown>(`${BASE}/kitchens/${encodeURIComponent(kitchenId)}/meal-periods`, {signal})).data);
  },
  /** The server's price for these picks; it also refuses picks the dish no longer sells. */
  async quote(menuItemId: string, quantity: number, choiceIds: readonly string[], signal?: AbortSignal): Promise<OptionsQuote> {
    const {data} = await apiClient.post<unknown>(`${BASE}/quote`, {menuItemId, quantity, choiceIds}, {signal});
    const raw = data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
    if (!Number.isSafeInteger(raw?.unitPricePaise) || !Number.isSafeInteger(raw?.totalPaise)) {
      throw new Error('MENU_OPTIONS_INVALID_RESPONSE');
    }
    return {unitPricePaise: raw!.unitPricePaise as number, totalPaise: raw!.totalPaise as number};
  },

  async chefDish(menuItemId: string): Promise<DishOptions> {
    return dishOptions((await apiClient.get<unknown>(`${BASE}/chef/menu-items/${encodeURIComponent(menuItemId)}`)).data);
  },
  /** `version` is the one that was loaded, so a change made on another phone is not overwritten. */
  async saveChefDish(menuItemId: string, input: ChefDishOptionsInput, version: number): Promise<DishOptions> {
    return dishOptions(
      (
        await apiClient.put<unknown>(`${BASE}/chef/menu-items/${encodeURIComponent(menuItemId)}`, input, {
          headers: {'If-Match': String(version)},
        })
      ).data,
    );
  },
  async chefMealHours(): Promise<MealWindow[]> {
    return mealWindows((await apiClient.get<unknown>(`${BASE}/chef/meal-periods`)).data);
  },
  async saveChefMealHours(periods: readonly MealWindow[]): Promise<MealWindow[]> {
    return mealWindows((await apiClient.put<unknown>(`${BASE}/chef/meal-periods`, {periods})).data);
  },
};
