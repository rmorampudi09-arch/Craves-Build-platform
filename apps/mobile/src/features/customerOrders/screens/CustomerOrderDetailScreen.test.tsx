import React from 'react';
import {Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {CustomerOrderDetailScreen} from './CustomerOrderDetailScreen';
import type {CustomerOrder} from '../domain/customerOrderTypes';
import type {CustomerOrderTracking} from '../domain/customerOrderTrackingTypes';

const money = (amount: string) => ({amount, currency: 'INR'});
const mockOrder: CustomerOrder = {
  id: '11111111-1111-4111-8111-111111111111',
  checkoutId: '22222222-2222-4222-8222-222222222222',
  kitchenId: '44444444-4444-4444-8444-444444444444',
  kitchenName: 'Home Kitchen',
  status: 'OUT_FOR_DELIVERY',
  currency: 'INR',
  foodSubtotal: money('180'),
  platformFee: money('10'),
  taxAmount: money('9'),
  deliveryFee: money('30'),
  grandTotal: money('229'),
  chefResponseNote: null,
  prepTimeMinutes: 25,
  deliveryAddress: null,
  items: [],
  chefAcceptance: null,
  createdAt: '2026-08-08T12:00:00Z',
  updatedAt: '2026-08-08T12:05:00Z',
};
const mockTracking: CustomerOrderTracking = {
  orderId: mockOrder.id,
  deliveryJobId: null,
  providerId: 'craves_fleet',
  status: 'IN_TRANSIT',
  trackingUrl: null,
  observedAt: '2026-08-08T12:10:00Z',
  history: [],
  courierLocation: null,
  deliveryCode: '4821',
  routePath: null,
};
const mockNavigate = jest.fn();
const mockRefetch = jest.fn();
const mockTrackingRefetch = jest.fn();
let mockOrderNow: CustomerOrder;
let mockTrackingNow: CustomerOrderTracking;

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    goBack: jest.fn(),
    navigate: jest.fn(),
    getParent: () => ({navigate: mockNavigate}),
  }),
  useRoute: () => ({params: {orderId: '11111111-1111-4111-8111-111111111111'}}),
  useIsFocused: () => true,
}));
jest.mock('../../../app/store/hooks', () => ({useAppSelector: () => null}));
jest.mock('../../../shared/components/ScreenShell', () => ({ScreenShell: 'ScreenShell'}));
jest.mock('../components/OrderMap', () => ({OrderMap: 'OrderMap'}));
jest.mock('../components/CustomerOrderMenuItemImage', () => ({CustomerOrderMenuItemImage: () => null}));
jest.mock('../../customerShell/components/CustomerChefAvatar', () => ({CustomerChefAvatar: () => null}));
jest.mock('../query/customerOrderCatalogQueries', () => ({useCustomerOrderKitchenPresentationQuery: () => ({data: undefined})}));
jest.mock('../query/customerOrdersQueries', () => ({
  useCustomerOrderDetailQuery: () => ({data: mockOrderNow, refetch: mockRefetch}),
  useCustomerOrderTrackingQuery: () => ({data: mockTrackingNow, refetch: mockTrackingRefetch}),
}));
jest.mock('../../checkout/api/checkoutApi', () => ({checkoutApi: {}}));
jest.mock('../../payment/domain/paymentHandoffCoordinator', () => ({paymentHandoffCoordinator: {}}));
jest.mock('../../payment/domain/persistedPaymentRecovery', () => ({}));
jest.mock('../../payment/domain/paymentRecoveryCoordinator', () => ({paymentRecoveryCoordinator: {}}));
jest.mock('../../payment/gateway/razorpayGateway', () => ({razorpayGateway: {}}));
jest.mock('../../payment/storage/pendingPaymentAttemptStore', () => ({pendingPaymentAttemptStore: {}}));
jest.mock('../../../shared/components/Button', () => ({Button: 'Button'}));
jest.mock('../../../shared/sound/appSounds', () => ({appSounds: {orderStatusSeen: jest.fn()}}));

