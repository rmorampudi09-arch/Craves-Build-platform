jest.mock('react-native-razorpay', () => ({
  __esModule: true,
  default: {open: jest.fn()},
}));

import RazorpayCheckout from 'react-native-razorpay';
import {openRazorpayCheckout} from './gateway/razorpayGateway';
import type {RazorpayHostedHandoff} from './domain/paymentTypes';

const mockRazorpayOpen = RazorpayCheckout.open as jest.Mock;

const handoff: RazorpayHostedHandoff = {
  provider: 'RAZORPAY',
  paymentOrderId: '55555555-5555-4555-8555-555555555555',
  checkoutId: '11111111-1111-4111-8111-111111111111',
  providerOrderId: 'order_Razorpay123',
  checkoutKeyId: 'rzp_test_public_key',
  amount: {amount: '130.00', currency: 'INR'},
};

describe('production Razorpay native gateway adapter', () => {
  beforeEach(() => {
    mockRazorpayOpen.mockReset();
  });

  it('opens the backend-issued Razorpay order and returns only signed proof fields', async () => {
    mockRazorpayOpen.mockResolvedValue({
      razorpay_payment_id: 'pay_Razorpay456',
      razorpay_order_id: handoff.providerOrderId,
      razorpay_signature: 'signed_payload_proof',
    });

    await expect(
      openRazorpayCheckout(handoff, {phone: '+919999999999'}),
    ).resolves.toEqual({
      providerPaymentId: 'pay_Razorpay456',
      providerOrderId: handoff.providerOrderId,
      providerSignature: 'signed_payload_proof',
    });

    expect(mockRazorpayOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        key: handoff.checkoutKeyId,
        order_id: handoff.providerOrderId,
        amount: 13000,
        currency: 'INR',
        prefill: expect.objectContaining({contact: '+919999999999'}),
      }),
    );
  });

  it('converts an exact ₹48.25 payable total to 4825 paise', async () => {
    mockRazorpayOpen.mockResolvedValue({
      razorpay_payment_id: 'pay_Razorpay456',
      razorpay_order_id: handoff.providerOrderId,
      razorpay_signature: 'signed_payload_proof',
    });

    await openRazorpayCheckout({
      ...handoff,
      amount: {amount: '48.25', currency: 'INR'},
    });

    expect(mockRazorpayOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 4825,
        order_id: handoff.providerOrderId,
      }),
    );
  });

  it('opens with only the way to pay a coupon allows, and with every way otherwise', async () => {
    mockRazorpayOpen.mockResolvedValue({
      razorpay_payment_id: 'pay_Razorpay456',
      razorpay_order_id: handoff.providerOrderId,
      razorpay_signature: 'signed_payload_proof',
    });

    await openRazorpayCheckout(handoff, {}, 'CARD');
    await openRazorpayCheckout(handoff);

    const [limited, open] = mockRazorpayOpen.mock.calls.map(([options]) => options);
    expect(Object.keys(limited.method).filter(way => limited.method[way])).toEqual(['card']);
    expect(limited.method).toMatchObject({upi: false, netbanking: false, wallet: false, emi: false, paylater: false});
    expect(open).not.toHaveProperty('method');
  });

  it('rejects payment amounts with more than two INR decimal places', async () => {
    await expect(
      openRazorpayCheckout({
        ...handoff,
        amount: {amount: '48.251', currency: 'INR'},
      }),
    ).rejects.toMatchObject({
      code: 'PAYMENT_AMOUNT_INVALID',
    });

    expect(mockRazorpayOpen).not.toHaveBeenCalled();
  });

  it('rejects a success payload bound to a different provider order', async () => {
    mockRazorpayOpen.mockResolvedValue({
      razorpay_payment_id: 'pay_Razorpay456',
      razorpay_order_id: 'order_different',
      razorpay_signature: 'signed_payload_proof',
    });

    await expect(openRazorpayCheckout(handoff)).rejects.toMatchObject({
      code: 'PAYMENT_PROVIDER_ORDER_MISMATCH',
    });
  });

  it('never translates an SDK failure into payment success', async () => {
    mockRazorpayOpen.mockRejectedValue({description: 'Payment cancelled'});

    await expect(openRazorpayCheckout(handoff)).rejects.toMatchObject({
      code: 'PAYMENT_PROVIDER_FAILED',
      message: 'Payment cancelled',
    });
  });
});
