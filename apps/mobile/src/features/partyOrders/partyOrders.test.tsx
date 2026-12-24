import React from 'react';
import {Text, TextInput} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {AppApiError} from '../../core/http/apiError';
import {apiClient} from '../../core/http/apiClient';
import {ChefPartyOrdersModal} from './ChefPartyOrders';
import {PartyOrdersModal} from './PartyOrders';
import {daysAgoText, indiaMomentText, whenMoment, whenOf} from './indiaTime';
import {askProblem, depositText, noticeText, paiseToRupees, parsePartyRequest, partyOrdersApi, partyState, rupeesToPaise} from './partyOrdersApi';

jest.mock('../../core/http/apiClient', () => ({apiClient: {get: jest.fn(), post: jest.fn(), request: jest.fn()}}));
jest.mock('../../core/http/correlation', () => ({createCorrelationId: () => 'key-1'}));
jest.mock('react-native-safe-area-context', () => ({useSafeAreaInsets: () => ({top: 0, right: 0, bottom: 0, left: 0})}));
jest.mock('expo-clipboard', () => ({setStringAsync: jest.fn(() => Promise.resolve(true))}));
const mockKitchen = jest.fn();
jest.mock('../kitchenProfile/query/kitchenProfileQueries', () => ({useCustomerKitchenProfileQuery: () => mockKitchen()}));

const REQUEST = '11111111-1111-4111-8111-111111111101';
const KITCHEN = '11111111-1111-4111-8111-111111111201';
const BIRYANI = '11111111-1111-4111-8111-111111111301';
const PANEER = '11111111-1111-4111-8111-111111111302';
const ORDER = '11111111-1111-4111-8111-111111111401';
const BASE = '/api/v1/advanced/bulk-orders';
const NOW = Date.parse('2026-11-10T06:30:00Z');
const api = apiClient as unknown as Record<'get' | 'post', jest.Mock>;

const policy = {version: 1, minPortions: 25, minLeadHours: 48, maxDaysAhead: 30, depositPercent: 20};
const asked = {
  id: REQUEST, kitchenId: KITCHEN, eventAt: '2026-11-15T14:00:00Z', guests: 40, notes: 'Medium spicy', portions: 45, status: 'REQUESTED',
  expired: false, totalPaise: null, depositPaise: null, depositPercent: null, quoteValidUntil: null, quoteNote: null, declineReason: null,
  version: 1, createdAt: '2026-11-10T05:00:00Z', orderId: null,
  lines: [
    {menuItemId: BIRYANI, name: 'Chicken biryani', quantity: 30, listPricePaise: 22000, unitPricePaise: null},
    {menuItemId: PANEER, name: 'Paneer curry', quantity: 15, listPricePaise: 10000, unitPricePaise: null},
  ],
};
const priced = {
  ...asked, status: 'QUOTED', version: 2, totalPaise: 735000, depositPaise: 147000, depositPercent: 20,
  quoteValidUntil: '2026-11-11T14:30:00Z', quoteNote: 'Raita included',
  lines: [{...asked.lines[0], unitPricePaise: 20000}, {...asked.lines[1], unitPricePaise: 9000}],
};

let tree: renderer.ReactTestRenderer;
const lines = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));
const press = async (label: string) => {
  await act(async () => {
    tree.root.findAll(node => (node.props.accessibilityLabel ?? node.props.label) === label && typeof node.props.onPress === 'function')[0]!.props.onPress();
  });
};
const type = (label: string, value: string) =>
  act(() => tree.root.findAllByType(TextInput).find(input => input.props.accessibilityLabel === label)!.props.onChangeText(value));
const mount = async (element: React.ReactElement) => {
  await act(async () => {
    tree = renderer.create(element);
  });
};

