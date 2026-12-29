import {apiClient} from '../../core/http/apiClient';
import {toAppApiError} from '../../core/http/apiError';
import {formatPrice} from '../../shared/format/rupees';

const BASE = '/api/v1/advanced/group-orders';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const GROUP_NAME_LIMIT = 40;
export const GROUP_TITLE_LIMIT = 60;
export const GROUP_LINE_MAX = 20;

export type GroupOrderStatus = 'OPEN' | 'LOCKED' | 'CHECKED_OUT' | 'CANCELLED' | 'OTHER';
export interface GroupOrderItem {
  menuItemId: string;
  itemName: string;
  quantity: number;
  lineTotalPaise: number;
}
export interface GroupOrderPerson {
  participantId: string;
  displayName: string;
  host: boolean;
  you: boolean;
  items: GroupOrderItem[];
  subtotalPaise: number;
}
export interface GroupOrderSummary {
  id: string;
  kitchenId: string;
  title: string;
  status: GroupOrderStatus;
  joinUntil: string | null;
  youAreHost: boolean;
}
export interface GroupOrder extends GroupOrderSummary {
  joinCode: string;
  version: number;
  people: GroupOrderPerson[];
  subtotalPaise: number;
}

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
const id = (value: unknown): string | null => (typeof value === 'string' && UUID.test(value) ? value : null);
const whole = (value: unknown): number => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0);
const STATUSES = ['OPEN', 'LOCKED', 'CHECKED_OUT', 'CANCELLED'];

export function parseGroupOrderSummary(value: unknown): GroupOrderSummary | null {
  const raw = record(value);
  const groupId = id(raw?.id);
  const kitchenId = id(raw?.kitchenId);
  if (!raw || !groupId || !kitchenId) {
    return null;
  }
  return {
    id: groupId,
    kitchenId,
    title: typeof raw.title === 'string' && raw.title ? raw.title : 'Group order',
    status: STATUSES.includes(raw.status as string) ? (raw.status as GroupOrderStatus) : 'OTHER',
    joinUntil: typeof raw.joinUntil === 'string' && Number.isFinite(Date.parse(raw.joinUntil)) ? raw.joinUntil : null,
    youAreHost: raw.youAreHost === true,
  };
}

export function parseGroupOrder(value: unknown): GroupOrder | null {
  const summary = parseGroupOrderSummary(value);
  const raw = record(value);
  if (!summary || !raw || typeof raw.joinCode !== 'string' || !Array.isArray(raw.participants)) {
    return null;
  }
  const people: GroupOrderPerson[] = [];
  for (const entry of raw.participants) {
    const person = record(entry);
    const participantId = id(person?.participantId);
    if (!person || !participantId || !Array.isArray(person.items)) {
      return null;
    }
    const items: GroupOrderItem[] = [];
    for (const line of person.items) {
      const item = record(line);
      const menuItemId = id(item?.menuItemId);
      if (!item || !menuItemId) {
        return null;
      }
      items.push({
        menuItemId,
        itemName: typeof item.itemName === 'string' && item.itemName ? item.itemName : 'Dish',
        quantity: whole(item.quantity),
        lineTotalPaise: whole(item.lineTotalPaise),
      });
    }
    people.push({
      participantId,
      displayName: typeof person.displayName === 'string' && person.displayName ? person.displayName : 'Friend',
      host: person.role === 'HOST',
      you: person.you === true,
      items,
      subtotalPaise: whole(person.subtotalPaise),
    });
  }
  return {...summary, joinCode: raw.joinCode, version: whole(raw.version), people, subtotalPaise: whole(raw.subtotalPaise)};
}

function group(value: unknown): GroupOrder {
  const parsed = parseGroupOrder(value);
  if (!parsed) throw new Error('GROUP_ORDER_INVALID_RESPONSE');
  return parsed;
}
const route = (groupId: string) => `${BASE}/${encodeURIComponent(groupId)}`;
const ifMatch = (version: number) => ({headers: {'If-Match': `"${version}"`}});

