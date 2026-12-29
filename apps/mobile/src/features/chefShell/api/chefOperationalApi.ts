import {httpClient} from '../../../core/http/httpClient';
import {orderChoicesText} from '../../menuOptions/domain/menuOptions';
import {shortCustomerName} from '../domain/chefFormat';
import {type ChefAcceptance, parseChefAcceptance} from '../../../shared/chefAcceptance/chefAcceptance';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_JAVA_INTEGER = 2_147_483_647;

export type ChefOperationalOrderStatus =
  | 'PAYMENT_PENDING'
  | 'PAID'
  | 'CHEF_ACCEPTANCE_PENDING'
  | 'CHEF_ACCEPTED'
  | 'PREPARING'
  | 'READY_FOR_PICKUP'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CHEF_REJECTED'
  | 'CANCELLED'
  | 'REFUND_PENDING'
  | 'REFUNDED'
  | 'REFUND_FAILED';

const ORDER_STATUSES = new Set<ChefOperationalOrderStatus>([
  'PAYMENT_PENDING',
  'PAID',
  'CHEF_ACCEPTANCE_PENDING',
  'CHEF_ACCEPTED',
  'PREPARING',
  'READY_FOR_PICKUP',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CHEF_REJECTED',
  'CANCELLED',
  'REFUND_PENDING',
  'REFUNDED',
  'REFUND_FAILED',
]);

export interface ChefOperationalOrderItemSummary {
  id: string;
  itemName: string;
  quantity: number;
  /** Present when the server sends it; ties the line to its dish. */
  menuItemId?: string;
  /** VEG, NON_VEG or EGG when the server sends it. */
  foodType?: string;
  /** "Spice: Hot": what the customer picked for this dish. */
  choicesText?: string;
}

/** The courier the delivery provider assigned; the whole object is absent until the server sends it. */
export interface ChefOperationalDeliveryPartner {
  name: string | null;
  phone: string | null;
  photoUrl: string | null;
  pickupEtaAt: string | null;
}

export interface ChefOperationalDeliverySummary {
  areaName: string | null;
  city: string;
}

export interface ChefOperationalOrder {
  id: string;
  status: ChefOperationalOrderStatus;
  kitchenName?: string | null;
  items?: ChefOperationalOrderItemSummary[];
  deliverySummary?: ChefOperationalDeliverySummary | null;
  prepTimeMinutes?: number | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  /** What the chef earns from the food in this order. Absent when the server does not send it. */
  foodSubtotal?: number;
  /** Deadline to accept or reject. Absent until the server sends it. */
  chefAcceptanceExpiresAt?: string;
  /** Acceptance times and clock offset. Absent on older servers or when malformed. */
  chefAcceptance?: ChefAcceptance;
  /** What the customer wrote at checkout. */
  customerNote?: string;
  deliveryPartner?: ChefOperationalDeliveryPartner;
  /** First name and last initial of the customer, such as "Priya S.". Never the full name. */
  customerName?: string;
  /** The checkout the customer paid in. Absent for a meal-plan order, which has none. */
  checkoutId?: string;
  /**
   * When the chef handed the order to the courier. Present (null until then) only when the server
   * supports the hand-over action, so the button shows only for `null`.
   */
  chefHandedOverAt?: string | null;
}

export interface ChefOperationalNotice {
  id: string;
  title: string;
  body: string;
  noticeType: string | null;
  targetType: string | null;
  targetId: string | null;
  readAt: string | null;
  createdAt: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function boundedString(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const normalized = value.trim();
  return normalized && normalized.length <= maxLength ? normalized : null;
}

function optionalString(value: unknown, maxLength: number): string | null {
  return value == null || value === '' ? null : boundedString(value, maxLength);
}

function validTimestamp(value: unknown, nullable = false): string | null {
  if (nullable && value == null) {
    return null;
  }
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    return null;
  }
  return value;
}

function optionalPositiveInteger(value: unknown): number | null {
  if (value == null) {
    return null;
  }
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isInteger(parsed) && parsed > 0 && parsed <= MAX_JAVA_INTEGER
    ? parsed
    : null;
}

