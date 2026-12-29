import {apiClient} from '../../core/http/apiClient';
import {toAppApiError} from '../../core/http/apiError';
import {formatPrice} from '../../shared/format/rupees';
import {parseCheckoutSession} from '../checkout/api/checkoutApi';
import type {CheckoutSession} from '../checkout/domain/checkoutTypes';

const BASE = '/api/v1/advanced/bulk-orders';
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const HOUR = 3_600_000;
export const PARTY_NOTE_LIMIT = 500;
export const PARTY_REASON_LIMIT = 300;
export const PARTY_DISHES_MAX = 30;
/** A request may ask for more, but checkout takes at most this many of one dish, so more could never be paid. */
export const PARTY_PORTIONS_MAX = 1000;
/** The server's bound on one portion's price: ₹1,00,000. */
const UNIT_PRICE_MAX_PAISE = 10_000_000;

const STATUSES = ['REQUESTED', 'QUOTED', 'ACCEPTED', 'DECLINED', 'CANCELLED'] as const;
export type PartyStatus = (typeof STATUSES)[number];

/** Set by Craves staff; none of it has a default in the app. */
export interface PartyPolicy {
  minPortions: number;
  minLeadHours: number;
  maxDaysAhead: number;
  depositPercent: number;
}
export interface PartyDish {
  menuItemId: string;
  name: string;
  quantity: number;
  /** The menu price when the customer asked. */
  listPricePaise: number | null;
  /** The chef's price for one portion; null until the chef answers. */
  unitPricePaise: number | null;
}
export interface PartyRequest {
  id: string;
  kitchenId: string;
  eventAt: string;
  guests: number | null;
  notes: string | null;
  portions: number;
  dishes: PartyDish[];
  status: PartyStatus;
  /** The party's time or the price's time has passed. */
  expired: boolean;
  totalPaise: number | null;
  depositPaise: number | null;
  depositPercent: number | null;
  priceValidUntil: string | null;
  priceNote: string | null;
  declineReason: string | null;
  version: number;
  createdAt: string;
  /** The order placed from the accepted price. It exists before it is paid. */
  orderId: string | null;
}

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
const id = (value: unknown): string | null => (typeof value === 'string' && UUID.test(value) ? value : null);
const whole = (value: unknown): number | null => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null);
const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
const time = (value: unknown): string | null => (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null);

/** Whole paise; null while a dish has no price. */
export function dishesTotal(dishes: readonly {quantity: number; unitPricePaise: number | null}[]): number | null {
  let total = 0;
  for (const {quantity, unitPricePaise} of dishes) {
    if (unitPricePaise === null) {
      return null;
    }
    total += quantity * unitPricePaise;
  }
  return total;
}

export function parsePartyRequest(value: unknown): PartyRequest | null {
  const raw = record(value);
  const requestId = id(raw?.id);
  const kitchenId = id(raw?.kitchenId);
  const eventAt = time(raw?.eventAt);
  const createdAt = time(raw?.createdAt);
  const version = whole(raw?.version);
  const status = STATUSES.find(known => known === raw?.status);
  if (!raw || !requestId || !kitchenId || !eventAt || !createdAt || version === null || !status || !Array.isArray(raw.lines) || !raw.lines.length) {
    return null;
  }
  const dishes: PartyDish[] = [];
  for (const entry of raw.lines) {
    const line = record(entry);
    const menuItemId = id(line?.menuItemId);
    const quantity = whole(line?.quantity);
    if (!line || !menuItemId || !quantity) {
      return null;
    }
    dishes.push({
      menuItemId,
      name: text(line.name) ?? 'Dish',
      quantity,
      listPricePaise: whole(line.listPricePaise),
      unitPricePaise: whole(line.unitPricePaise),
    });
  }
  const totalPaise = whole(raw.totalPaise);
  // Nobody is asked to accept a price that is not the sum of its parts.
  if ((status === 'QUOTED' || status === 'ACCEPTED') && (totalPaise === null || totalPaise !== dishesTotal(dishes))) {
    return null;
  }
  return {
    id: requestId,
    kitchenId,
    eventAt,
    guests: whole(raw.guests) || null,
    notes: text(raw.notes),
    portions: dishes.reduce((sum, dish) => sum + dish.quantity, 0),
    dishes,
    status,
    expired: raw.expired === true,
    totalPaise,
    depositPaise: whole(raw.depositPaise),
    depositPercent: whole(raw.depositPercent),
    priceValidUntil: time(raw.quoteValidUntil),
    priceNote: text(raw.quoteNote),
    declineReason: text(raw.declineReason),
    version,
    createdAt,
    orderId: id(raw.orderId),
  };
}

