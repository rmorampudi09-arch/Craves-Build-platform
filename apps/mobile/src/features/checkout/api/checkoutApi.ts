import {AppApiError} from '../../../core/http/apiError';
import {httpClient} from '../../../core/http/httpClient';
import {
  PAYMENT_METHODS,
  type CheckoutDeliveryAddressSnapshot,
  type CheckoutMoney,
  type CheckoutOrderReference,
  type CheckoutOperationRequest,
  type CheckoutOperationResult,
  type CheckoutOrderStatus,
  type CheckoutSession,
  type CheckoutStatus,
  type PaymentMethod,
} from '../domain/checkoutTypes';

const RESOURCE_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// PostgreSQL accepts the full UUID text shape. Craves intentionally seeds
// backend-owned policy identifiers such as 20000000-0000-0000-0000-000000000001,
// whose version/variant nibbles are not RFC-generated resource UUIDs.
const POSTGRES_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const DECIMAL_PATTERN = /^\d+(?:\.\d+)?$/;
const CHECKOUT_STATUSES = new Set<CheckoutStatus>([
  'PAYMENT_PENDING',
  'PAID',
  'CANCELLED',
]);
const ORDER_STATUSES = new Set<CheckoutOrderStatus>([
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

function optionalBoundedString(
  value: unknown,
  maxLength: number,
): string | null | undefined {
  if (value == null || value === '') {
    return null;
  }
  if (typeof value !== 'string') {
    return undefined;
  }
  const normalized = value.trim();
  return normalized.length <= maxLength ? normalized || null : undefined;
}

function parseResourceUuid(value: unknown): string | null {
  const candidate = boundedString(value, 64);
  return candidate && RESOURCE_UUID_PATTERN.test(candidate) ? candidate : null;
}

function parsePostgresUuid(value: unknown): string | null {
  const candidate = boundedString(value, 64);
  return candidate && POSTGRES_UUID_PATTERN.test(candidate) ? candidate : null;
}

function parseCurrency(value: unknown): string | null {
  const candidate = boundedString(value, 3);
  return candidate && CURRENCY_PATTERN.test(candidate) ? candidate : null;
}

function parseDecimal(value: unknown): string | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) {
      return null;
    }
    const normalized = String(value);
    return DECIMAL_PATTERN.test(normalized) ? normalized : null;
  }

  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value.trim();
  return DECIMAL_PATTERN.test(normalized) ? normalized : null;
}

function parseCoordinate(
  value: unknown,
  minimum: number,
  maximum: number,
): number | null | undefined {
  if (value == null || value === '') {
    return null;
  }
  const numberValue =
    typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Number(value)
        : Number.NaN;
  return Number.isFinite(numberValue) &&
    numberValue >= minimum &&
    numberValue <= maximum
    ? numberValue
    : undefined;
}

function parseMoney(value: unknown, currency: string): CheckoutMoney | null {
  const amount = parseDecimal(value);
  return amount ? {amount, currency} : null;
}

function moneyInMinorUnits(money: CheckoutMoney): number | null {
  const [whole, fractional = ''] = money.amount.split('.');
  if (fractional.length > 2) return null;
  const wholeUnits = Number(whole);
  const minorUnits = Number(fractional.padEnd(2, '0') || '0');
  const total = wholeUnits * 100 + minorUnits;
  return Number.isSafeInteger(total) ? total : null;
}

function checkoutTotalsReconcile(
  foodSubtotal: CheckoutMoney,
  platformFee: CheckoutMoney,
  taxAmount: CheckoutMoney,
  deliveryFee: CheckoutMoney,
  grandTotal: CheckoutMoney,
): boolean {
  const amounts = [
    foodSubtotal,
    platformFee,
    taxAmount,
    deliveryFee,
    grandTotal,
  ].map(moneyInMinorUnits);
  if (amounts.some(amount => amount === null)) return false;
  const [food, platform, tax, delivery, total] = amounts as number[];
  return food + platform + tax + delivery === total;
}

function parseTimestamp(value: unknown): string | null {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : null;
}

function parseCheckoutStatus(value: unknown): CheckoutStatus | null {
  return typeof value === 'string' && CHECKOUT_STATUSES.has(value as CheckoutStatus)
    ? (value as CheckoutStatus)
    : null;
}

