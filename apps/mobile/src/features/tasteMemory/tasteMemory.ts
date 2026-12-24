import React from 'react';
import {useAdvancedFeature} from '../../core/advanced/advancedFeatures';
import {apiClient} from '../../core/http/apiClient';

const BASE = '/api/v1/advanced/taste-memory';
export const NOTE_MAX = 200;

export type Spice = 'MILD' | 'MEDIUM' | 'SPICY';
export type Oil = 'LESS' | 'REGULAR';
export interface TasteProfile {
  spice: Spice | null;
  oil: Oil | null;
  note: string;
}
export interface RememberedDish {
  menuItemId: string;
  choiceIds: string[];
}
export const EMPTY_TASTE: TasteProfile = {spice: null, oil: null, note: ''};

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

export function parseTasteProfile(value: unknown): TasteProfile | null {
  const raw = record(value);
  if (!raw) {
    return null;
  }
  return {
    spice: raw.spice === 'MILD' || raw.spice === 'MEDIUM' || raw.spice === 'SPICY' ? raw.spice : null,
    oil: raw.oil === 'LESS' || raw.oil === 'REGULAR' ? raw.oil : null,
    note: typeof raw.note === 'string' ? raw.note.slice(0, NOTE_MAX) : '',
  };
}

export function parseRememberedDishes(value: unknown): RememberedDish[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap(entry => {
    const raw = record(entry);
    return raw && typeof raw.menuItemId === 'string'
      ? [
          {
            menuItemId: raw.menuItemId,
            choiceIds: Array.isArray(raw.choiceIds) ? raw.choiceIds.filter((id): id is string => typeof id === 'string') : [],
          },
        ]
      : [];
  });
}

export const tasteMemoryApi = {
  async profile(): Promise<TasteProfile> {
    const parsed = parseTasteProfile((await apiClient.get<unknown>(`${BASE}/profile`)).data);
    if (!parsed) throw new Error('TASTE_PROFILE_INVALID_RESPONSE');
    return parsed;
  },
  async saveProfile({spice, oil, note}: TasteProfile): Promise<TasteProfile> {
    const parsed = parseTasteProfile((await apiClient.put<unknown>(`${BASE}/profile`, {spice, oil, note: note.trim() || null})).data);
    if (!parsed) throw new Error('TASTE_PROFILE_INVALID_RESPONSE');
    return parsed;
  },
  async dishes(): Promise<RememberedDish[]> {
    // shortcut: the newest 200 of at most 500 remembered dishes, add nextCursor paging if someone keeps more.
    const raw = record((await apiClient.get<unknown>(`${BASE}/menu-items`, {params: {limit: 200}})).data);
    if (!raw || !Array.isArray(raw.items)) throw new Error('TASTE_DISHES_INVALID_RESPONSE');
    return parseRememberedDishes(raw.items);
  },
  async dish(menuItemId: string): Promise<RememberedDish | null> {
    const {data} = await apiClient.post<unknown>(`${BASE}/menu-items/lookup`, {menuItemIds: [menuItemId]});
    return parseRememberedDishes(data).find(item => item.menuItemId === menuItemId) ?? null;
  },
  async remember(menuItemId: string, choiceIds: readonly string[]): Promise<void> {
    await apiClient.put(`${BASE}/menu-items/${encodeURIComponent(menuItemId)}`, {choiceIds});
  },
  async forget(menuItemId: string): Promise<void> {
    await apiClient.delete(`${BASE}/menu-items/${encodeURIComponent(menuItemId)}`);
  },
};

export interface DishMemoryModel {
  /** The server offers it and the dish's memory could be read. */
  available: boolean;
  /** What was picked last time; null when nothing is remembered. */
  choiceIds: readonly string[] | null;
}

/** What the signed-in customer asked to be remembered for one dish; `wanted` false (no choices on the dish) reads nothing. */
export function useDishMemory(menuItemId: string, wanted: boolean): DishMemoryModel {
  const on = useAdvancedFeature('taste-memory') && wanted;
  const [loaded, setLoaded] = React.useState<{id: string; dish: RememberedDish | null} | null>(null);
  React.useEffect(() => {
    if (!on) {
      return undefined;
    }
    let live = true;
    tasteMemoryApi.dish(menuItemId).then(
      dish => live && setLoaded({id: menuItemId, dish}),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [menuItemId, on]);
  const current = on && loaded?.id === menuItemId ? loaded : null;
  return {available: current !== null, choiceIds: current?.dish?.choiceIds ?? null};
}