function parseOrderItemSummary(
  value: unknown,
): ChefOperationalOrderItemSummary | null {
  const raw = asRecord(value);
  if (!raw) {
    return null;
  }
  const id = boundedString(raw.id, 64);
  const itemName = boundedString(raw.itemName, 180);
  const quantity = optionalPositiveInteger(raw.quantity);
  if (!id || !UUID_PATTERN.test(id) || !itemName || quantity === null) {
    return null;
  }
  const menuItemId = boundedString(raw.menuItemId, 64);
  const foodType = boundedString(raw.foodType, 40);
  const choicesText = orderChoicesText(raw.chosenOptions);
  return {
    id,
    itemName,
    quantity,
    ...(choicesText ? {choicesText} : {}),
    ...(menuItemId && UUID_PATTERN.test(menuItemId) ? {menuItemId} : {}),
    ...(foodType ? {foodType} : {}),
  };
}

function parseOrderItemSummaries(
  value: unknown,
): ChefOperationalOrderItemSummary[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .slice(0, 100)
    .map(parseOrderItemSummary)
    .filter((item): item is ChefOperationalOrderItemSummary => item !== null);
}

function parseDeliverySummary(
  value: unknown,
): ChefOperationalDeliverySummary | null {
  if (value == null) {
    return null;
  }
  const raw = asRecord(value);
  if (!raw) {
    return null;
  }
  const city = boundedString(raw.city, 120);
  if (!city) {
    return null;
  }
  return {
    areaName: optionalString(raw.areaName, 120),
    city,
  };
}

function parseDeliveryPartner(value: unknown): ChefOperationalDeliveryPartner | null {
  const raw = asRecord(value);
  if (!raw) {
    return null;
  }
  return {
    name: optionalString(raw.name, 120),
    phone: optionalString(raw.phone, 40),
    photoUrl: optionalString(raw.photoUrl, 500),
    pickupEtaAt: validTimestamp(raw.pickupEtaAt, true),
  };
}

