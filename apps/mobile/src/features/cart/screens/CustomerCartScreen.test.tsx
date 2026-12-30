import React from 'react';
import {Text, View} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {CustomerCartScreen} from './CustomerCartScreen';
import {cartReducer, cartActions} from '../state/cartSlice';
import {cartApi} from '../api/cartApi';
import {checkCartServiceability} from '../api/cartServiceabilityApi';
import {paymentHandoffCoordinator} from '../../payment/domain/paymentHandoffCoordinator';
import {checkoutApi} from '../../checkout/api/checkoutApi';
import {checkoutSessionCoordinator} from '../../checkout/domain/checkoutSessionCoordinator';
import {razorpayGateway} from '../../payment/gateway/razorpayGateway';
import {paymentRecoveryCoordinator} from '../../payment/domain/paymentRecoveryCoordinator';
import {recoverPersistedPaymentAttempt} from '../../payment/domain/persistedPaymentRecovery';
import {pendingPaymentAttemptStore} from '../../payment/storage/pendingPaymentAttemptStore';
import {AppApiError} from '../../../core/http/apiError';
import {Button} from '../../../shared/components/Button';
import {Chip} from '../../../shared/components/Chip';
import {DeletionPausedNotice} from '../../accountDeletion/components/DeletionPausedNotice';
import {RecoverableErrorBanner} from '../../../shared/components/LifecycleStates';
import {batchHoldKeeper, dishBatchesApi} from '../../dishBatches/dishBatches';
import {promotionsApi} from '../../promotions/api/promotionsApi';
import {CouponsScreen} from '../../promotions/components/CouponsScreen';
import type {CartCoupon, CouponOffer} from '../../promotions/domain/couponModel';
import {menuOptionsApi} from '../../menuOptions/api/menuOptionsApi';
import {officeMealApi, resetOfficeMealForTests} from '../../officeMeal/officeMeal';
import {OfficeMealCard} from '../../officeMeal/OfficeMealCard';
import {teamMealsApi, type TeamMembership} from '../../teamMeals/teamMealsApi';
import {scheduledOrdersApi} from '../../scheduledOrders/api/scheduledOrdersApi';
import {dishPicks} from '../../menuOptions/state/dishPicks';
import {tasteMemoryApi} from '../../tasteMemory/tasteMemory';
import type {CartSnapshot} from '../domain/cartTypes';
import type {CheckoutSession} from '../../checkout/domain/checkoutTypes';

const mockSnapshot: CartSnapshot = {
  cartId: '11111111-1111-4111-8111-111111111111', currency: 'INR',
  totals: {foodSubtotal: {amount: '80.00', currency: 'INR'}},
  lines: [{lineId: '22222222-2222-4222-8222-222222222222',
    menuItemId: '33333333-3333-4333-8333-333333333333',
    kitchenId: '44444444-4444-4444-8444-444444444444',
    itemName: 'Meal', kitchenName: 'Kitchen', quantity: 1,
    unitPrice: {amount: '80.00', currency: 'INR'}, lineTotal: {amount: '80.00', currency: 'INR'},
    createdAt: '2026-09-29T10:00:00Z', updatedAt: '2026-09-29T10:00:00Z'}],
};
const mockLocation = {addressId: 'saved-address', latitude: 17.4, longitude: 78.4, displayName: 'Home'};
const money = (amount: string) => ({amount, currency: 'INR'});
const mockCheckout: CheckoutSession = {
  deliveryAddressId: mockLocation.addressId, foodSubtotal: money('80.00'), platformFee: money('0.00'),
  deliveryFee: money('40.00'), taxAmount: money('11.20'), grandTotal: money('131.20'),
  checkoutId: 'checkout', customerIdentityId: 'customer', status: 'PAYMENT_PENDING',
  currency: 'INR', chargePolicyId: 'policy', createdAt: '2026-09-30T10:00:00Z',
  orders: [{orderId: 'order', checkoutId: 'checkout', status: 'PAYMENT_PENDING'}],
};
let mockState: {cart: ReturnType<typeof cartReducer>; auth: {identity: {phoneNumber: null}}};
const mockDispatch = jest.fn();
const mockSelectorResults = new Map<Function, unknown>();
let mockBeforeRemove: ((event: {preventDefault: () => void}) => void) | null = null;

