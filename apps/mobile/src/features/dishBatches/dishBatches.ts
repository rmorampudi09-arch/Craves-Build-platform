import React from 'react';
import {uuid} from 'expo-modules-core';
import {isAdvancedFeatureOn, useAdvancedFeature} from '../../core/advanced/advancedFeatures';
import {apiClient} from '../../core/http/apiClient';
import {AppApiError, toAppApiError} from '../../core/http/apiError';
import {publicApiClient} from '../../core/http/transport';

const BASE = '/api/v1/advanced/kitchen-capacity';
/** The checkout takes at most three holds. */
export const HOLDS_MAX = 3;
export const PORTIONS_MAX = 1000;

/** A batch as customers see it. */
export interface DishBatch {
  id: string;
  menuItemId: string;
  portions: number;
  remaining: number;
  orderCutoff: string | null;
  readyAt: string | null;
  open: boolean;
}
/** A batch as its chef sees it. */
export interface ChefBatch extends Omit<DishBatch, 'open'> {
  held: number;
  confirmed: number;
  status: 'OPEN' | 'CLOSED';
  version: number;
}
export interface BatchHold {
  holdId: string;
  menuItemId: string;
}

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
const whole = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
const instant = (value: unknown): string | null =>
  typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;

function parseCommon(value: unknown): (Omit<DishBatch, 'open'> & {raw: Record<string, unknown>}) | null {
  const raw = record(value);
  const portions = whole(raw?.portions);
  const remaining = whole(raw?.remaining);
  if (!raw || typeof raw.id !== 'string' || typeof raw.menuItemId !== 'string' || portions === null || remaining === null) {
    return null;
  }
  return {
    raw,
    id: raw.id,
    menuItemId: raw.menuItemId,
    portions,
    remaining,
    orderCutoff: instant(raw.orderCutoff),
    readyAt: instant(raw.readyAt),
  };
}

export function parseDishBatches(value: unknown): DishBatch[] {
  if (!Array.isArray(value)) throw new Error('DISH_BATCHES_INVALID_RESPONSE');
  return value.flatMap(entry => {
    const common = parseCommon(entry);
    if (!common) {
      return [];
    }
    const {raw, ...batch} = common;
    return [{...batch, open: raw.open === true}];
  });
}

export function parseChefBatch(value: unknown): ChefBatch | null {
  const common = parseCommon(value);
  if (!common) {
    return null;
  }
  const {raw, ...batch} = common;
  return {
    ...batch,
    held: whole(raw.held) ?? 0,
    confirmed: whole(raw.confirmed) ?? 0,
    status: raw.status === 'OPEN' ? 'OPEN' : 'CLOSED',
    version: whole(raw.version) ?? 0,
  };
}

/** Today's date in India, where every kitchen is, as the server's `serviceDate`. */
export function indiaDate(now: number): string {
  return new Date(now + 330 * 60_000).toISOString().slice(0, 10);
}
/** "1:00 pm" today in India becomes an exact moment. `minutes` counts from midnight. */
export function indiaMoment(date: string, minutes: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + (minutes - 330) * 60_000).toISOString();
}
/** "1 pm", "12:30 pm": a moment on the kitchen's clock. */
export function batchClock(iso: string): string {
  const india = new Date(Date.parse(iso) + 330 * 60_000);
  const hour = india.getUTCHours();
  const minute = india.getUTCMinutes();
  return `${hour % 12 || 12}${minute ? `:${String(minute).padStart(2, '0')}` : ''} ${hour < 12 ? 'am' : 'pm'}`;
}

export interface BatchState {
  /** False when the dish is cooked in batches today and none takes orders. */
  canOrder: boolean;
  remaining: number;
  text: string;
  /** "Order by 12:30 pm". */
  orderBy: string | null;
}

/** What the dish page says about today's batches; null when the dish is not cooked in batches today. */
export function batchState(batches: readonly DishBatch[]): BatchState | null {
  if (!batches.length) {
    return null;
  }
  const open = batches
    .filter(batch => batch.open && batch.remaining > 0)
    .sort((a, b) => (a.readyAt ?? '9').localeCompare(b.readyAt ?? '9'))[0];
  if (open) {
    return {
      canOrder: true,
      remaining: open.remaining,
      text: `${open.remaining} of ${open.portions} left${open.readyAt ? `, ready ${batchClock(open.readyAt)}` : ''}`,
      orderBy: open.orderCutoff ? `Order by ${batchClock(open.orderCutoff)}` : null,
    };
  }
  const soldOut = batches.every(batch => batch.remaining === 0);
  return {canOrder: false, remaining: 0, text: soldOut ? 'Today’s batch is sold out' : 'Today’s batch is closed for orders', orderBy: null};
}

export const dishBatchesApi = {
  async today(menuItemId: string, signal?: AbortSignal): Promise<DishBatch[]> {
    return parseDishBatches(
      (await publicApiClient.get<unknown>(`${BASE}/menu-items/${encodeURIComponent(menuItemId)}/batches`, {signal})).data,
    );
  },
  async hold(batchId: string, portions: number): Promise<string> {
    const {data} = await apiClient.post<unknown>(
      `${BASE}/batches/${encodeURIComponent(batchId)}/holds`,
      {portions},
      {headers: {'Idempotency-Key': uuid.v4()}},
    );
    const id = record(data)?.id;
    if (typeof id !== 'string') throw new Error('BATCH_HOLD_INVALID_RESPONSE');
    return id;
  },
  async release(holdId: string): Promise<void> {
    await apiClient.delete(`${BASE}/holds/${encodeURIComponent(holdId)}`);
  },

  async chefToday(now = Date.now()): Promise<ChefBatch[]> {
    const {data} = await apiClient.get<unknown>(`${BASE}/chef/batches`, {params: {date: indiaDate(now)}});
    if (!Array.isArray(data)) throw new Error('CHEF_BATCHES_INVALID_RESPONSE');
    return data.map(parseChefBatch).filter((batch): batch is ChefBatch => batch !== null);
  },
  async publish(input: {menuItemId: string; portions: number; serviceDate: string; orderCutoff: string; readyAt: string}): Promise<void> {
    await apiClient.post(`${BASE}/chef/batches`, input);
  },
  async close({id, portions, orderCutoff, readyAt, version}: ChefBatch): Promise<void> {
    await apiClient.put(`${BASE}/chef/batches/${encodeURIComponent(id)}`, {
      portions,
      orderCutoff,
      readyAt,
      status: 'CLOSED',
      expectedVersion: version,
    });
  },
};