/** Rupees from a JSON number or a plain decimal string; anything else (empty, boolean, negative, "1e3") is not money. */
function optionalMoney(value: unknown): number | null {
  const amount =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+(\.\d+)?$/.test(value.trim())
        ? Number(value)
        : NaN;
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

/** Fields the server adds over time: kept when valid, left out (never an error) otherwise. */
export function parseOptionalOrderFields(order: Record<string, unknown>): Partial<ChefOperationalOrder> {
  const foodSubtotal = optionalMoney(order.foodSubtotal);
  const chefAcceptanceExpiresAt = validTimestamp(order.chefAcceptanceExpiresAt, true);
  const chefAcceptance = parseChefAcceptance(order.chefAcceptance, Date.now());
  const customerNote = optionalString(order.chefNote, 500) ?? optionalString(order.customerNote, 500);
  const deliveryPartner = parseDeliveryPartner(order.deliveryPartner);
  const customerName = shortCustomerName(boundedString(asRecord(order.deliveryAddress)?.recipientName, 160));
  const checkoutId = boundedString(order.checkoutId, 64);
  // Absent means the server has no hand-over action; null means it has one and it is still to be done.
  const chefHandedOverAt =
    order.chefHandedOverAt === null ? null : validTimestamp(order.chefHandedOverAt) ?? undefined;
  return {
    ...(foodSubtotal !== null ? {foodSubtotal} : {}),
    ...(chefAcceptanceExpiresAt ? {chefAcceptanceExpiresAt} : {}),
    ...(chefAcceptance ? {chefAcceptance} : {}),
    ...(customerNote ? {customerNote} : {}),
    ...(deliveryPartner ? {deliveryPartner} : {}),
    ...(customerName ? {customerName} : {}),
    ...(checkoutId && UUID_PATTERN.test(checkoutId) ? {checkoutId} : {}),
    ...(chefHandedOverAt !== undefined ? {chefHandedOverAt} : {}),
  };
}

function parseOrder(value: unknown): ChefOperationalOrder | null {
  const order = asRecord(value);
  if (!order) {
    return null;
  }
  const id = boundedString(order.id, 64);
  const status = boundedString(order.status, 40) as ChefOperationalOrderStatus | null;
  const prepTimeMinutes = optionalPositiveInteger(order.prepTimeMinutes);
  const createdAt = validTimestamp(order.createdAt, true);
  const updatedAt = validTimestamp(order.updatedAt, true);
  const items = parseOrderItemSummaries(order.items);
  const deliverySummary = parseDeliverySummary(order.deliveryAddress);
  if (
    !id ||
    !UUID_PATTERN.test(id) ||
    !status ||
    !ORDER_STATUSES.has(status) ||
    (order.prepTimeMinutes != null && prepTimeMinutes === null) ||
    (order.createdAt != null && createdAt === null) ||
    (order.updatedAt != null && updatedAt === null)
  ) {
    return null;
  }
  return {
    id,
    status,
    kitchenName: optionalString(order.kitchenName, 180),
    items,
    deliverySummary,
    prepTimeMinutes,
    createdAt,
    updatedAt,
    ...parseOptionalOrderFields(order),
  };
}

function orderArrayFromResponse(value: unknown): unknown[] | null {
  if (Array.isArray(value)) {
    return value;
  }
  const wrapper = asRecord(value);
  if (!wrapper) {
    return null;
  }
  for (const key of ['orders', 'content', 'data'] as const) {
    if (Array.isArray(wrapper[key])) {
      return wrapper[key];
    }
  }
  const data = asRecord(wrapper.data);
  if (data) {
    for (const key of ['orders', 'content'] as const) {
      if (Array.isArray(data[key])) {
        return data[key];
      }
    }
  }
  return null;
}

export function parseChefOperationalOrders(
  value: unknown,
): ChefOperationalOrder[] | null {
  const rawOrders = orderArrayFromResponse(value);
  if (!rawOrders || rawOrders.length > 500) {
    return null;
  }
  const orders = rawOrders.map(parseOrder);
  return orders.some(order => order === null)
    ? null
    : (orders as ChefOperationalOrder[]);
}

function parseNotice(value: unknown): ChefOperationalNotice | null {
  const notice = asRecord(value);
  if (!notice) {
    return null;
  }
  const id = boundedString(notice.id, 64);
  const title = boundedString(notice.title, 200);
  const body = boundedString(notice.body, 2000);
  const createdAt = validTimestamp(notice.createdAt);
  if (!id || !UUID_PATTERN.test(id) || !title || !body || !createdAt) {
    return null;
  }

  const targetId = boundedString(notice.targetId, 64);
  if (targetId && !UUID_PATTERN.test(targetId)) {
    return null;
  }
  const readAt = validTimestamp(notice.readAt, true);
  if (notice.readAt != null && !readAt) {
    return null;
  }

  return {
    id,
    title,
    body,
    noticeType: boundedString(notice.noticeType, 80),
    targetType: boundedString(notice.targetType, 80),
    targetId,
    readAt,
    createdAt,
  };
}

export function parseChefOperationalNotices(
  value: unknown,
): ChefOperationalNotice[] | null {
  if (!Array.isArray(value) || value.length > 100) {
    return null;
  }
  const notices = value.map(parseNotice);
  return notices.some(notice => notice === null)
    ? null
    : (notices as ChefOperationalNotice[]);
}

export const chefOperationalApi = {
  async listOrders(signal?: AbortSignal): Promise<ChefOperationalOrder[]> {
    const response = await httpClient.get<unknown>('/api/v1/chef/orders', {
      signal,
      dedupeKey: 'chef-shell:orders',
    });
    const parsed = parseChefOperationalOrders(response);
    if (!parsed) {
      throw new Error('Chef orders returned an unsupported response.');
    }
    return parsed;
  },

  async listNotifications(
    signal?: AbortSignal,
  ): Promise<ChefOperationalNotice[]> {
    const response = await httpClient.get<unknown>('/api/v1/notifications/in-app', {
      // The server ignores role until it filters by it; the app filters too (isChefAudienceNotice).
      params: {limit: 100, role: 'CHEF'},
      signal,
      dedupeKey: 'chef-shell:notifications:100',
    });
    const parsed = parseChefOperationalNotices(response);
    if (!parsed) {
      throw new Error('Chef notifications returned an unsupported response.');
    }
    return parsed;
  },

  async markNotificationRead(
    noticeId: string,
    signal?: AbortSignal,
  ): Promise<void> {
    if (!UUID_PATTERN.test(noticeId)) {
      throw new Error('Notification ID must be a UUID.');
    }
    await httpClient.patch<void>(
      `/api/v1/notifications/in-app/${encodeURIComponent(noticeId)}/read`,
      undefined,
      {signal},
    );
  },
};