jest.mock('../../../app/store/hooks', () => ({
  useAppSelector: (select: (state: typeof mockState) => unknown) => {
    if (!mockSelectorResults.has(select)) mockSelectorResults.set(select, select(mockState));
    return mockSelectorResults.get(select);
  },
  useAppDispatch: () => mockDispatch,
}));
jest.mock('@react-navigation/native', () => ({useNavigation: () => ({
  goBack: jest.fn(), navigate: jest.fn(), getParent: () => ({navigate: jest.fn()}),
}), usePreventRemove: (on: boolean, stopped: () => void) => {
  mockBeforeRemove = event => { if (on) { event.preventDefault(); stopped(); } };
}}));
jest.mock('react-native-safe-area-context', () => ({useSafeAreaInsets: () => ({top: 0, bottom: 24, left: 0, right: 0})}));
const mockKeep = jest.fn(async () => 'kept');
jest.mock('../../accountDeletion/state/AccountDeletionProvider', () => ({
  useAccountDeletion: () => ({pending: null, keep: mockKeep, keeping: false, notice: null}),
}));
jest.mock('../../../design/reducedMotion', () => ({useReducedMotionPreference: () => false}));
jest.mock('../../../shared/components/ScreenShell', () => ({ScreenShell: 'ScreenShell'}));
jest.mock('../../../app/navigation/CustomerBottomNavController', () => ({useCustomerBottomNavScroll: () => ({onScroll: jest.fn(), scrollEventThrottle: 16})}));
jest.mock('../../customerShell/components/CustomerLocationSelector', () => ({CustomerLocationSelector: () => null}));
jest.mock('../../customerShell/hooks/useCustomerHeaderState', () => ({useCustomerHeaderState: () => ({selectedLocation: mockLocation})}));
jest.mock('../api/cartApi', () => ({cartApi: {validate: jest.fn()}, buildCartSnapshotRequest: jest.fn()}));
jest.mock('../../customerAddresses/query/customerAddressQueries', () => ({useCustomerAddressesQuery: () => ({addresses: []})}));
jest.mock('../state/cartRefresh', () => ({refreshCartSnapshot: () => ({type: 'refresh'})}));
jest.mock('../state/cartMutations', () => ({
  ...jest.requireActual('../state/cartMutations'),
  addCartItem: (command: unknown) => ({type: 'add', command}),
}));
jest.mock('../api/cartServiceabilityApi', () => ({checkCartServiceability: jest.fn()}));
jest.mock('../../customerOrders/query/customerOrderCatalogQueries', () => ({useCustomerOrderKitchenPresentationQuery: () => ({data: undefined})}));
jest.mock('../../checkout/domain/checkoutSessionCoordinator', () => ({checkoutSessionCoordinator: {create: jest.fn()}}));
jest.mock('../../checkout/api/checkoutApi', () => ({checkoutApi: {getPaymentMethod: jest.fn()}}));
jest.mock('../../payment/domain/paymentHandoffCoordinator', () => ({paymentHandoffCoordinator: {prepare: jest.fn(async checkout => ({checkout}))}}));
jest.mock('../../payment/storage/pendingPaymentAttemptStore', () => ({pendingPaymentAttemptStore: {save: jest.fn(async () => undefined), clear: jest.fn(async () => undefined)}}));
jest.mock('../../payment/domain/persistedPaymentRecovery', () => ({recoverPersistedPaymentAttempt: jest.fn(async () => null), clearPersistedPaymentIfTerminal: jest.fn(async () => undefined)}));
jest.mock('../../payment/domain/paymentRecoveryCoordinator', () => ({paymentRecoveryCoordinator: {recover: jest.fn(async () => ({outcome: 'PENDING', checkout: mockCheckout, verification: {status: 'PENDING'}}))}}));
let mockFeaturesOn: string[] = [];
jest.mock('../../../core/advanced/advancedFeatures', () => ({
  useAdvancedFeature: (id: string) => mockFeaturesOn.includes(id),
  isAdvancedFeatureOn: (id: string) => mockFeaturesOn.includes(id),
}));
jest.mock('../../menuOptions/api/menuOptionsApi', () => ({menuOptionsApi: {lookup: jest.fn(), mealHours: jest.fn()}}));
jest.mock('../../scheduledOrders/api/scheduledOrdersApi', () => ({
  scheduledOrdersApi: {getCapability: jest.fn(), get: jest.fn(), create: jest.fn(), withdraw: jest.fn(async () => undefined)},
}));
jest.mock('../../payment/gateway/razorpayGateway', () => ({razorpayGateway: {open: jest.fn(async () => ({}))}}));

