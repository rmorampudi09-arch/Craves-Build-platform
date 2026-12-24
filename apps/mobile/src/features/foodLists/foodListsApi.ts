import {apiClient} from '../../core/http/apiClient';
import {toAppApiError} from '../../core/http/apiError';
import {formatPrice} from '../../shared/format/rupees';

const BASE = '/api/v1/advanced/food-lists';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const FOOD_LIST_NAME_LIMIT = 60;

export interface FoodListSummary {
  id: string;
  name: string;
  itemCount: number;
  version: number;
}
export interface FoodListItem {
  menuItemId: string;
  itemName: string;
  /** AVAILABLE: can be ordered now. UNAVAILABLE: not now. UNKNOWN: the server could not check. */
  availability: 'AVAILABLE' | 'UNAVAILABLE' | 'UNKNOWN';
  pricePaise: number | null;
}
export interface FoodListDetail extends FoodListSummary {
  items: FoodListItem[];
}

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
const whole = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;

export function parseFoodListSummary(value: unknown): FoodListSummary | null {
  const raw = record(value);
  const itemCount = whole(raw?.itemCount);
  const version = whole(raw?.version);
  return raw && typeof raw.id === 'string' && UUID.test(raw.id) && typeof raw.name === 'string' && raw.name && itemCount !== null && version !== null
    ? {id: raw.id, name: raw.name, itemCount, version}
    : null;
}

export function parseFoodListDetail(value: unknown): FoodListDetail | null {
  const summary = parseFoodListSummary(value);
  const rawItems = record(value)?.items;
  if (!summary || !Array.isArray(rawItems)) {
    return null;
  }
  const items: FoodListItem[] = [];
  for (const entry of rawItems) {
    const raw = record(entry);
    if (!raw || typeof raw.menuItemId !== 'string' || !UUID.test(raw.menuItemId)) {
      return null;
    }
    items.push({
      menuItemId: raw.menuItemId,
      // A dish the kitchen has since removed can come back without its name.
      itemName: typeof raw.itemName === 'string' && raw.itemName ? raw.itemName : 'Dish',
      availability: raw.availability === 'AVAILABLE' || raw.availability === 'UNAVAILABLE' ? raw.availability : 'UNKNOWN',
      pricePaise: whole(raw.pricePaise),
    });
  }
  return {...summary, items};
}

function detail(value: unknown): FoodListDetail {
  const parsed = parseFoodListDetail(value);
  if (!parsed) throw new Error('FOOD_LIST_INVALID_RESPONSE');
  return parsed;
}

const route = (listId: string) => `${BASE}/${encodeURIComponent(listId)}`;
const itemRoute = (listId: string, menuItemId: string) => `${route(listId)}/items/${encodeURIComponent(menuItemId)}`;

/**
 * The words for a failed list action: the server's own for the limits and name clashes it explains
 * ("You can keep up to 50 lists", "You already have a list with this name"), else `fallback`.
 */
export function foodListFailureText(failure: unknown, fallback: string): string {
  const error = toAppApiError(failure);
  return (error.status === 409 && error.backendMessage) || fallback;
}

export const foodListsApi = {
  async lists(): Promise<FoodListSummary[]> {
    const {data} = await apiClient.get<unknown>(BASE);
    const parsed = Array.isArray(data) ? data.map(parseFoodListSummary) : null;
    if (!parsed || parsed.some(item => item === null)) throw new Error('FOOD_LIST_INVALID_RESPONSE');
    return parsed as FoodListSummary[];
  },
  async create(name: string): Promise<FoodListDetail> {
    return detail((await apiClient.post<unknown>(BASE, {name: name.trim()})).data);
  },
  async detail(listId: string): Promise<FoodListDetail> {
    return detail((await apiClient.get<unknown>(route(listId))).data);
  },
  async rename(listId: string, name: string, version: number): Promise<FoodListDetail> {
    return detail(
      (await apiClient.patch<unknown>(route(listId), {name: name.trim()}, {headers: {'If-Match': `"${version}"`}})).data,
    );
  },
  async remove(listId: string): Promise<void> {
    await apiClient.delete(route(listId));
  },
  /** Adds the dish; a dish already in the list stays once. */
  async addItem(listId: string, menuItemId: string): Promise<FoodListDetail> {
    return detail((await apiClient.put<unknown>(itemRoute(listId, menuItemId), {})).data);
  },
  async removeItem(listId: string, menuItemId: string): Promise<FoodListDetail> {
    return detail((await apiClient.delete<unknown>(itemRoute(listId, menuItemId))).data);
  },
};

export const dishCountText = (count: number) => (count === 1 ? '1 dish' : `${count} dishes`);
export const listPrice = (paise: number) => formatPrice(paise / 100);