function parseOrderStatus(value: unknown): CheckoutOrderStatus | null {
  return typeof value === 'string' && ORDER_STATUSES.has(value as CheckoutOrderStatus)
    ? (value as CheckoutOrderStatus)
    : null;
}

function parseDeliveryAddressSnapshot(
  value: unknown,
  expectedAddressId: string,
): CheckoutDeliveryAddressSnapshot | null | undefined {
  if (value == null) {
    return null;
  }
  const address = asRecord(value);
  if (!address) {
    return undefined;
  }

  const sourceAddressId = parseResourceUuid(address.sourceAddressId);
  const recipientName = optionalBoundedString(address.recipientName, 160);
  const contactPhoneNumber = optionalBoundedString(address.contactPhoneNumber, 32);
  const addressLine1 = optionalBoundedString(address.addressLine1, 250);
  const addressLine2 = optionalBoundedString(address.addressLine2, 250);
  const landmark = optionalBoundedString(address.landmark, 240);
  const areaName = optionalBoundedString(address.areaName, 160);
  const city = optionalBoundedString(address.city, 120);
  const state = optionalBoundedString(address.state, 120);
  const postalCode = optionalBoundedString(address.postalCode, 32);
  const latitude = parseCoordinate(address.latitude, -90, 90);
  const longitude = parseCoordinate(address.longitude, -180, 180);

  if (
    sourceAddressId !== expectedAddressId ||
    recipientName === undefined ||
    contactPhoneNumber === undefined ||
    addressLine1 === undefined ||
    addressLine2 === undefined ||
    landmark === undefined ||
    areaName === undefined ||
    city === undefined ||
    state === undefined ||
    postalCode === undefined ||
    latitude === undefined ||
    longitude === undefined ||
    (latitude === null) !== (longitude === null)
  ) {
    return undefined;
  }

  return {
    sourceAddressId,
    recipientName,
    contactPhoneNumber,
    addressLine1,
    addressLine2,
    landmark,
    areaName,
    city,
    state,
    postalCode,
    latitude,
    longitude,
  };
}

function parseOrderReference(
  value: unknown,
  expectedCheckoutId: string,
): CheckoutOrderReference | null {
  const order = asRecord(value);
  if (!order) {
    return null;
  }

  const orderId = parseResourceUuid(order.id);
  const checkoutId = parseResourceUuid(order.checkoutId);
  const status = parseOrderStatus(order.status);
  if (!orderId || checkoutId !== expectedCheckoutId || !status) {
    return null;
  }

  return {orderId, checkoutId, status};
}

export function parseCheckoutSession(value: unknown): CheckoutSession | null {
  const checkout = asRecord(value);
  if (!checkout || !Array.isArray(checkout.orders)) {
    return null;
  }

  const checkoutId = parseResourceUuid(checkout.id);
  const customerIdentityId = parseResourceUuid(checkout.customerIdentityId);
  const status = parseCheckoutStatus(checkout.status);
  const currency = parseCurrency(checkout.currency);
  const chargePolicyId = parsePostgresUuid(checkout.chargePolicyId);
  const deliveryAddressId = parseResourceUuid(checkout.deliveryAddressId);
  const createdAt = parseTimestamp(checkout.createdAt);

  if (
    !checkoutId ||
    !customerIdentityId ||
    !status ||
    !currency ||
    !chargePolicyId ||
    !deliveryAddressId ||
    !createdAt
  ) {
    return null;
  }

  const foodSubtotal = parseMoney(checkout.foodSubtotal, currency);
  const platformFee = parseMoney(checkout.platformFee, currency);
  const taxAmount = parseMoney(checkout.taxAmount, currency);
  const deliveryFee = parseMoney(checkout.deliveryFee, currency);
  const grandTotal = parseMoney(checkout.grandTotal, currency);
  if (!foodSubtotal || !platformFee || !taxAmount || !deliveryFee || !grandTotal) {
    return null;
  }
  if (
    !checkoutTotalsReconcile(
      foodSubtotal,
      platformFee,
      taxAmount,
      deliveryFee,
      grandTotal,
    )
  ) {
    return null;
  }

  const deliveryAddress = parseDeliveryAddressSnapshot(
    checkout.deliveryAddress,
    deliveryAddressId,
  );
  if (deliveryAddress === undefined) {
    return null;
  }

  const orders: CheckoutOrderReference[] = [];
  for (const valueOfOrder of checkout.orders) {
    const order = parseOrderReference(valueOfOrder, checkoutId);
    if (!order) {
      return null;
    }
    orders.push(order);
  }

  return {
    checkoutId,
    customerIdentityId,
    status,
    currency,
    foodSubtotal,
    platformFee,
    taxAmount,
    deliveryFee,
    grandTotal,
    chargePolicyId,
    deliveryAddressId,
    deliveryAddress,
    orders,
    createdAt,
  };
}

