import {checkoutPayableTotal, type CheckoutSession} from './domain/checkoutTypes';

const session = (grand: string, discount?: string): CheckoutSession =>
  ({
    grandTotal: {amount: grand, currency: 'INR'},
    promotionDiscount: discount ? {amount: discount, currency: 'INR'} : null,
  }) as CheckoutSession;

describe('checkoutPayableTotal', () => {
  it('takes the coupon off the total', () => {
    expect(checkoutPayableTotal(session('476.00', '50.00')).amount).toBe('426.00');
    expect(checkoutPayableTotal(session('476.5', '40.25')).amount).toBe('436.25');
  });
  it('keeps the total without a coupon or with a nonsense one', () => {
    expect(checkoutPayableTotal(session('476.00')).amount).toBe('476.00');
    expect(checkoutPayableTotal(session('40.00', '50.00')).amount).toBe('40.00');
  });
});
