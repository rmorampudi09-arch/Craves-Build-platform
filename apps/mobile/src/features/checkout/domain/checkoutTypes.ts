export type CheckoutStatus = 'PAYMENT_PENDING' | 'PAID' | 'CANCELLED';

export type CheckoutOrderStatus =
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

export interface CheckoutMoney {
  amount: string;
  currency: string;
}

export interface CheckoutDeliveryAddressSnapshot {
  sourceAddressId: string;
  recipientName: string | null;
  contactPhoneNumber: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  landmark: string | null;
  areaName: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  latitude: number | null;
  longitude: number | null;
}

export interface CheckoutOrderReference {
  orderId: string;
  checkoutId: string;
  status: CheckoutOrderStatus;
}

export interface CheckoutSession {
  checkoutId: string;
  customerIdentityId: string;
  status: CheckoutStatus;
  currency: string;
  foodSubtotal: CheckoutMoney;
  platformFee: CheckoutMoney;
  taxAmount: CheckoutMoney;
  deliveryFee: CheckoutMoney;
  grandTotal: CheckoutMoney;
  chargePolicyId: string;
  deliveryAddressId: string;
  /**
   * Authoritative checkout-time address snapshot returned by the order service.
   * Optional for compatibility with older persisted checkouts created before the
   * snapshot contract was introduced; freshly created sessions normalize it to
   * either the validated snapshot or null.
   */
  deliveryAddress?: CheckoutDeliveryAddressSnapshot | null;
  orders: readonly CheckoutOrderReference[];
  createdAt: string;
  /** The coupon Craves took off this checkout (order-service), or null/absent when none. */
  promotionDiscount?: CheckoutMoney | null;
  /** The part of this checkout the customer's company pays, or null/absent when none. */
  companyShare?: CheckoutMoney | null;
  /** The only way to pay that coupon allows; absent when any will do, or when it could not be read. */
  paymentMethod?: PaymentMethod;
}

/** What the customer actually pays: the provider collects the total minus a Craves coupon or the company's part. */
export function checkoutPayableTotal(checkout: CheckoutSession): CheckoutMoney {
  // The server allows only one of the two on a checkout.
  const discount = checkout.promotionDiscount ?? checkout.companyShare;
  if (!discount || discount.currency !== checkout.grandTotal.currency) return checkout.grandTotal;
  const toPaise = (amount: string) => {
    const [whole, fraction = ''] = amount.split('.');
    return Number(whole) * 100 + Number(fraction.padEnd(2, '0').slice(0, 2));
  };
  const net = toPaise(checkout.grandTotal.amount) - toPaise(discount.amount);
  if (!Number.isSafeInteger(net) || net < 0) return checkout.grandTotal;
  return {amount: `${Math.floor(net / 100)}.${String(net % 100).padStart(2, '0')}`, currency: checkout.grandTotal.currency};
}

export const PAYMENT_METHODS = ['UPI', 'CARD', 'NETBANKING', 'WALLET'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/**
 * promotion: {code} sends a coupon code; {} lets Craves use the best offer that needs no code.
 * paymentMethod goes along only for an offer that is for some ways to pay.
 */
export interface CheckoutPromotionRequest {
  code?: string;
  paymentMethod?: PaymentMethod;
}

/** The company pays a part: of the person's own meal, or of a manager's meal for the team. */
export type CompanyCharge = {kind: 'MEAL'} | {kind: 'TEAM_MEAL'; headcount: number};

export interface CheckoutCreateRequest {
  deliveryAddressId: string;
  note?: string | null;
  promotion?: CheckoutPromotionRequest;
  /** Never together with a promotion or menuOptions: the server refuses that. */
  companyCharge?: CompanyCharge;
  /** The picked choices by dish id: every dish that has choices, once one dish has a pick. */
  menuOptions?: Record<string, string[]>;
  /** Portions kept from today's batches, one per dish. */
  batchHolds?: {holdId: string; menuItemId: string}[];
  /** The customer's words for the chef, at most 200 characters. */
  chefNote?: string;
}

export interface CheckoutExpectedCartItem {
  id: string;
  quantity: number;
  updatedAt: string;
}

export interface CheckoutExpectedCart {
  cartId: string;
  items: CheckoutExpectedCartItem[];
}

export interface CheckoutOperationRequest extends CheckoutCreateRequest {
  expectedCart: CheckoutExpectedCart;
}

export interface CheckoutOperationResult {
  operationId: string;
  status: 'SUCCEEDED';
  checkoutId: string;
}

export interface CheckoutCreationIntent extends CheckoutOperationRequest {
  cartId: string;
  cartClientRevision: number;
}