/** Today's batches of one dish; null when it has none, the feature is off or they could not be read. */
export function useDishBatch(menuItemId: string): BatchState | null {
  const on = useAdvancedFeature('kitchen-capacity');
  const [loaded, setLoaded] = React.useState<{id: string; batches: DishBatch[]} | null>(null);
  React.useEffect(() => {
    if (!on) {
      return undefined;
    }
    const abort = new AbortController();
    dishBatchesApi.today(menuItemId, abort.signal).then(
      batches => abort.signal.aborted || setLoaded({id: menuItemId, batches}),
      () => undefined,
    );
    return () => abort.abort();
  }, [menuItemId, on]);
  return on && loaded?.id === menuItemId ? batchState(loaded.batches) : null;
}

const cannotOrder = (message: string) => new AppApiError('BATCH_NOT_AVAILABLE', message, 409);

async function holdOne(batch: DishBatch, itemName: string, portions: number): Promise<string> {
  try {
    return await dishBatchesApi.hold(batch.id, portions);
  } catch (cause) {
    const error = toAppApiError(cause);
    // An earlier try left a hold behind, maybe for another number of portions: give it back and hold again.
    if (error.code === 'HOLD_EXISTS' && error.details[0]) {
      await dishBatchesApi.release(error.details[0]);
      return dishBatchesApi.hold(batch.id, portions);
    }
    throw error.code === 'SOLD_OUT'
      ? cannotOrder(`There are not ${portions} portions of ${itemName} left. Lower the number and try again.`)
      : error;
  }
}

export function releaseBatchHolds(holds: readonly BatchHold[]): void {
  // A hold that cannot be given back runs out by itself after ten minutes.
  holds.forEach(hold => dishBatchesApi.release(hold.holdId).catch(() => undefined));
}

/**
 * Keeps the portions of every dish cooked in batches today, just before the order is made. Dishes without batches need
 * nothing. When one dish cannot be kept, the ones already kept are given back and the error says why.
 */
export async function takeBatchHolds(dishes: readonly {menuItemId: string; itemName: string; quantity: number}[]): Promise<BatchHold[]> {
  const found = await Promise.all(
    dishes.map(async dish => ({
      dish,
      // Not readable: order as usual, the server still refuses a dish it cannot sell.
      batches: await dishBatchesApi.today(dish.menuItemId).catch((): DishBatch[] => []),
    })),
  );
  const batched = found.filter(({batches}) => batches.length > 0);
  if (batched.length > HOLDS_MAX) {
    throw cannotOrder(`You can order up to ${HOLDS_MAX} small-batch dishes at a time. Take one out of your cart.`);
  }
  const holds: BatchHold[] = [];
  try {
    for (const {dish, batches} of batched) {
      const batch =
        batches.find(item => item.open && item.remaining >= dish.quantity) ?? batches.find(item => item.open && item.remaining > 0);
      if (!batch) {
        throw cannotOrder(`${dish.itemName}: ${batchState(batches)?.text ?? 'not available'}. Take it out of your cart.`);
      }
      holds.push({holdId: await holdOne(batch, dish.itemName, dish.quantity), menuItemId: dish.menuItemId});
    }
    return holds;
  } catch (error) {
    releaseBatchHolds(holds);
    throw error;
  }
}

// A hold lasts ten minutes; past nine it is taken again rather than sent just as it runs out.
const KEEP_MS = 9 * 60_000;
let ordersRefuse = false;
let kept: {key: string; holds: BatchHold[]; until: number} | null = null;

/**
 * The holds of the checkout being made. A try that got no answer sends the same holds again, so the server sees the same
 * request and never makes two orders.
 */
export const batchHoldKeeper = {
  async take(dishes: readonly {menuItemId: string; itemName: string; quantity: number}[], now = Date.now()): Promise<BatchHold[]> {
    if (ordersRefuse || !isAdvancedFeatureOn('kitchen-capacity')) {
      return [];
    }
    const key = dishes.map(dish => `${dish.menuItemId}:${dish.quantity}`).sort().join(',');
    if (kept && kept.key === key && kept.until > now) {
      return kept.holds;
    }
    batchHoldKeeper.release();
    const holds = await takeBatchHolds(dishes);
    kept = holds.length ? {key, holds, until: now + KEEP_MS} : null;
    return holds;
  },
  /** The checkout was refused: the portions go back to the batch. */
  release(): void {
    if (kept) {
      releaseBatchHolds(kept.holds);
      kept = null;
    }
  },
  /** Orders do not take holds (the order side has its own switch): give them back and keep none until a restart. */
  stop(): void {
    batchHoldKeeper.release();
    ordersRefuse = true;
  },
  resetForTests(): void {
    ordersRefuse = false;
    kept = null;
  },
  /** The checkout took them. */
  used(): void {
    kept = null;
  },
};
