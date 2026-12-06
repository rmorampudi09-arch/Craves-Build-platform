import {apiClient} from '../../../core/http/apiClient';
import {toAppApiError} from '../../../core/http/apiError';
import {publicApiClient} from '../../../core/http/transport';
import {ingredientNames, isAllergen, type Allergen, type FoodFactsDraft} from '../domain/foodFacts';

const BASE = '/api/v1/advanced/food-facts';
const chefRoute = (menuItemId: string) => `${BASE}/chef/menu-items/${encodeURIComponent(menuItemId)}`;

/** What a customer sees for one dish. */
export interface PublicFoodFacts {
  allergens: Allergen[];
  mayContain: Allergen[];
  ingredients: string[];
  /** The server's own line about who declared the facts and what to do with a severe allergy. */
  disclaimer: string;
}

/** What the chef saved; `version` null when the dish has no facts yet. */
export interface ChefFoodFacts {
  draft: FoodFactsDraft;
  version: number | null;
  /** Customers can see these facts. False for a draft whose publish step did not finish. */
  published: boolean;
  /** Plausibility notes from the server (codes); never block saving. */
  warnings: string[];
}

/** The facts changed on the server since the chef loaded them (412). */
export class FoodFactsConflictError extends Error {
  constructor() {
    super('FOOD_FACTS_CONFLICT');
    this.name = 'FoodFactsConflictError';
  }
}

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

function allergens(value: unknown): Allergen[] | null {
  // Absent means none; an unknown code means this app is older than the server's list, so the answer is not trusted.
  if (value == null) return [];
  return Array.isArray(value) && value.every(isAllergen) ? value : null;
}

function names(value: unknown): string[] | null {
  if (value == null) return [];
  if (!Array.isArray(value)) return null;
  const list = value.map(item => record(item)?.name);
  return list.every(name => typeof name === 'string') ? (list as string[]).filter(Boolean) : null;
}

export function parsePublicFoodFacts(value: unknown): PublicFoodFacts | null {
  const raw = record(value);
  const contains = raw && allergens(raw.allergens);
  const may = raw && allergens(raw.mayContain);
  const ingredients = raw && names(raw.ingredients);
  return raw && contains && may && ingredients
    ? {allergens: contains, mayContain: may, ingredients, disclaimer: typeof raw.disclaimer === 'string' ? raw.disclaimer : ''}
    : null;
}

export function parseChefFoodFacts(value: unknown): ChefFoodFacts | null {
  const raw = record(value);
  const content = raw && record(raw.content);
  const contains = content && allergens(content.allergens);
  const may = content && allergens(content.mayContain);
  const ingredients = content && names(content.ingredients);
  const version = raw?.version;
  if (!contains || !may || !ingredients || typeof version !== 'number' || !Number.isSafeInteger(version) || version < 0) {
    return null;
  }
  return {
    // Saved facts with no allergen are the chef's "None of these": the app never saves facts without that answer.
    draft: {allergens: contains, noneOfThese: contains.length === 0, mayContain: may, ingredients: ingredients.join(', ')},
    version,
    published: raw?.status === 'SUBMITTED' || raw?.status === 'VERIFIED',
    warnings: Array.isArray(raw?.warnings) ? raw.warnings.filter((item): item is string => typeof item === 'string') : [],
  };
}

const ifMatch = (version: number | null) => (version === null ? {} : {'If-Match': `"${version}"`});

function rethrow(error: unknown): never {
  if (toAppApiError(error).status === 412) throw new FoodFactsConflictError();
  throw error;
}

export const foodFactsApi = {
  /** Null when the dish has no published facts (404). */
  async publicFacts(menuItemId: string, signal?: AbortSignal): Promise<PublicFoodFacts | null> {
    let data: unknown;
    try {
      data = (await publicApiClient.get<unknown>(`${BASE}/menu-items/${encodeURIComponent(menuItemId)}`, {signal})).data;
    } catch (error) {
      if (toAppApiError(error).status === 404) return null;
      throw error;
    }
    const parsed = parsePublicFoodFacts(data);
    if (!parsed) throw new Error('FOOD_FACTS_INVALID_RESPONSE');
    return parsed;
  },

  /** Null when the chef has saved no facts for this dish (404). */
  async chefFacts(menuItemId: string): Promise<ChefFoodFacts | null> {
    let data: unknown;
    try {
      data = (await apiClient.get<unknown>(chefRoute(menuItemId))).data;
    } catch (error) {
      if (toAppApiError(error).status === 404) return null;
      throw error;
    }
    const parsed = parseChefFoodFacts(data);
    if (!parsed) throw new Error('FOOD_FACTS_INVALID_RESPONSE');
    return parsed;
  },

  /** Saves the draft and publishes it at once as "declared by the chef" (save, then submit, as the server asks). */
  async saveAndPublish(menuItemId: string, draft: FoodFactsDraft, version: number | null): Promise<ChefFoodFacts> {
    const route = chefRoute(menuItemId);
    try {
      const saved = parseChefFoodFacts(
        (
          await apiClient.put<unknown>(
            route,
            {
              source: 'CHEF_DECLARED',
              ingredients: ingredientNames(draft.ingredients).map(name => ({name})),
              allergens: draft.allergens,
              mayContain: draft.mayContain,
            },
            {headers: ifMatch(version)},
          )
        ).data,
      );
      if (!saved) throw new Error('FOOD_FACTS_INVALID_RESPONSE');
      const published = parseChefFoodFacts(
        (await apiClient.post<unknown>(`${route}/submit`, undefined, {headers: ifMatch(saved.version)})).data,
      );
      if (!published) throw new Error('FOOD_FACTS_INVALID_RESPONSE');
      return published;
    } catch (error) {
      rethrow(error);
    }
  },

  /** Takes the dish's facts away from customers. Already gone counts as done. */
  async remove(menuItemId: string): Promise<void> {
    try {
      await apiClient.delete(chefRoute(menuItemId));
    } catch (error) {
      if (toAppApiError(error).status !== 404) throw error;
    }
  },
};