describe('party orders', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({now: NOW});
    mockKitchen.mockReturnValue({
      isPending: false,
      isError: false,
      data: {
        kitchenName: 'sai',
        displayName: null,
        menuItems: [
          {id: BIRYANI, itemName: 'Chicken biryani', price: {amount: 220, currency: 'INR'}, images: []},
          {id: PANEER, itemName: 'Paneer curry', price: {amount: 100, currency: 'INR'}, images: []},
        ],
      },
    });
  });
  afterEach(() => {
    if (tree) act(() => tree.unmount());
    jest.useRealTimers();
  });

  it('keeps India time and whole paise', () => {
    expect(whenMoment({date: '2026-11-15', time: '19:30'})).toBe('2026-11-15T14:00:00.000Z');
    expect(whenOf('2026-11-15T19:00:00Z')).toEqual({date: '2026-11-16', time: '00:30'});
    expect(indiaMomentText('2026-11-15T14:00:00Z')).toBe('Sun 15 Nov, 7:30 pm');
    expect(daysAgoText('2026-11-08T20:00:00Z', NOW)).toBe('yesterday');
    expect(['200', '199.5', '0.29', '100000', '100000.01', '12.345', '', '-1'].map(rupeesToPaise)).toEqual([20000, 19950, 29, 10000000, null, null, null, null]);
    expect([20000, 19950, 5].map(paiseToRupees)).toEqual(['200', '199.50', '0.05']);
  });

  it('follows the rules staff set and refuses a price that does not add up', () => {
    const draft = {eventAt: '2026-11-15T14:00:00Z', guests: '', portions: 25};
    expect(askProblem(draft, policy, NOW)).toBeNull();
    expect(askProblem({...draft, portions: 24}, policy, NOW)).toBe('Add at least 25 portions.');
    expect(askProblem({...draft, eventAt: '2026-11-12T06:00:00Z'}, policy, NOW)).toBe('Choose a time at least 2 days from now.');
    expect(askProblem({...draft, eventAt: '2026-12-11T06:30:00Z'}, policy, NOW)).toBe('Choose a date within the next 30 days.');
    expect([noticeText(24), noticeText(36), depositText(100), depositText(20), depositText(0)]).toEqual([
      '1 day', '36 hours', 'You pay the full price to confirm the party.', 'A 20% deposit confirms the party.', '',
    ]);
    expect(parsePartyRequest(priced)?.totalPaise).toBe(735000);
    expect(parsePartyRequest({...priced, totalPaise: 735001})).toBeNull();
    const accepted = parsePartyRequest({...priced, status: 'ACCEPTED'})!;
    expect(partyState(accepted, 'customer', NOW).label).toBe('Pay to confirm');
    expect(partyState({...accepted, orderId: ORDER}, 'customer', NOW).label).toBe('Accepted');
    expect(partyState(parsePartyRequest({...priced, expired: true})!, 'customer', NOW).label).toBe('Price ended');
  });

  it('asks a kitchen for a price', async () => {
    api.get.mockImplementation((url: string) => Promise.resolve({data: url.endsWith('/policy') ? policy : [asked]}));
    api.post.mockResolvedValue({data: asked});
    await mount(<PartyOrdersModal kitchen={{id: KITCHEN, name: 'sai'}} onClose={jest.fn()} onOpenOrder={jest.fn()} onPay={jest.fn()} visible />);
    expect(lines()).toContain('At least 25 portions, 2 days ahead. sai sends you a price.');

    await press('Ask sai for a price');
    expect(lines()).toContain('Choose the date and time of the party.');
    expect(api.post).not.toHaveBeenCalled();

    await press('Date');
    await press('15 November 2026');
    await press('7:30 pm');
    await press('Add Chicken biryani');
    type('Portions of Chicken biryani', '30');
    type('Guests, optional', '40');
    await press('Ask sai for a price');
    expect(api.post).toHaveBeenCalledWith(
      BASE,
      {kitchenId: KITCHEN, eventAt: '2026-11-15T14:00:00.000Z', guests: 40, items: [{menuItemId: BIRYANI, quantity: 30}]},
      {headers: {'Idempotency-Key': 'key-1'}},
    );
    expect(lines()).toEqual(expect.arrayContaining(['Party requests', 'sai · Sun 15 Nov', '45 portions · sent today', 'Waiting for price']));
  });

  it('says party orders are not open while staff have set no rules', async () => {
    api.get.mockRejectedValue(new AppApiError('BULK_POLICY_NOT_SET', 'x', 404));
    await mount(<PartyOrdersModal kitchen={{id: KITCHEN, name: 'sai'}} onClose={jest.fn()} onOpenOrder={jest.fn()} onPay={jest.fn()} visible />);
    expect(lines()).toContain('Party orders are not open yet.');
  });

  it('shows the price, accepts the version on screen and goes on to pay', async () => {
    const onPay = jest.fn();
    api.get.mockResolvedValue({data: [priced]});
    api.post.mockResolvedValue({data: {...priced, status: 'ACCEPTED', version: 3}});
    await mount(<PartyOrdersModal onClose={jest.fn()} onOpenOrder={jest.fn()} onPay={onPay} visible />);
    expect(lines()).toEqual(
      expect.arrayContaining(['Price ready', '₹200 each · ₹6,000', '₹90 each · ₹1,350', '₹7,350', 'Deposit to confirm (20%)', '₹1,470', 'This price is valid until Wed 11 Nov, 8:00 pm']),
    );
    await press('Accept price');
    expect(api.post).toHaveBeenCalledWith(`${BASE}/${REQUEST}/accept`, {expectedVersion: 2});
    expect(onPay).toHaveBeenCalledWith(expect.objectContaining({id: REQUEST, status: 'ACCEPTED'}));
    expect(lines()).toContain('Pay to confirm');

    api.post.mockRejectedValue(new AppApiError('X', 'x', 500));
    await expect(partyOrdersApi.checkout(REQUEST, ORDER, ' Less oil ')).rejects.toThrow();
    expect(api.post).toHaveBeenLastCalledWith(`/api/v1/checkout/party-orders/${REQUEST}`, {deliveryAddressId: ORDER, chefNote: 'Less oil'});
  });

  it('lets the chef price every dish and send it', async () => {
    api.get.mockImplementation((url: string) => Promise.resolve({data: url.endsWith('/policy') ? {...policy, depositPercent: 100} : [asked]}));
    api.post.mockResolvedValue({data: priced});
    await mount(<ChefPartyOrdersModal onClose={jest.fn()} visible />);
    await press('Sun 15 Nov, 7:30 pm, 40 guests · 45 portions · asked today, Needs your price');
    expect(lines()).toContain("The customer pays the full price to confirm. You don't see their name or number until then.");

    type('Price for one Chicken biryani, in rupees', '200');
    await press('Send price');
    expect(lines()).toContain('Enter a price for every dish, up to ₹1,00,000 a portion.');
    type('Price for one Paneer curry, in rupees', '90');
    expect(lines()).toContain('₹7,350');
    await press('Date');
    await press('11 November 2026');
    await press('8:00 pm');
    await press('Send price');
    expect(api.post).toHaveBeenCalledWith(`${BASE}/chef/requests/${REQUEST}/quote`, {
      lines: [{menuItemId: BIRYANI, unitPricePaise: 20000}, {menuItemId: PANEER, unitPricePaise: 9000}],
      validUntil: '2026-11-11T14:30:00.000Z',
      expectedVersion: 1,
    });
    expect(lines()).toContain('Price sent');
  });
});