export function parseCheckoutOperationResult(
  value: unknown,
): CheckoutOperationResult | null {
  const operation = asRecord(value);
  if (!operation) return null;

  const operationId = parseResourceUuid(operation.operationId);
  const checkoutId = parseResourceUuid(operation.checkoutId);
  if (!operationId || !checkoutId || operation.status !== 'SUCCEEDED') {
    return null;
  }

  return {operationId, status: 'SUCCEEDED', checkoutId};
}

function requireCheckoutOperationResult(
  value: unknown,
  expectedOperationId: string,
): CheckoutOperationResult {
  const operation = parseCheckoutOperationResult(value);
  if (!operation || operation.operationId !== expectedOperationId) {
    throw new AppApiError(
      'CHECKOUT_OPERATION_INVALID_RESPONSE',
      'Checkout recovery information could not be verified. Please try again.',
    );
  }
  return operation;
}

function requireExpectedCart(request: CheckoutOperationRequest): void {
  requireUuid(
    request.expectedCart.cartId,
    'CHECKOUT_INVALID_CART_ID',
    'Refresh your cart before checkout.',
  );
  if (
    !Array.isArray(request.expectedCart.items) ||
    request.expectedCart.items.length < 1 ||
    request.expectedCart.items.length > 200
  ) {
    throw new AppApiError(
      'CHECKOUT_INVALID_CART_SNAPSHOT',
      'Refresh your cart before checkout.',
    );
  }

  for (const item of request.expectedCart.items) {
    requireUuid(
      item.id,
      'CHECKOUT_INVALID_CART_ITEM_ID',
      'A cart item could not be verified. Refresh your cart and try again.',
    );
    if (
      !Number.isSafeInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > 100
    ) {
      throw new AppApiError(
        'CHECKOUT_INVALID_CART_QUANTITY',
        'A cart item quantity could not be verified.',
      );
    }
    if (!parseTimestamp(item.updatedAt)) {
      throw new AppApiError(
        'CHECKOUT_INVALID_CART_TIMESTAMP',
        'A cart item changed. Refresh your cart and try again.',
      );
    }
  }
}

function requireUuid(value: string, code: string, message: string): void {
  if (!RESOURCE_UUID_PATTERN.test(value)) {
    throw new AppApiError(code, message);
  }
}

function requireCheckoutSession(value: unknown): CheckoutSession {
  const session = parseCheckoutSession(value);
  if (!session) {
    throw new AppApiError(
      'CHECKOUT_INVALID_RESPONSE',
      'Checkout information could not be verified. Please refresh before trying again.',
    );
  }
  return session;
}

function requireNote(note: string | null | undefined): void {
  if (note !== undefined && note !== null && typeof note !== 'string') {
    throw new AppApiError(
      'CHECKOUT_INVALID_NOTE',
      'The delivery note could not be accepted.',
    );
  }
}

const PAISE_PATTERN = /^\d{1,12}$/;

/** The coupon or the company's part order-service froze on this checkout, or null when there is none. */
async function readBenefit(checkoutId: string, kind: 'promotion' | 'company-share'): Promise<Record<string, unknown> | null> {
  const raw = asRecord(
    await httpClient.get<unknown>(`/api/v1/checkout/${checkoutId}/${kind}`, {
      dedupeKey: `customer-checkout-${kind}:${checkoutId}`,
    }),
  );
  if (!raw) throw new AppApiError('CHECKOUT_COUPON_UNREADABLE', 'Payment could not be started. Please try again.');
  return raw.state === 'NONE' ? null : raw;
}

