import RazorpayCheckout from 'react-native-razorpay';
import {AppApiError} from '../../../core/http/apiError';
import type {PaymentMethod} from '../../checkout/domain/checkoutTypes';
import type {
  PaymentMoney,
  RazorpayVerificationProof,
} from '../domain/paymentTypes';

const MAX_PROVIDER_FIELD_LENGTH = 512;

export interface RazorpayCustomerPrefill {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
}

export interface RazorpayCheckoutHandoff {
  providerOrderId: string;
  checkoutKeyId: string;
  amount: PaymentMoney;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function boundedText(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim();
  return normalized && normalized.length <= maxLength ? normalized : null;
}

function amountInSubunits(amount: string): number {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(amount);
  if (!match) {
    throw new AppApiError(
      'PAYMENT_AMOUNT_INVALID',
      'The payment amount could not be prepared securely.',
    );
  }
  const wholeUnits = Number(match[1]);
  const minorUnits = Number((match[2] ?? '').padEnd(2, '0') || '0');
  const subunits = wholeUnits * 100 + minorUnits;
  if (
    !Number.isSafeInteger(wholeUnits) ||
    !Number.isSafeInteger(subunits) ||
    subunits <= 0
  ) {
    throw new AppApiError(
      'PAYMENT_AMOUNT_INVALID',
      'The payment amount could not be prepared securely.',
    );
  }
  return subunits;
}

function parseProviderProof(
  value: unknown,
  expectedProviderOrderId: string,
): RazorpayVerificationProof {
  const result = asRecord(value);
  const providerPaymentId = boundedText(
    result?.razorpay_payment_id,
    MAX_PROVIDER_FIELD_LENGTH,
  );
  const providerOrderId = boundedText(
    result?.razorpay_order_id,
    MAX_PROVIDER_FIELD_LENGTH,
  );
  const providerSignature = boundedText(
    result?.razorpay_signature,
    MAX_PROVIDER_FIELD_LENGTH,
  );

  if (!providerPaymentId || !providerOrderId || !providerSignature) {
    throw new AppApiError(
      'PAYMENT_PROVIDER_RESPONSE_INVALID',
      'Razorpay returned an incomplete payment response. Payment was not accepted.',
    );
  }
  if (providerOrderId !== expectedProviderOrderId) {
    throw new AppApiError(
      'PAYMENT_PROVIDER_ORDER_MISMATCH',
      'Razorpay returned a response for a different payment. Payment was not accepted.',
    );
  }

  return {providerOrderId, providerPaymentId, providerSignature};
}

function providerFailureMessage(error: unknown): string {
  const record = asRecord(error);
  const description = boundedText(record?.description, 180);
  if (description) return description;
  return 'Razorpay checkout did not complete. No payment has been marked successful.';
}

const NO_METHOD = {
  upi: false, card: false, netbanking: false, wallet: false, emi: false, cardless_emi: false, paylater: false,
};

/** onlyMethod: the one way to pay a coupon allows; every other way is then off on Razorpay's page. */
export async function openRazorpayCheckout(
  handoff: RazorpayCheckoutHandoff,
  prefill: RazorpayCustomerPrefill = {},
  onlyMethod: PaymentMethod | null = null,
): Promise<RazorpayVerificationProof> {
  const prefillName = boundedText(prefill.name, 120) ?? 'Craves Customer';
  const prefillEmail = boundedText(prefill.email, 180);
  const prefillPhone = boundedText(prefill.phone, 32);

  try {
    const response = await RazorpayCheckout.open({
      key: handoff.checkoutKeyId,
      amount: amountInSubunits(handoff.amount.amount),
      currency: handoff.amount.currency,
      name: 'Craves',
      description: 'Craves order payment',
      order_id: handoff.providerOrderId,
      prefill: {
        name: prefillName,
        ...(prefillEmail ? {email: prefillEmail} : {}),
        ...(prefillPhone ? {contact: prefillPhone} : {}),
      },
      ...(onlyMethod ? {method: {...NO_METHOD, [onlyMethod.toLowerCase()]: true}} : {}),
      retry: {enabled: true, max_count: 4},
      theme: {color: '#F62E18'},
    });
    return parseProviderProof(response, handoff.providerOrderId);
  } catch (error) {
    if (error instanceof AppApiError) throw error;
    throw new AppApiError(
      'PAYMENT_PROVIDER_FAILED',
      providerFailureMessage(error),
      undefined,
      undefined,
      true,
    );
  }
}

export const razorpayGateway = {open: openRazorpayCheckout};