describe('Cart, then Checkout, then Razorpay', () => {
  let tree: renderer.ReactTestRenderer;
  beforeEach(() => {
    jest.clearAllMocks();
    mockSelectorResults.clear();
    mockBeforeRemove = null;
    mockFeaturesOn = [];
    dishPicks.resetForTests();
    batchHoldKeeper.resetForTests();
    jest.spyOn(promotionsApi, 'cartOffers').mockRejectedValue(new Error('coupons are off'));
    let cart = cartReducer(undefined, cartActions.snapshotAccepted(mockSnapshot));
    cart = cartReducer(cart, cartActions.addressDependencyChanged({status: 'CURRENT', addressId: mockLocation.addressId}));
    mockState = {cart, auth: {identity: {phoneNumber: null}}};
    // The server empties the cart when it creates a checkout.
    mockDispatch.mockImplementation(async (action: {type?: string}) =>
      action?.type === 'refresh' ? {status: 'APPLIED', snapshot: {...mockSnapshot, lines: []}}
        : action?.type === 'add' ? {status: 'APPLIED', snapshot: mockSnapshot} : undefined);
    jest.mocked(checkCartServiceability).mockResolvedValue({serviceable: true, missingKitchenIds: [], dishes: [], estimatedMinutes: 30});
    jest.mocked(cartApi.validate).mockResolvedValue(mockSnapshot);
    jest.mocked(checkoutSessionCoordinator.create).mockResolvedValue(mockCheckout);
    jest.mocked(checkoutApi.getPaymentMethod).mockResolvedValue(null);
    jest.mocked(recoverPersistedPaymentAttempt).mockResolvedValue(null);
    jest.mocked(scheduledOrdersApi.getCapability).mockRejectedValue(new Error('not published'));
  });
  afterEach(() => act(() => tree?.unmount()));
  const render = async () => { await act(async () => { tree = renderer.create(<CustomerCartScreen />); }); };
  const button = (label: string) => tree.root.findAllByType(Button).find(node => node.props.label === label);
  const press = async (label: string) => { await act(async () => { await button(label)!.props.onPress(); }); };
  const shows = (text: string) => tree.root.findAllByType(Text).some(node => node.props.children === text);

  it('shows the bill only after Proceed to Checkout and pays on the second tap', async () => {
    await render();
    expect(button('Proceed to Checkout')!.props.disabled).toBe(false);
    expect(shows('To pay')).toBe(false);
    await press('Proceed to Checkout');
    expect(cartApi.validate).toHaveBeenCalledTimes(1);
    expect(checkoutSessionCoordinator.create).toHaveBeenCalledTimes(1);
    expect(razorpayGateway.open).not.toHaveBeenCalled();
    expect(shows('To pay')).toBe(true);
    expect(shows('Food ₹80 + delivery ₹40 + taxes ₹11.20')).toBe(true);
    await press('Pay ₹131.20');
    expect(checkoutSessionCoordinator.create).toHaveBeenCalledTimes(1);
    expect(razorpayGateway.open).toHaveBeenCalledTimes(1);
  });
  it('explains a refused checkout while a delete request is open instead of the raw error', async () => {
    jest.mocked(checkoutSessionCoordinator.create).mockRejectedValueOnce(
      new AppApiError('ACCOUNT_DELETION_PENDING', 'That information changed.', 409),
    );
    await render();
    await press('Proceed to Checkout');
    expect(tree.root.findAllByType(DeletionPausedNotice).map(node => node.props.kind)).toEqual(['orders']);
    expect(tree.root.findAllByType(RecoverableErrorBanner)).toHaveLength(0);
    // Trying again clears the notice, so Keep my account then Proceed works.
    await press('Proceed to Checkout');
    expect(tree.root.findAllByType(DeletionPausedNotice)).toHaveLength(0);
    expect(button('Pay ₹131.20')).toBeDefined();
  });
  describe('when payment is refused on Checkout because a delete request is open', () => {
    const refuse = () => jest.mocked(paymentHandoffCoordinator.prepare).mockRejectedValueOnce(
      new AppApiError('ACCOUNT_DELETION_PENDING', 'That information changed.', 409),
    );
    // The component can stay mounted and draw nothing, so look for what it draws.
    const noticeShown = () => tree.root.findAllByType(DeletionPausedNotice).some(node => node.findAllByType(View).length > 0);
    const keepPill = () => tree.root.findAll(node => node.props.accessibilityLabel === 'Keep my account' && typeof node.props.onPress === 'function')[0];
    const goBack = async () => {
      await act(async () => { mockBeforeRemove!({preventDefault: jest.fn()}); await new Promise<void>(resolve => setTimeout(resolve, 0)); });
    };
    const refusedOnCheckout = async () => {
      refuse();
      await render();
      await press('Proceed to Checkout');
      await press('Pay ₹131.20');
      expect(noticeShown()).toBe(true);
    };

    it('does not bring the notice back after Keep my account and a trip back to the cart', async () => {
      await refusedOnCheckout();
      await act(async () => { await keepPill().props.onPress(); });
      expect(mockKeep).toHaveBeenCalledTimes(1);
      expect(noticeShown()).toBe(false);
      await goBack();
      expect(button('Proceed to Checkout')).toBeDefined();
      expect(noticeShown()).toBe(false);
    });
    it('drops the notice when the person goes back to the cart', async () => {
      await refusedOnCheckout();
      await goBack();
      expect(button('Proceed to Checkout')).toBeDefined();
      expect(noticeShown()).toBe(false);
    });
  });
  it('still shows any other checkout failure as the plain error', async () => {
    jest.mocked(checkoutSessionCoordinator.create).mockRejectedValueOnce(new Error('Checkout could not be started.'));
    await render();
    await press('Proceed to Checkout');
    expect(tree.root.findAllByType(DeletionPausedNotice)).toHaveLength(0);
    expect(tree.root.findAllByType(RecoverableErrorBanner)).toHaveLength(1);
  });
  it('does not create duplicate checkouts for rapid presses', async () => {
    let release!: (checkout: CheckoutSession) => void;
    jest.mocked(checkoutSessionCoordinator.create).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    await render();
    const proceed = button('Proceed to Checkout')!.props.onPress;
    let first!: Promise<void>;
    await act(async () => { first = proceed(); await proceed(); });
    expect(checkoutSessionCoordinator.create).toHaveBeenCalledTimes(1);
    await act(async () => { release(mockCheckout); await first; });
    expect(button('Pay ₹131.20')).toBeDefined();
  });
  it('stays on the cart when server catalog pricing changed', async () => {
    jest.mocked(cartApi.validate).mockResolvedValueOnce({...mockSnapshot, totals: {foodSubtotal: money('90.00')}});
    await render();
    await press('Proceed to Checkout');
    expect(checkoutSessionCoordinator.create).not.toHaveBeenCalled();
    expect(button('Proceed to Checkout')).toBeDefined();
  });
  it('blocks Proceed when the address is outside the delivery area', async () => {
    jest.mocked(checkCartServiceability).mockResolvedValue({serviceable: false, missingKitchenIds: [], dishes: [], estimatedMinutes: null});
    await render();
    expect(button('Proceed to Checkout')!.props.disabled).toBe(true);
  });
  it('replaces an unpaid payment for an older cart instead of looping on its status', async () => {
    const olderCheckout = {...mockCheckout, foodSubtotal: money('160.00'), grandTotal: money('211.20')};
    jest.mocked(recoverPersistedPaymentAttempt).mockResolvedValue({outcome: 'PENDING', checkout: olderCheckout, verification: {status: 'PENDING'}} as never);
    // Like the real store: once cleared, recovery finds nothing.
    jest.mocked(pendingPaymentAttemptStore.clear).mockImplementationOnce(async () => { jest.mocked(recoverPersistedPaymentAttempt).mockResolvedValue(null); });
    await render();
    await press('Proceed to Checkout');
    expect(pendingPaymentAttemptStore.clear).toHaveBeenCalled();
    expect(checkoutSessionCoordinator.create).toHaveBeenCalledTimes(1);
    await press('Pay ₹131.20');
    expect(razorpayGateway.open).toHaveBeenCalledTimes(1);
  });
  it('going back from Checkout puts the dishes back in the cart', async () => {
    await render();
    await press('Proceed to Checkout');
    const prevented = jest.fn();
    await act(async () => { mockBeforeRemove!({preventDefault: prevented}); await new Promise<void>(resolve => setTimeout(resolve, 0)); });
    expect(prevented).toHaveBeenCalled();
    expect(mockDispatch).toHaveBeenCalledWith({type: 'add', command: {menuItemId: mockSnapshot.lines[0].menuItemId, quantity: 1}});
    expect(button('Proceed to Checkout')).toBeDefined();
  });

  it('offers a booked time only when the server takes bookings, and gives it back when leaving Checkout', async () => {
    const card = () => tree.root.findAllByProps({testID: 'checkout-schedule'}).length > 0;
    await render();
    await press('Proceed to Checkout');
    expect(card()).toBe(false);
    act(() => tree.unmount());
    jest.mocked(scheduledOrdersApi.getCapability).mockResolvedValue({
      checkoutId: mockCheckout.checkoutId, supported: true, effectiveMinLeadMinutes: 60, effectiveMaxHorizonMinutes: 2880,
      paymentGate: 'PAYMENT_BEFORE_CHEF_CONFIRMATION', blockers: [],
    });
    jest.mocked(scheduledOrdersApi.get).mockResolvedValue({requestedFulfilmentAt: '2026-12-24T07:30:00Z', status: 'CONFIRMED'} as never);
    await render();
    await press('Proceed to Checkout');
    expect(card()).toBe(true);
    await act(async () => { mockBeforeRemove!({preventDefault: jest.fn()}); await new Promise<void>(resolve => setTimeout(resolve, 0)); });
    expect(scheduledOrdersApi.withdraw).toHaveBeenCalledWith(mockCheckout.checkoutId);
  });

  it('sends a typed coupon that is hidden from the list, and again after going back from Checkout', async () => {
    const hidden: CartCoupon = {
      offer: {id: 'p2', title: 'Friends', code: 'FRIENDS50', discountKind: 'FLAT', flatPaise: 5000, minOrderPaise: 0} as CouponOffer,
      state: 'APPLICABLE', discountPaise: 5000, addMorePaise: 0, lockedReason: null,
    };
    jest.spyOn(promotionsApi, 'cartOffers').mockImplementation(async (_items, {code} = {}) => ({
      subtotalPaise: 8000, bestPromotionId: null, offers: code === 'FRIENDS50' ? [hidden] : [],
    }));
    const sent = () => jest.mocked(checkoutSessionCoordinator.create).mock.calls.map(([intent]) => intent.promotion);
    await render();
    await act(async () => { tree.root.findByType(CouponsScreen).props.onPick(hidden); });
    await press('Proceed to Checkout');
    expect(sent()).toEqual([{code: 'FRIENDS50'}]);
    // As on the phone: the cart is empty while Checkout is open, and Back puts the dishes in again.
    const setCart = (snapshot: CartSnapshot) => {
      mockState = {...mockState, cart: cartReducer(mockState.cart, cartActions.snapshotAccepted(snapshot))};
      mockSelectorResults.clear();
    };
    await act(async () => {
      setCart({...mockSnapshot, lines: [], totals: {foodSubtotal: money('0.00')}});
      tree.update(<CustomerCartScreen />);
    });
    mockDispatch.mockImplementation(async (action: {type?: string}) => {
      if (action?.type === 'add') setCart(mockSnapshot);
      return {status: 'APPLIED', snapshot: action?.type === 'add' ? mockSnapshot : {...mockSnapshot, lines: []}};
    });
    await act(async () => { mockBeforeRemove!({preventDefault: jest.fn()}); });
    await press('Proceed to Checkout');
    expect(sent()).toEqual([{code: 'FRIENDS50'}, {code: 'FRIENDS50'}]);
  });

  describe('with a coupon that is only for some ways to pay', () => {
    const listed = (over: Partial<CouponOffer>, discountPaise: number): CartCoupon => ({
      offer: {id: 'p3', title: 'Pay and save', code: 'PAYSAVE', discountKind: 'FLAT', flatPaise: 1000, minOrderPaise: 0, ...over} as CouponOffer,
      state: 'APPLICABLE', discountPaise, addMorePaise: 0, lockedReason: null,
    });
    const chips = () => tree.root.findAllByType(Chip).map(({props}) => [props.label, props.selected]);
    const pick = (coupon: CartCoupon) => act(async () => { tree.root.findByType(CouponsScreen).props.onPick(coupon); });

    it('shows only the allowed ways, asks the price again, and pays with the chosen one', async () => {
      const limited = {paymentMethods: ['UPI', 'CARD'], upiApps: [], cardNetworks: []};
      const offers = jest.spyOn(promotionsApi, 'cartOffers').mockImplementation(async (_items, {payWith} = {}) => ({
        subtotalPaise: 8000, bestPromotionId: null, offers: [listed(limited, payWith ? 1000 : 0)],
      }));
      jest.mocked(checkoutApi.getPaymentMethod).mockResolvedValue('CARD');
      await render();
      await pick(listed(limited, 0));
      expect(chips()).toEqual([['UPI', true], ['Card', false]]);
      await act(async () => { tree.root.findAllByType(Chip)[1].props.onPress(); });
      expect(chips()).toEqual([['UPI', false], ['Card', true]]);
      expect(offers).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({payWith: 'CARD'}));
      expect(shows('You save ₹10 on this order')).toBe(true);

      await press('Proceed to Checkout');
      expect(jest.mocked(checkoutSessionCoordinator.create).mock.calls[0][0].promotion).toEqual({code: 'PAYSAVE', paymentMethod: 'CARD'});
      jest.mocked(checkoutApi.getPaymentMethod).mockRejectedValueOnce(new Error('No connection. Try again.'));
      await press('Pay ₹131.20');
      expect(razorpayGateway.open).not.toHaveBeenCalled();
      await press('Pay ₹131.20');
      expect(razorpayGateway.open).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'CARD');
    });

    it('says on the bill page which way to pay the coupon needs', async () => {
      jest.mocked(checkoutSessionCoordinator.create).mockResolvedValue({...mockCheckout, paymentMethod: 'CARD'});
      await render();
      await press('Proceed to Checkout');
      expect(tree.root.findAllByType(Text).some(node => [node.props.children].flat(9).join('').includes('Card only, for your coupon'))).toBe(true);
    });

    it('looks and works as before for a coupon without such a limit', async () => {
      jest.spyOn(promotionsApi, 'cartOffers').mockResolvedValue({subtotalPaise: 8000, bestPromotionId: null, offers: [listed({}, 1000)]});
      await render();
      await pick(listed({}, 1000));
      expect(shows('You save ₹10 on this order')).toBe(true);
      expect(chips()).toEqual([]);
      await press('Proceed to Checkout');
      expect(jest.mocked(checkoutSessionCoordinator.create).mock.calls[0][0].promotion).toEqual({code: 'PAYSAVE'});
    });
  });

  describe('when the company pays a part of the meal', () => {
    const member: TeamMembership = {
      companyName: 'Acme', manager: false, payingNow: true, mealsLeftToday: 1, monthLeftPaise: null,
      allowance: {sharePercent: 50, maxPerMealPaise: 15000, mealDays: [0, 1, 2, 3, 4, 5, 6], windowStart: '00:00', windowEnd: '23:59'},
    };
    const coupon: CartCoupon = {
      offer: {id: 'p1', title: '10% off', code: 'FIRST10', discountKind: 'PERCENT', percentOff: 10, minOrderPaise: 0} as CouponOffer,
      state: 'APPLICABLE', discountPaise: 800, addMorePaise: 0, lockedReason: null,
    };
    const texts = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat(9).join(''));
    const officeSwitch = () => tree.root.findAll(node => node.props.accessibilityLabel === 'Use office meal' && node.props.onValueChange)[0];
    const turn = (value: boolean) => act(async () => { officeSwitch().props.onValueChange(value); });
    const intent = () => jest.mocked(checkoutSessionCoordinator.create).mock.lastCall![0];
    beforeEach(() => {
      mockFeaturesOn = ['corporate-meals'];
      resetOfficeMealForTests();
      jest.spyOn(teamMealsApi, 'me').mockResolvedValue(member);
      jest.spyOn(officeMealApi, 'share').mockResolvedValue(4000);
    });

    it.each([
      ['someone in no company', async () => null],
      ['a member outside meal times', async () => ({...member, payingNow: false})],
      ['a member without a meal left', async () => ({...member, mealsLeftToday: 0})],
      ['a server that does not answer', async () => Promise.reject(new Error('offline'))],
    ])('shows nothing to %s', async (_name, me) => {
      jest.spyOn(teamMealsApi, 'me').mockImplementation(me);
      await render();
      expect(tree.root.findAllByProps({testID: 'office-meal'})).toEqual([]);
      expect(officeMealApi.share).not.toHaveBeenCalled();
    });

    it('is off to start with; once on, the part is sent, is on the bill, and no time can be booked', async () => {
      jest.mocked(checkoutSessionCoordinator.create).mockResolvedValue({...mockCheckout, companyShare: money('40.00')});
      await render();
      expect(officeSwitch().props.value).toBe(false);
      expect(texts()).toContain('Acme pays ₹40 · 1 meal left today');
      await turn(true);
      await press('Proceed to Checkout');
      expect(intent().companyCharge).toEqual({kind: 'MEAL'});
      expect(texts()).toEqual(expect.arrayContaining(['₹91.20', 'Food ₹80 + delivery ₹40 + taxes ₹11.20 − company ₹40']));
      const bill = tree.root.findAll(node => /^To pay/.test(node.props.accessibilityLabel ?? '') && node.props.onPress)[0];
      await act(async () => { bill.props.onPress(); });
      expect(texts()).toEqual(expect.arrayContaining(['Acme pays', '−₹40']));
      expect(scheduledOrdersApi.getCapability).not.toHaveBeenCalled();
      // The server keeps the part for the bill that was left, so the customer is told why it is off.
      await act(async () => { mockBeforeRemove!({preventDefault: jest.fn()}); });
      expect(officeSwitch().props.value).toBe(false);
      expect(texts().some(line => line.includes('still held for a bill you left'))).toBe(true);
    });

    it('never goes together with a coupon: each one takes the other off and says so', async () => {
      jest.spyOn(promotionsApi, 'cartOffers').mockResolvedValue({subtotalPaise: 8000, bestPromotionId: 'p1', offers: [coupon]});
      await render();
      expect(texts()).toContain('FIRST10 applied');
      await turn(true);
      expect(texts()).not.toContain('FIRST10 applied');
      expect(texts()).toContain('FIRST10 is off: a coupon and an office meal can’t be used together.');
      await press('Proceed to Checkout');
      expect(intent()).toMatchObject({companyCharge: {kind: 'MEAL'}});
      expect(intent()).not.toHaveProperty('promotion');

      await act(async () => { mockBeforeRemove!({preventDefault: jest.fn()}); });
      await turn(true);
      await act(async () => { tree.root.findByType(CouponsScreen).props.onPick(coupon); });
      expect(officeSwitch().props.value).toBe(false);
      expect(texts()).toEqual(expect.arrayContaining(['FIRST10 applied', 'Office meal is off: a coupon and an office meal can’t be used together.']));
      await press('Proceed to Checkout');
      expect(intent()).toMatchObject({promotion: {code: 'FIRST10'}});
      expect(intent()).not.toHaveProperty('companyCharge');
    });

    it('lets a manager order for the team, within the seats', async () => {
      jest.spyOn(teamMealsApi, 'me').mockResolvedValue({...member, manager: true});
      jest.spyOn(teamMealsApi, 'company').mockResolvedValue({seatLimit: 25, members: 18, month: '2026-12'});
      await render();
      const people = (typed: string) => act(async () => {
        tree.root.findAll(node => node.props.accessibilityLabel === 'How many people' && node.props.onChangeText)[0].props.onChangeText(typed);
      });
      await act(async () => { tree.root.findAllByType(Chip).find(({props}) => props.label === 'Team meal')!.props.onPress(); });
      await people('26');
      expect(texts()).toContain('Type a number from 2 to 25');
      expect(officeSwitch().props.disabled).toBe(true);
      await people('10');
      expect(texts()).toContain('Acme pays ₹40 · for 10 people');
      await turn(true);
      await press('Proceed to Checkout');
      expect(intent().companyCharge).toEqual({kind: 'TEAM_MEAL', headcount: 10});
    });

    it('goes off with the reason when checkout refuses it, and the cart stays', async () => {
      jest.mocked(checkoutSessionCoordinator.create).mockRejectedValueOnce(new AppApiError('DAILY_MEALS_USED', 'Your company cannot pay for this order', 409));
      await render();
      await turn(true);
      await press('Proceed to Checkout');
      expect(tree.root.findAllByType(RecoverableErrorBanner)[0].props.message)
        .toBe('Your company already paid for your meals today. Office meal was turned off. Checkout again to pay it all yourself.');
      expect(officeSwitch().props.value).toBe(false);
      await press('Proceed to Checkout');
      expect(intent()).not.toHaveProperty('companyCharge');
    });

    it('is hidden while the cart has dish choices, which it cannot go with', async () => {
      mockFeaturesOn = ['corporate-meals', 'menu-options'];
      const dishId = mockSnapshot.lines[0].menuItemId;
      jest.mocked(menuOptionsApi.lookup).mockResolvedValue([{
        menuItemId: dishId, mealPeriods: [], version: 1,
        groups: [{id: 'size', name: 'Size', minSelect: 0, maxSelect: 1, choices: [{id: 'full', name: 'Full', priceDeltaPaise: 3000, available: true}]}],
      }]);
      await render();
      expect(tree.root.findAllByType(OfficeMealCard)[0].props.office.shown).toBe(true);
      await act(async () => { dishPicks.set(dishId, ['full']); });
      expect(tree.root.findAllByProps({testID: 'office-meal'})).toEqual([]);
      expect(tree.root.findByProps({testID: 'cart-choices-no-coupon'})).toBeDefined();
    });
  });

  describe('with a listed coupon Craves puts on by itself', () => {
    const first10: CartCoupon = {
      offer: {id: 'p1', title: '10% off', code: 'FIRST10', discountKind: 'PERCENT', percentOff: 10, minOrderPaise: 0} as CouponOffer,
      state: 'APPLICABLE', discountPaise: 800, addMorePaise: 0, lockedReason: null,
    };
    const list = {subtotalPaise: 8000, bestPromotionId: 'p1', offers: [first10]};
    const sent = () => jest.mocked(checkoutSessionCoordinator.create).mock.calls.map(([intent]) => intent.promotion);
    const setCart = (snapshot: CartSnapshot) => {
      mockState = {...mockState, cart: cartReducer(mockState.cart, cartActions.snapshotAccepted(snapshot))};
      mockSelectorResults.clear();
    };

    const goBack = () => act(async () => { mockBeforeRemove!({preventDefault: jest.fn()}); });
    it.each([
      ['Back from Checkout while the list is still loading', goBack, () => new Promise<never>(() => undefined)],
      ['Back from Checkout while the list cannot be loaded', goBack, () => Promise.reject(new AppApiError('CATALOG_UNAVAILABLE', 'Retry shortly', 503))],
      ['Edit on Checkout', () => act(async () => { tree.root.findAll(node => node.props.accessibilityLabel === 'Edit your order' && node.props.onPress)[0].props.onPress(); }), () => new Promise<never>(() => undefined)],
    ])('sends it again after %s', async (_name, leave, answer) => {
      const offers = jest.spyOn(promotionsApi, 'cartOffers').mockResolvedValue(list);
      await render();
      await press('Proceed to Checkout');
      await act(async () => {
        setCart({...mockSnapshot, lines: [], totals: {foodSubtotal: money('0.00')}});
        tree.update(<CustomerCartScreen />);
      });
      mockDispatch.mockImplementation(async (action: {type?: string}) => {
        if (action?.type === 'add') setCart(mockSnapshot);
        return {status: 'APPLIED', snapshot: action?.type === 'add' ? mockSnapshot : {...mockSnapshot, lines: []}};
      });
      offers.mockImplementation(answer);
      await leave();
      await press('Proceed to Checkout');
      expect(sent()).toEqual([{code: 'FIRST10'}, {code: 'FIRST10'}]);
    });

    it.each([
      ['keeps it when Craves could not check it right now', 'PROMOTIONS_UNAVAILABLE', {code: 'FIRST10'}],
      ['goes on without it when it was really refused', 'PROMO_PERSON_LIMIT', undefined],
    ])('%s', async (_name, code, next) => {
      jest.spyOn(promotionsApi, 'cartOffers').mockResolvedValue(list);
      jest.mocked(checkoutSessionCoordinator.create).mockRejectedValueOnce(new AppApiError(code, 'Refused', 503));
      await render();
      await press('Proceed to Checkout');
      await press('Proceed to Checkout');
      expect(sent()).toEqual([{code: 'FIRST10'}, next]);
    });

    it('sends it again after closing Razorpay unpaid and going back to the cart', async () => {
      const offers = jest.spyOn(promotionsApi, 'cartOffers').mockResolvedValue(list);
      jest.mocked(razorpayGateway.open).mockRejectedValueOnce(new AppApiError('PAYMENT_PROVIDER_FAILED', 'closed'));
      await render();
      await press('Proceed to Checkout');
      await act(async () => {
        setCart({...mockSnapshot, lines: [], totals: {foodSubtotal: money('0.00')}});
        tree.update(<CustomerCartScreen />);
      });
      const unpaid = {outcome: 'PENDING', checkout: mockCheckout, verification: {status: 'PENDING'}} as never;
      jest.mocked(paymentRecoveryCoordinator.recover).mockResolvedValueOnce(unpaid);
      jest.mocked(recoverPersistedPaymentAttempt).mockImplementation(async () => jest.mocked(pendingPaymentAttemptStore.save).mock.calls.length ? unpaid : null);
      await press('Pay ₹131.20');
      expect(razorpayGateway.open).toHaveBeenCalledTimes(1);
      jest.mocked(pendingPaymentAttemptStore.clear).mockImplementationOnce(async () => { jest.mocked(recoverPersistedPaymentAttempt).mockResolvedValue(null); });
      mockDispatch.mockImplementation(async (action: {type?: string}) => {
        if (action?.type === 'add') setCart(mockSnapshot);
        return {status: 'APPLIED', snapshot: action?.type === 'add' ? mockSnapshot : {...mockSnapshot, lines: []}};
      });
      offers.mockImplementation(() => new Promise<never>(() => undefined));
      await goBack();
      await press('Proceed to Checkout');
      expect(sent()).toEqual([{code: 'FIRST10'}, {code: 'FIRST10'}]);
    });

    it('stays on the cart and on the order while an older unpaid payment is remembered', async () => {
      jest.spyOn(promotionsApi, 'cartOffers').mockResolvedValue(list);
      const olderCheckout = {...mockCheckout, foodSubtotal: money('160.00'), grandTotal: money('211.20')};
      jest.mocked(recoverPersistedPaymentAttempt).mockResolvedValue({outcome: 'PENDING', checkout: olderCheckout, verification: {status: 'PENDING'}} as never);
      await render();
      await press('Proceed to Checkout');
      expect(sent()).toEqual([{code: 'FIRST10'}]);
    });

    it('waits for the first list before Proceed, and lets the order through when it fails', async () => {
      let fail!: (error: Error) => void;
      jest.spyOn(promotionsApi, 'cartOffers').mockImplementation(() => new Promise((_resolve, reject) => { fail = reject; }));
      await render();
      expect(button('Proceed to Checkout')!.props.disabled).toBe(true);
      await act(async () => fail(new Error('offline')));
      expect(button('Proceed to Checkout')!.props.disabled).toBe(false);
    });
  });

  describe('with dish choices, batches and a note', () => {
    const dishId = mockSnapshot.lines[0].menuItemId;
    const refusal = (code: string, message: string, status = 409) => new AppApiError(code, message, status);
    const banner = () => tree.root.findAllByType(RecoverableErrorBanner)[0]?.props;
    const created = () => jest.mocked(checkoutSessionCoordinator.create).mock.calls.map(([intent]) => intent);
    beforeEach(() => {
      mockFeaturesOn = ['menu-options'];
      jest.mocked(menuOptionsApi.lookup).mockResolvedValue([{
        menuItemId: dishId, mealPeriods: [], version: 1,
        groups: [{id: 'size', name: 'Size', minSelect: 1, maxSelect: 1, choices: [
          {id: 'half', name: 'Half', priceDeltaPaise: 0, available: true},
          {id: 'full', name: 'Full', priceDeltaPaise: 3000, available: true},
        ]}],
      }]);
    });

    it('shows the picks, adds their price and sends them without a coupon', async () => {
      await dishPicks.set(dishId, ['full']);
      await render();
      expect(shows('Full')).toBe(true);
      expect(tree.root.findByProps({testID: 'cart-choices-no-coupon'})).toBeDefined();
      await press('Proceed to Checkout');
      expect(created()[0]).toMatchObject({menuOptions: {[dishId]: ['full']}});
      expect(created()[0]).not.toHaveProperty('promotion');
    });
    it('asks for a missing choice before checkout', async () => {
      await render();
      expect(button('Proceed to Checkout')!.props.disabled).toBe(true);
      expect(banner().message).toContain('Size');
    });
    it('keeps the cart when orders do not take choices yet, and lets it through without them', async () => {
      await dishPicks.set(dishId, ['full']);
      jest.mocked(checkoutSessionCoordinator.create).mockRejectedValueOnce(refusal('MENU_OPTIONS_NOT_ENABLED', 'Choosing options at checkout is not enabled'));
      await render();
      await press('Proceed to Checkout');
      expect(banner().message).toContain('Choosing options at checkout is not enabled');
      expect(shows('Meal')).toBe(true);
      await press('Proceed to Checkout');
      expect(created()[1]).not.toHaveProperty('menuOptions');
    });
    it('never drops picks it could not check', async () => {
      await dishPicks.set(dishId, ['full']);
      jest.mocked(menuOptionsApi.lookup).mockRejectedValueOnce(new Error('offline'));
      await render();
      expect(button('Proceed to Checkout')!.props.disabled).toBe(true);
      await act(async () => { banner().onRetry(); });
      expect(button('Proceed to Checkout')!.props.disabled).toBe(false);
    });
    it('keeps portions of a batch, gives them back on a refusal and orders without them when orders do not use them', async () => {
      mockFeaturesOn = ['kitchen-capacity'];
      const batch = {id: 'b1', menuItemId: dishId, portions: 20, remaining: 12, open: true, readyAt: null, orderCutoff: null};
      jest.spyOn(dishBatchesApi, 'today').mockResolvedValue([batch] as never);
      jest.spyOn(dishBatchesApi, 'hold').mockResolvedValue('h1');
      const release = jest.spyOn(dishBatchesApi, 'release').mockResolvedValue(undefined);
      jest.mocked(checkoutSessionCoordinator.create)
        .mockRejectedValueOnce(refusal('BATCH_HOLD_EXPIRED', 'The hold ran out'))
        .mockRejectedValueOnce(refusal('BATCH_HOLDS_NOT_ENABLED', 'Batch holds at checkout are not enabled'));
      await render();
      await press('Proceed to Checkout');
      expect(created()[0]).toMatchObject({batchHolds: [{holdId: 'h1', menuItemId: dishId}]});
      expect(banner().message).toBe('The hold ran out');
      expect(release).toHaveBeenCalledWith('h1');
      await press('Proceed to Checkout');
      expect(created()).toHaveLength(3);
      expect(created()[2]).not.toHaveProperty('batchHolds');
      expect(button('Pay ₹131.20')).toBeDefined();
    });
    it('sends the note kept in Your taste', async () => {
      mockFeaturesOn = ['taste-memory'];
      jest.spyOn(tasteMemoryApi, 'profile').mockResolvedValue({spice: null, oil: null, note: 'Less salt please'});
      await render();
      await press('Proceed to Checkout');
      expect(created()[0]).toMatchObject({chefNote: 'Less salt please'});
    });
  });
});