function paiseMoney(value: unknown, currency: string): CheckoutMoney | null {
  if (typeof value !== 'string' || !PAISE_PATTERN.test(value)) return null;
  const paise = Number(value);
  if (paise <= 0) return null;
  return {amount: `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, '0')}`, currency};
}

/** The only way to pay the coupon allows, null for any. An unknown one throws: the payment page must not open without the limit. */
function promotionPaymentMethod(raw: Record<string, unknown> | null): PaymentMethod | null {
  if (raw?.paymentMethod === undefined || raw.paymentMethod === null) return null;
  const method = PAYMENT_METHODS.find(known => known === raw.paymentMethod);
  if (!method) throw new AppApiError('CHECKOUT_COUPON_UNREADABLE', 'Payment could not be started. Please update the app and try again.');
  return method;
}

export const checkoutApi = {
  async executeOperation(
    operationId: string,
    request: CheckoutOperationRequest,
  ): Promise<CheckoutOperationResult> {
    requireUuid(
      operationId,
      'CHECKOUT_INVALID_OPERATION_ID',
      'This checkout attempt could not be verified.',
    );
    requireUuid(
      request.deliveryAddressId,
      'CHECKOUT_INVALID_ADDRESS_ID',
      'Choose a valid delivery address before checkout.',
    );
    requireNote(request.note);
    requireExpectedCart(request);

    const body: Record<string, unknown> = {
      deliveryAddressId: request.deliveryAddressId,
      expectedCart: request.expectedCart,
    };
    if (request.note !== undefined) body.note = request.note;
    if (request.promotion) body.promotion = request.promotion;
    if (request.companyCharge) body.companyCharge = request.companyCharge;
    if (request.menuOptions) body.menuOptions = request.menuOptions;
    if (request.batchHolds) body.batchHolds = request.batchHolds;
    if (request.chefNote) body.chefNote = request.chefNote;

    const response = await httpClient.post<unknown>(
      `/api/v1/checkout/operations/${operationId}`,
      body,
    );
    return requireCheckoutOperationResult(response, operationId);
  },

  async getOperation(operationId: string): Promise<CheckoutOperationResult> {
    requireUuid(
      operationId,
      'CHECKOUT_INVALID_OPERATION_ID',
      'This checkout attempt could not be verified.',
    );
    const response = await httpClient.get<unknown>(
      `/api/v1/checkout/operations/${operationId}`,
      {dedupeKey: `customer-checkout-operation:${operationId}`},
    );
    return requireCheckoutOperationResult(response, operationId);
  },

  async getSession(checkoutId: string): Promise<CheckoutSession> {
    requireUuid(
      checkoutId,
      'CHECKOUT_INVALID_ID',
      'This checkout could not be opened.',
    );
    const response = await httpClient.get<unknown>(
      `/api/v1/checkout/${checkoutId}`,
      {dedupeKey: `customer-checkout:${checkoutId}`},
    );
    const session = requireCheckoutSession(response);
    if (session.checkoutId !== checkoutId) {
      throw new AppApiError(
        'CHECKOUT_ID_MISMATCH',
        'Checkout information could not be verified. Please refresh and try again.',
      );
    }
    // Unreadable shows no coupon and no company part: payment then refuses a changed amount.
    const [promotion, company] = await Promise.all([
      readBenefit(checkoutId, 'promotion').catch(() => null),
      readBenefit(checkoutId, 'company-share').catch(() => null),
    ]);
    const companyShare = paiseMoney(company?.companySharePaise, session.currency);
    const paymentMethod = PAYMENT_METHODS.find(known => known === promotion?.paymentMethod);
    return {
      ...session,
      promotionDiscount: paiseMoney(promotion?.discountPaise, session.currency),
      ...(companyShare ? {companyShare} : {}),
      ...(paymentMethod ? {paymentMethod} : {}),
    };
  },

  /** Read right before the payment page opens: the only way to pay this checkout's coupon allows, or null. Throws when unknown. */
  async getPaymentMethod(checkoutId: string): Promise<PaymentMethod | null> {
    return promotionPaymentMethod(await readBenefit(checkoutId, 'promotion'));
  },
};