export function parsePartyPolicy(value: unknown): PartyPolicy | null {
  const raw = record(value);
  const minPortions = whole(raw?.minPortions);
  const minLeadHours = whole(raw?.minLeadHours);
  const maxDaysAhead = whole(raw?.maxDaysAhead);
  const depositPercent = whole(raw?.depositPercent);
  return minPortions === null || minLeadHours === null || maxDaysAhead === null || depositPercent === null || depositPercent > 100
    ? null
    : {minPortions, minLeadHours, maxDaysAhead, depositPercent};
}

function sure<T>(parsed: T | null): T {
  if (parsed === null) throw new Error('PARTY_ORDER_INVALID_RESPONSE');
  return parsed;
}
const list = (value: unknown): PartyRequest[] =>
  sure(Array.isArray(value) ? value.map(parsePartyRequest).filter((item): item is PartyRequest => item !== null) : null);
const route = (requestId: string) => `${BASE}/${encodeURIComponent(requestId)}`;
const chefRoute = (requestId: string) => `${BASE}/chef/requests/${encodeURIComponent(requestId)}`;

/** Our words for the answers a person can meet; the server speaks of "bulk orders" and "quotes". */
export const PARTY_REASONS: Record<string, string> = {
  BELOW_MIN_PORTIONS: 'That is too few portions for a party order.',
  EVENT_TOO_SOON: 'That time is too soon. Choose a later one.',
  EVENT_TOO_FAR: 'That date is too far ahead. Choose an earlier one.',
  TOO_MANY_OPEN_REQUESTS: 'You have too many open party requests. Cancel one, or wait for an answer.',
  NOT_THIS_KITCHENS_DISHES: 'A dish you picked is not on the menu any more. Take it out and try again.',
  BULK_ORDERS_NOT_CONFIGURED: 'Party orders are not open yet.',
  VERSION_MISMATCH: 'This request changed. Check it and try again.',
  BULK_ORDER_NOT_QUOTED: 'This request changed. Check it and try again.',
  BULK_ORDER_NOT_FOUND: 'This request is not there any more.',
  QUOTE_EXPIRED: 'This price is no longer valid. The chef can send a new one.',
  BULK_ORDER_CLOSED: 'This request is closed. You can no longer send a price.',
  BULK_ORDER_ACCEPTED: 'The price was already accepted.',
  INVALID_VALID_UNTIL: 'Choose a time after now and before the party.',
  QUOTE_TOTAL_ZERO: 'The total must be more than ₹0.',
  BULK_ORDER_EVENT_PASSED: "The party's time has passed.",
  PARTY_ORDERS_NOT_ENABLED: 'Paying for party orders is not open yet.',
  PARTY_ORDER_TOO_LARGE: 'This party is too large to pay in the app. Ask Craves support for help.',
  PARTY_QUOTE_CHANGED: 'This price no longer matches the menu. Ask the chef for a new one.',
};

export interface NewPartyRequest {
  kitchenId: string;
  eventAt: string;
  guests?: number;
  notes?: string;
  items: {menuItemId: string; quantity: number}[];
}
export interface PartyPrice {
  lines: {menuItemId: string; unitPricePaise: number}[];
  validUntil: string;
  note?: string;
  expectedVersion: number;
}

export const partyOrdersApi = {
  /** null: staff have not opened party orders. */
  async policy(): Promise<PartyPolicy | null> {
    try {
      return sure(parsePartyPolicy((await apiClient.get<unknown>(`${BASE}/policy`)).data));
    } catch (failure) {
      if (toAppApiError(failure).code === 'BULK_POLICY_NOT_SET') return null;
      throw failure;
    }
  },
  /** Newest first. */
  async mine(): Promise<PartyRequest[]> {
    return list((await apiClient.get<unknown>(`${BASE}/mine`)).data);
  },
  /** Sending the same request again with the same key makes no second one. */
  async ask(request: NewPartyRequest, key: string): Promise<PartyRequest> {
    return sure(parsePartyRequest((await apiClient.post<unknown>(BASE, request, {headers: {'Idempotency-Key': key}})).data));
  },
  /** Agrees to the price of this version only. Nothing is charged; `checkout` follows. */
  async accept(requestId: string, expectedVersion: number): Promise<PartyRequest> {
    return sure(parsePartyRequest((await apiClient.post<unknown>(`${route(requestId)}/accept`, {expectedVersion})).data));
  },
  async cancel(requestId: string): Promise<PartyRequest> {
    return sure(parsePartyRequest((await apiClient.post<unknown>(`${route(requestId)}/cancel`)).data));
  },
  /** Turns an accepted request into its one checkout, ready to pay. Repeating it gives the same checkout, paid or not. */
  async checkout(requestId: string, deliveryAddressId: string, chefNote?: string): Promise<CheckoutSession> {
    const {data} = await apiClient.post<unknown>(`/api/v1/checkout/party-orders/${encodeURIComponent(requestId)}`, {
      deliveryAddressId,
      ...(chefNote?.trim() ? {chefNote: chefNote.trim()} : {}),
    });
    return sure(parseCheckoutSession(data));
  },
  async chefRequests(): Promise<PartyRequest[]> {
    return list((await apiClient.get<unknown>(`${BASE}/chef/requests`)).data);
  },
  async sendPrice(requestId: string, price: PartyPrice): Promise<PartyRequest> {
    return sure(parsePartyRequest((await apiClient.post<unknown>(`${chefRoute(requestId)}/quote`, price)).data));
  },
  /** The customer reads the reason. */
  async decline(requestId: string, reason: string): Promise<PartyRequest> {
    return sure(parsePartyRequest((await apiClient.post<unknown>(`${chefRoute(requestId)}/decline`, {reason: reason.trim()})).data));
  },
};