describe('Customer order details, delivery code', () => {
  let tree: renderer.ReactTestRenderer;
  beforeEach(() => {
    mockOrderNow = mockOrder;
    mockTrackingNow = mockTracking;
  });
  afterEach(() => act(() => tree?.unmount()));
  const texts = () =>
    tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));
  const render = () => act(() => { tree = renderer.create(<CustomerOrderDetailScreen />); });

  it('shows the code and what to do with it while the order is out for delivery', () => {
    render();
    expect(texts()).toContain('Delivery code 4821');
    expect(texts()).toContain('Share this code with your rider when your food arrives.');
  });

  it('shows no code when the server sends none or the order is delivered', () => {
    mockTrackingNow = {...mockTracking, deliveryCode: null};
    render();
    expect(texts().some(text => text.startsWith('Delivery code'))).toBe(false);
    act(() => tree.unmount());

    mockTrackingNow = mockTracking;
    mockOrderNow = {...mockOrder, status: 'DELIVERED'};
    render();
    expect(texts().some(text => text.startsWith('Delivery code'))).toBe(false);
  });

  describe('chef accept countdown', () => {
    const waiting = (acceptance: CustomerOrder['chefAcceptance']): CustomerOrder => ({
      ...mockOrder,
      status: 'CHEF_ACCEPTANCE_PENDING',
      chefAcceptance: acceptance,
    });
    const times = (elapsedMs: number, lastChance: boolean) => {
      const requested = Date.now() - elapsedMs;
      return {
        requestedAt: new Date(requested).toISOString(),
        lastChanceAt: lastChance ? new Date(requested + 300_000).toISOString() : null,
        expiresAt: new Date(requested + (lastChance ? 330_000 : 300_000)).toISOString(),
        rejectionCode: null,
        clockOffsetMs: 0,
      };
    };
    const timedOut = (status: CustomerOrder['status'], note: string | null = null): CustomerOrder => ({
      ...mockOrder,
      status,
      chefResponseNote: note,
      chefAcceptance: {...times(400_000, false), rejectionCode: 'CHEF_ACCEPTANCE_TIMEOUT'},
    });

    afterEach(() => {
      jest.useRealTimers();
      mockRefetch.mockClear();
      mockNavigate.mockClear();
    });

    it('aWaitingOrderShowsTheCountdownAndTheRefundPill', () => {
      mockOrderNow = waiting(times(28_000, false));
      render();
      expect(texts().some(text => /^4:3\d$/.test(text))).toBe(true);
      expect(texts()).toContain('left for the chef to accept');
      expect(texts()).toContain('No answer in time? You get a full refund.');
    });

    it('aWaitingOrderWithoutTimesLooksLikeToday', () => {
      mockOrderNow = waiting(null);
      render();
      expect(texts()).toContain('The chef will confirm your order shortly.');
      expect(texts()).toContain('Live map opens once your order is picked up');
      expect(texts().some(text => text.includes('left for the chef'))).toBe(false);
    });

    it('theLastChanceTurnsTheTitleToStillWaiting', () => {
      mockOrderNow = waiting(times(310_000, true));
      render();
      expect(texts()).toContain('Still waiting');
      expect(texts()).toContain('last chance for the chef');
      expect(texts()).toContain('No answer: the order is cancelled and fully refunded.');
    });

    it('aTimedOutOrderShowsTheRefundBlockAndFindAnotherKitchen', () => {
      mockOrderNow = timedOut('REFUND_PENDING', 'The chef did not respond in time.');
      render();
      expect(texts()).toContain('Order cancelled');
      expect(texts()).toContain('No answer');
      expect(texts()).toContain('Refund in progress');
      expect(texts()).not.toContain('Note from the chef');
      act(() => tree.root.findByType('Button' as never).props.onPress());
      expect(mockNavigate).toHaveBeenCalledWith('Home');
    });

    it('aDeclinedOrderStillShowsTheChefNote', () => {
      mockOrderNow = {
        ...mockOrder,
        status: 'CHEF_REJECTED',
        chefResponseNote: 'Sorry, out of stock.',
        chefAcceptance: {...times(60_000, false), rejectionCode: 'CHEF_DECLINED'},
      };
      render();
      expect(texts()).toContain('Note from the chef');
    });

    it('pollsEveryFiveSecondsWhileTheCountdownRuns', () => {
      jest.useFakeTimers();
      mockOrderNow = waiting(times(28_000, true));
      render();
      act(() => {
        jest.advanceTimersByTime(4_999);
      });
      expect(mockRefetch).not.toHaveBeenCalled();
      act(() => {
        jest.advanceTimersByTime(1);
      });
      expect(mockRefetch).toHaveBeenCalledTimes(1);
    });

    const pollsAtTheOldPace = (acceptance: CustomerOrder['chefAcceptance']) => {
      jest.useFakeTimers();
      mockOrderNow = waiting(acceptance);
      render();
      act(() => {
        jest.advanceTimersByTime(29_999);
      });
      expect(mockRefetch).not.toHaveBeenCalled();
      act(() => {
        jest.advanceTimersByTime(1);
      });
      expect(mockRefetch).toHaveBeenCalledTimes(1);
    };

    it('pollsAtTheOldPaceWithoutALastChance', () => {
      pollsAtTheOldPace(times(28_000, false));
    });

    it('pollsAtTheOldPaceWithoutChefAcceptance', () => {
      pollsAtTheOldPace(null);
    });
  });
});
