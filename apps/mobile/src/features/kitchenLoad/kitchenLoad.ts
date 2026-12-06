import React from 'react';
import {useAdvancedFeature} from '../../core/advanced/advancedFeatures';
import {apiClient} from '../../core/http/apiClient';
import {publicApiClient} from '../../core/http/transport';

const BASE = '/api/v1/advanced/kitchen-capacity';

/** A chef's "we are busy" extra cooking time: minutes on top of every dish, until a time. */
export interface KitchenLoad {
  extraMinutes: number;
  /** ISO time it ends; null when the kitchen is not busy. */
  until: string | null;
}
export const NOT_BUSY: KitchenLoad = {extraMinutes: 0, until: null};
/** The chips the chef picks from. 0 is Off. */
export const BUSY_STEPS = [0, 10, 20, 30] as const;

export function parseKitchenLoad(value: unknown, now = Date.now()): KitchenLoad | null {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  const minutes = raw?.extraPrepMinutes;
  if (typeof minutes !== 'number' || !Number.isSafeInteger(minutes) || minutes < 0 || minutes > 180) {
    return null;
  }
  const until = typeof raw?.until === 'string' ? Date.parse(raw.until) : NaN;
  // Over, or no end given: not busy.
  return minutes > 0 && until > now ? {extraMinutes: minutes, until: new Date(until).toISOString()} : NOT_BUSY;
}

/**
 * When a busy time set now ends (owner's design, 2 Nov 2026): 9:00 pm today, or 3 hours from now once it is past
 * 8:00 pm. Always inside the server's 24-hour limit.
 */
export function busyUntil(now: Date): Date {
  const ninePm = new Date(now);
  ninePm.setHours(21, 0, 0, 0);
  return now.getHours() < 20 ? ninePm : new Date(now.getTime() + 3 * 60 * 60 * 1000);
}

export const kitchenLoadApi = {
  async get(kitchenId: string, signal?: AbortSignal): Promise<KitchenLoad> {
    const response = await publicApiClient.get<unknown>(`${BASE}/kitchens/${encodeURIComponent(kitchenId)}/load`, {signal});
    const parsed = parseKitchenLoad(response.data);
    if (!parsed) throw new Error('KITCHEN_LOAD_INVALID_RESPONSE');
    return parsed;
  },

  /** Sets the signed-in chef's own busy time; 0 minutes turns it off. */
  async set(extraMinutes: number, now = new Date()): Promise<KitchenLoad> {
    const response = await apiClient.put<unknown>(`${BASE}/chef/load`, {
      extraPrepMinutes: extraMinutes,
      // The server wants an end even for Off; any time ahead will do.
      until: busyUntil(now).toISOString(),
    });
    const parsed = parseKitchenLoad(response.data);
    if (!parsed) throw new Error('KITCHEN_LOAD_INVALID_RESPONSE');
    return parsed;
  },
};

/**
 * One kitchen's busy time, for the customer's kitchen page and the chef's own status. Off, unreadable or switched
 * off all read as not busy: nothing is shown and nothing is said.
 */
export function useKitchenLoad(kitchenId: string | null | undefined) {
  const on = useAdvancedFeature('kitchen-capacity');
  const [load, setLoad] = React.useState<KitchenLoad>(NOT_BUSY);

  React.useEffect(() => {
    setLoad(NOT_BUSY);
    if (!on || !kitchenId) {
      return undefined;
    }
    const abort = new AbortController();
    kitchenLoadApi.get(kitchenId, abort.signal).then(
      loaded => abort.signal.aborted || setLoad(loaded),
      () => undefined,
    );
    return () => abort.abort();
  }, [kitchenId, on]);

  // A busy time that ran out while the screen stayed open.
  const current = load.until && Date.parse(load.until) <= Date.now() ? NOT_BUSY : load;
  return {available: on && Boolean(kitchenId), load: current, setLoad};
}