export const partyMoney = (paise: number) => formatPrice(paise / 100);

/** "200" or "199.50" as whole paise; null when it is not a price the server takes. */
export function rupeesToPaise(rupees: string): number | null {
  const match = /^(\d{1,6})(?:\.(\d{1,2}))?$/.exec(rupees.trim());
  const paise = match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : null;
  return paise !== null && paise <= UNIT_PRICE_MAX_PAISE ? paise : null;
}
/** 19950 as "199.50", for a price box. */
export const paiseToRupees = (paise: number): string =>
  `${Math.floor(paise / 100)}${paise % 100 ? `.${String(paise % 100).padStart(2, '0')}` : ''}`;

export const portionsText = (portions: number) => `${portions} ${portions === 1 ? 'portion' : 'portions'}`;
/** "2 days", "36 hours" */
export function noticeText(hours: number): string {
  const [count, unit] = hours % 24 === 0 ? [hours / 24, 'day'] : [hours, 'hour'];
  return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

/** What stops the customer from asking, or null when the request fits the rules. The server checks again. */
export function askProblem(draft: {eventAt: string | null; guests: string; portions: number}, policy: PartyPolicy, now = Date.now()): string | null {
  if (!draft.eventAt) {
    return 'Choose the date and time of the party.';
  }
  const eventAt = Date.parse(draft.eventAt);
  if (eventAt <= now) {
    return 'Choose a time that is still to come.';
  }
  if (eventAt < now + policy.minLeadHours * HOUR) {
    return `Choose a time at least ${noticeText(policy.minLeadHours)} from now.`;
  }
  if (eventAt > now + policy.maxDaysAhead * 24 * HOUR) {
    return `Choose a date within the next ${noticeText(policy.maxDaysAhead * 24)}.`;
  }
  const guests = Number(draft.guests);
  if (draft.guests && (guests < 1 || guests > 10_000)) {
    return 'Guests must be a number from 1 to 10,000.';
  }
  return draft.portions < policy.minPortions ? `Add at least ${portionsText(policy.minPortions)}.` : null;
}

/** What confirms the party. Empty when nothing is paid ahead. */
export function depositText(percent: number): string {
  return percent === 100 ? 'You pay the full price to confirm the party.' : percent > 0 ? `A ${percent}% deposit confirms the party.` : '';
}

export type PartyTone = 'neutral' | 'success' | 'warning' | 'error';
/** The short state on a request, for the customer or the chef. */
export function partyState(request: PartyRequest, who: 'customer' | 'chef', now = Date.now()): {label: string; tone: PartyTone} {
  const over = Date.parse(request.eventAt) <= now;
  switch (request.status) {
    case 'REQUESTED':
      return over
        ? {label: 'Date passed', tone: 'neutral'}
        : {label: who === 'chef' ? 'Needs your price' : 'Waiting for price', tone: 'warning'};
    case 'QUOTED':
      return over
        ? {label: 'Date passed', tone: 'neutral'}
        : request.expired
          ? {label: 'Price ended', tone: 'neutral'}
          : {label: who === 'chef' ? 'Price sent' : 'Price ready', tone: 'success'};
    case 'ACCEPTED':
      return who === 'customer' && !request.orderId && !over ? {label: 'Pay to confirm', tone: 'warning'} : {label: 'Accepted', tone: 'success'};
    case 'DECLINED':
      return {label: 'Declined', tone: 'error'};
    default:
      return {label: 'Cancelled', tone: 'neutral'};
  }
}