/** The server's own reason for a refused group action (full, locked, closed, host only, dish not available), else `fallback`. */
export function groupFailureText(failure: unknown, fallback: string): string {
  const error = toAppApiError(failure);
  return ([403, 409, 422].includes(error.status ?? 0) && error.backendMessage) || fallback;
}
export const groupFailureCode = (failure: unknown) => toAppApiError(failure).code;

export const groupOrdersApi = {
  /** The person's group orders that are still running. */
  async mine(): Promise<GroupOrderSummary[]> {
    const {data} = await apiClient.get<unknown>(BASE);
    const parsed = Array.isArray(data) ? data.map(parseGroupOrderSummary).filter((item): item is GroupOrderSummary => item !== null) : null;
    if (!parsed) throw new Error('GROUP_ORDER_INVALID_RESPONSE');
    return parsed.filter(item => item.status === 'OPEN' || item.status === 'LOCKED');
  },
  async start(kitchenId: string, title: string, hostDisplayName: string): Promise<GroupOrder> {
    return group(
      (
        await apiClient.post<unknown>(BASE, {
          kitchenId,
          title: title.trim().slice(0, GROUP_TITLE_LIMIT),
          ...(hostDisplayName.trim() ? {hostDisplayName: hostDisplayName.trim()} : {}),
        })
      ).data,
    );
  },
  async join(code: string, displayName: string): Promise<GroupOrder> {
    return group(
      (
        await apiClient.post<unknown>(`${BASE}/join`, {
          code: code.trim().toUpperCase(),
          ...(displayName.trim() ? {displayName: displayName.trim()} : {}),
        })
      ).data,
    );
  },
  async get(groupId: string): Promise<GroupOrder> {
    return group((await apiClient.get<unknown>(route(groupId))).data);
  },
  /** Sets how many of a dish the caller wants; 0 takes it out. */
  async setMyItem(groupId: string, menuItemId: string, quantity: number): Promise<GroupOrder> {
    const item = `${route(groupId)}/my-items/${encodeURIComponent(menuItemId)}`;
    return group((quantity > 0 ? await apiClient.put<unknown>(item, {quantity}) : await apiClient.delete<unknown>(item)).data);
  },
  async lock(groupId: string, version: number): Promise<GroupOrder> {
    return group((await apiClient.post<unknown>(`${route(groupId)}/lock`, undefined, ifMatch(version))).data);
  },
  /** Lets people join and change dishes again, for half an hour. */
  async unlock(groupId: string, version: number): Promise<GroupOrder> {
    return group((await apiClient.post<unknown>(`${route(groupId)}/unlock`, {joinWindowMinutes: 30}, ifMatch(version))).data);
  },
  async cancel(groupId: string, version: number): Promise<void> {
    await apiClient.post<unknown>(`${route(groupId)}/cancel`, undefined, ifMatch(version));
  },
  async leave(groupId: string): Promise<void> {
    await apiClient.post<unknown>(`${route(groupId)}/leave`);
  },
  async removePerson(groupId: string, participantId: string, version: number): Promise<GroupOrder> {
    return group(
      (await apiClient.delete<unknown>(`${route(groupId)}/participants/${encodeURIComponent(participantId)}`, ifMatch(version))).data,
    );
  },
  /** Puts every person's dishes into the host's own cart; the host then pays in the normal cart. */
  async checkout(groupId: string, version: number, replaceCart: boolean): Promise<void> {
    await apiClient.post<unknown>(`${route(groupId)}/checkout`, {applyToCart: true, replaceCart}, ifMatch(version));
  },
};

export const groupMoney = (paise: number) => formatPrice(paise / 100);

/** "Open for 42 min" / "Open for 2 h 5 min"; empty once the time has passed or is unknown. */
export function timeLeftText(joinUntil: string | null, now = Date.now()): string {
  const minutes = joinUntil ? Math.ceil((Date.parse(joinUntil) - now) / 60_000) : 0;
  if (minutes <= 0) {
    return '';
  }
  return minutes < 60 ? `Open for ${minutes} min` : `Open for ${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}
