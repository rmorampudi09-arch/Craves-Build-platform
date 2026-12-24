import {useEffect, useSyncExternalStore} from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'craves:dish-picks:v1';
const KEEP = 60;

export type DishPicks = Readonly<Record<string, readonly string[]>>;
const NONE: DishPicks = {};

let picks: DishPicks | null = null;
let loading: Promise<void> | null = null;
let checkoutRefuses = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(listener => listener());

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function read(): Promise<DishPicks> {
  try {
    const parsed: unknown = JSON.parse((await AsyncStorage.getItem(KEY)) ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NONE;
    }
    return Object.fromEntries(
      Object.entries(parsed).flatMap(([id, value]) =>
        Array.isArray(value) ? [[id, value.filter((entry): entry is string => typeof entry === 'string')]] : [],
      ),
    );
  } catch {
    return NONE;
  }
}

function load(): Promise<void> {
  loading ??= read().then(saved => {
    // Something picked while the phone was still reading wins over what it had.
    picks = {...saved, ...picks};
    notify();
  });
  return loading;
}

function write(next: DishPicks) {
  picks = Object.fromEntries(Object.entries(next).slice(-KEEP));
  notify();
  // Storage trouble only means the picks are asked again after a restart.
  AsyncStorage.setItem(KEY, JSON.stringify(picks)).catch(() => undefined);
}

/**
 * What the customer picked for each dish. The server's cart holds a dish once and knows nothing of its choices, so
 * they live on the phone, by dish, until the order is placed.
 */
export const dishPicks = {
  async set(menuItemId: string, choiceIds: readonly string[]): Promise<void> {
    await load();
    // Written last, so the newest picks are the ones KEEP leaves.
    const others = Object.entries(picks ?? NONE).filter(([id]) => id !== menuItemId);
    write({...Object.fromEntries(others), [menuItemId]: [...choiceIds]});
  },
  async forget(menuItemIds: readonly string[]): Promise<void> {
    await load();
    write(Object.fromEntries(Object.entries(picks ?? NONE).filter(([id]) => !menuItemIds.includes(id))));
  },
  /** Signing out: the next person on this phone starts without them. */
  async clear(): Promise<void> {
    picks = NONE;
    notify();
    await AsyncStorage.removeItem(KEY);
  },
  resetForTests(): void {
    picks = null;
    loading = null;
    checkoutRefuses = false;
  },
};

export function useDishPicks(): DishPicks {
  useEffect(() => {
    load().catch(() => undefined);
  }, []);
  return useSyncExternalStore(subscribe, () => picks ?? NONE);
}

/**
 * The order side has its own switch, and only its refusal (MENU_OPTIONS_NOT_ENABLED) tells the app it is off. After one
 * refusal the app stops offering choices until it is restarted, so the same cart can be ordered without them.
 */
export function markCheckoutRefusesOptions(): void {
  checkoutRefuses = true;
  notify();
}
export function useCheckoutRefusesOptions(): boolean {
  return useSyncExternalStore(subscribe, () => checkoutRefuses);
}
