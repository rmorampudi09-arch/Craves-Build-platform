import {httpClient} from '../../../core/http/httpClient';
import {appliedCoupon, savingText} from '../domain/couponModel';
import {parseCartCoupons, promotionsApi} from './promotionsApi';

jest.mock('../../../core/http/httpClient', () => ({httpClient: {post: jest.fn()}}));

const row = (state: string, lockedReason: string | null, offer: object = {}) => ({
  state,
  discountPaise: 0,
  addMorePaise: 0,
  lockedReason,
  offer: {id: 'f1', title: 'Free delivery', code: 'FREEDEL', discountKind: 'FREE_DELIVERY', minOrderPaise: 19900, ...offer},
});
const read = (subtotalPaise: number, ...offers: object[]) => parseCartCoupons({subtotalPaise, bestPromotionId: null, offers})!;

it('lets a free-delivery coupon be picked although the cart does not know the fee', () => {
  const coupons = read(25000, row('LOCKED', 'PROMO_NO_DELIVERY_FEE'));
  expect(coupons.offers[0]).toMatchObject({state: 'APPLICABLE', discountPaise: 0, lockedReason: null});
  const applied = appliedCoupon(coupons, {mode: 'PICKED', coupon: coupons.offers.find(({offer}) => offer.id === 'f1')!});
  expect(savingText(applied!)).toBe('Free delivery, taken off at checkout');
  expect(appliedCoupon(coupons, {mode: 'AUTO'})).toBeNull();
});

it('asks for more dishes while the cart is below the free-delivery minimum', () => {
  expect(read(15000, row('LOCKED', 'PROMO_NO_DELIVERY_FEE')).offers[0]).toMatchObject({state: 'ADD_MORE', addMorePaise: 4900});
});

it('keeps an area or payment coupon locked with its reason', () => {
  const coupons = read(25000, row('LOCKED', 'PROMO_NOT_IN_YOUR_AREA'), row('LOCKED', 'PROMO_PAYMENT_NEEDED', {id: 'f2', discountKind: 'FLAT', flatPaise: 5000}));
  expect(coupons.offers.map(offer => [offer.state, offer.lockedReason])).toEqual([
    ['LOCKED', 'PROMO_NOT_IN_YOUR_AREA'],
    ['LOCKED', 'PROMO_PAYMENT_NEEDED'],
  ]);
});

it('lets a coupon for some ways to pay be picked, until its chosen way is refused', () => {
  const some = (lockedReason: string, offer: object = {}) =>
    ({offers: [row('LOCKED', lockedReason, {discountKind: 'FLAT', flatPaise: 5000, paymentMethods: ['CARD', 'UPI'], ...offer})], subtotalPaise: 25000});
  const state = (...args: Parameters<typeof parseCartCoupons>) => parseCartCoupons(...args)!.offers[0].state;
  expect(savingText(parseCartCoupons(some('PROMO_PAYMENT_NEEDED'))!.offers[0])).toBe('₹50 off, when you pay with UPI or card');
  expect(state(some('PROMO_PAYMENT_NEEDED'))).toBe('APPLICABLE');
  // Another way was chosen for the coupon on the cart: this one can still be picked instead.
  expect(state(some('PROMO_NOT_FOR_THIS_PAYMENT'), 'WALLET')).toBe('APPLICABLE');
  // Only for the cards of one bank, which the server says once Card is chosen.
  expect(state(some('PROMO_NOT_FOR_THIS_PAYMENT'), 'CARD')).toBe('LOCKED');
  expect(state(some('PROMO_PAYMENT_NEEDED', {upiApps: ['PHONEPE']}))).toBe('LOCKED');
  expect(state(some('PROMO_PAYMENT_NEEDED', {cardNetworks: ['VISA']}))).toBe('LOCKED');
  expect(state(some('PROMO_PAYMENT_NEEDED', {minOrderPaise: 30000}))).toBe('ADD_MORE');
});

it('sends the delivery pincode and the way to pay only when known', async () => {
  jest.mocked(httpClient.post).mockResolvedValue({offers: []});
  await promotionsApi.cartOffers([{menuItemId: 'm1', quantity: 1}], {pincode: '500032', code: 'AREA50', payWith: 'UPI'});
  await promotionsApi.cartOffers([{menuItemId: 'm1', quantity: 1}]);
  expect(jest.mocked(httpClient.post).mock.calls.map(call => call[1])).toEqual([
    {items: [{menuItemId: 'm1', quantity: 1}], code: 'AREA50', deliveryPincode: '500032', payment: {method: 'UPI'}},
    {items: [{menuItemId: 'm1', quantity: 1}]},
  ]);
});
