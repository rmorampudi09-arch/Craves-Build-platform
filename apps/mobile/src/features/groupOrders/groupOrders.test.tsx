import React from 'react';
import {Alert, Switch, Text, TextInput} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {AppApiError} from '../../core/http/apiError';
import {apiClient} from '../../core/http/apiClient';
import {GroupOrdersModal} from './GroupOrders';
import {groupOrdersApi, parseGroupOrder, timeLeftText} from './groupOrdersApi';

jest.mock('../../core/advanced/advancedFeatures', () => ({useAdvancedFeature: () => true}));
jest.mock('../../core/http/apiClient', () => ({
  apiClient: {get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn()},
}));
jest.mock('react-native-safe-area-context', () => ({useSafeAreaInsets: () => ({top: 0, right: 0, bottom: 0, left: 0})}));
jest.mock('expo-clipboard', () => ({setStringAsync: jest.fn(() => Promise.resolve(true))}));
const mockKitchen = jest.fn();
jest.mock('../kitchenProfile/query/kitchenProfileQueries', () => ({
  useCustomerKitchenProfileQuery: () => mockKitchen(),
}));

const GROUP = '11111111-1111-4111-8111-111111111101';
const KITCHEN = '11111111-1111-4111-8111-111111111201';
const DISH = '11111111-1111-4111-8111-111111111301';
const HOST = '11111111-1111-4111-8111-111111111401';
const FRIEND = '11111111-1111-4111-8111-111111111402';
const BASE = '/api/v1/advanced/group-orders';
const api = apiClient as unknown as Record<'get' | 'post' | 'put' | 'delete', jest.Mock>;

const view = (overrides: Record<string, unknown> = {}) => ({
  id: GROUP,
  kitchenId: KITCHEN,
  title: 'sai group order',
  status: 'OPEN',
  joinCode: 'AB12CD34',
  joinUntil: new Date(Date.now() + 42 * 60_000).toISOString(),
  version: 5,
  youAreHost: true,
  subtotalPaise: 18000,
  participants: [
    {participantId: HOST, displayName: 'Ravi', role: 'HOST', you: true, subtotalPaise: 18000, items: [{menuItemId: DISH, itemName: 'Chicken biryani', quantity: 1, lineTotalPaise: 18000}]},
    {participantId: FRIEND, displayName: 'Asha', role: 'GUEST', you: false, subtotalPaise: 0, items: []},
  ],
  ...overrides,
});

let tree: renderer.ReactTestRenderer;
const onCheckedOut = jest.fn();
const lines = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));
const labelled = (label: string) =>
  tree.root.findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0];
const press = async (label: string) => {
  await act(async () => {
    labelled(label)!.props.onPress();
  });
};
const mount = async (startKitchen?: {id: string; name: string}) => {
  await act(async () => {
    tree = renderer.create(<GroupOrdersModal onCheckedOut={onCheckedOut} onClose={jest.fn()} startKitchen={startKitchen} visible />);
  });
};

describe('group orders', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    api.get.mockResolvedValue({data: []});
  });
  afterEach(() => {
    if (tree) act(() => tree.unmount());
    jest.useRealTimers();
  });

  it('reads a group and says how long it stays open', () => {
    const group = parseGroupOrder(view())!;
    expect(group.people.map(person => [person.displayName, person.host, person.you])).toEqual([
      ['Ravi', true, true],
      ['Asha', false, false],
    ]);
    expect(parseGroupOrder({...view(), participants: [{participantId: 'x', items: []}]})).toBeNull();
    const now = Date.parse('2026-12-06T10:00:00Z');
    expect(timeLeftText('2026-12-06T10:41:10Z', now)).toBe('Open for 42 min');
    expect(timeLeftText('2026-12-06T12:05:00Z', now)).toBe('Open for 2 h 5 min');
    expect(timeLeftText('2026-12-06T09:00:00Z', now)).toBe('');
  });

  it('starts a group for the kitchen and shows the host the code and the people', async () => {
    api.post.mockResolvedValue({data: view()});
    await mount({id: KITCHEN, name: 'sai'});
    act(() => tree.root.findAllByType(TextInput)[0]!.props.onChangeText('Ravi'));
    await press('Start a group order from sai');

    expect(api.post).toHaveBeenCalledWith(BASE, {kitchenId: KITCHEN, title: 'sai group order', hostDisplayName: 'Ravi'});
    expect(lines()).toEqual(
      expect.arrayContaining(['AB12CD34', 'People · 2', 'Ravi (you) · Host', '1 × Chicken biryani', 'Asha', 'No dishes yet', '₹180']),
    );
  });

  it('joins with a code and shows a friend no host controls', async () => {
    api.post.mockResolvedValue({
      data: view({youAreHost: false, participants: [view().participants[0], {...view().participants[1], you: true}].map((p, i) => ({...p, you: i === 1}))}),
    });
    await mount();
    act(() => tree.root.findAllByType(TextInput)[1]!.props.onChangeText('ab12 cd34'));
    await press('Join');

    expect(api.post).toHaveBeenCalledWith(`${BASE}/join`, {code: 'AB12CD34'});
    expect(labelled('Review and pay')).toBeUndefined();
    expect(labelled('Leave this group')).toBeDefined();
    expect(lines()).toContain('The host pays for the whole order. Settle your share with them directly.');
  });

  it("locks the group, sends everyone's dishes to the host's cart and asks before replacing a cart that has dishes", async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    api.get.mockImplementation((url: string) => Promise.resolve({data: url === BASE ? [{id: GROUP, kitchenId: KITCHEN, title: 'sai group order', status: 'OPEN', youAreHost: true}] : view()}));
    await mount();
    await press('sai group order');

    api.post.mockImplementation((url: string) => {
      if (url.endsWith('/lock')) return Promise.resolve({data: view({status: 'LOCKED', version: 6})});
      return Promise.reject(new AppApiError('HOST_CART_NOT_EMPTY', 'Request failed', 409));
    });
    await press('Review and pay');
    expect(api.post).toHaveBeenNthCalledWith(1, `${BASE}/${GROUP}/lock`, undefined, {headers: {'If-Match': '"5"'}});
    expect(api.post).toHaveBeenNthCalledWith(2, `${BASE}/${GROUP}/checkout`, {applyToCart: true, replaceCart: false}, {headers: {'If-Match': '"6"'}});
    expect(onCheckedOut).not.toHaveBeenCalled();
    expect(alert.mock.calls[0]![0]).toBe('Replace your cart?');

    api.post.mockResolvedValue({data: {}});
    await act(async () => {
      (alert.mock.calls[0]![2] as {text: string; onPress?: () => void}[])[1]!.onPress!();
    });
    expect(api.post).toHaveBeenLastCalledWith(`${BASE}/${GROUP}/checkout`, {applyToCart: true, replaceCart: true}, {headers: {'If-Match': '"6"'}});
    expect(onCheckedOut).toHaveBeenCalledTimes(1);
  });

  it("adds a dish to the caller's own part of the group from the kitchen's menu", async () => {
    mockKitchen.mockReturnValue({
      isPending: false,
      isError: false,
      data: {kitchenName: 'sai', displayName: null, menuItems: [{id: DISH, itemName: 'Chicken biryani', price: {amount: 180, currency: 'INR'}, images: []}]},
    });
    api.get.mockImplementation((url: string) => Promise.resolve({data: url === BASE ? [{id: GROUP, kitchenId: KITCHEN, title: 'sai group order', status: 'OPEN', youAreHost: true}] : view()}));
    await mount();
    await press('sai group order');
    await press('Add dishes');

    api.put.mockResolvedValue({data: view()});
    await press('One more Chicken biryani');
    expect(api.put).toHaveBeenCalledWith(`${BASE}/${GROUP}/my-items/${DISH}`, {quantity: 2});

    api.delete.mockResolvedValue({data: view()});
    await press('One less Chicken biryani');
    expect(api.delete).toHaveBeenCalledWith(`${BASE}/${GROUP}/my-items/${DISH}`);
  });

  it('offers no dishes from a kitchen its chef has closed', async () => {
    mockKitchen.mockReturnValue({
      isPending: false,
      isError: false,
      data: {closed: true, kitchenName: 'sai', displayName: null, menuItems: [{id: DISH, itemName: 'Chicken biryani', price: {amount: 180, currency: 'INR'}, images: []}]},
    });
    api.get.mockImplementation((url: string) => Promise.resolve({data: url === BASE ? [{id: GROUP, kitchenId: KITCHEN, title: 'sai group order', status: 'OPEN', youAreHost: true}] : view()}));
    await mount();
    await press('sai group order');
    await press('Add dishes');
    expect(lines()).toContain('This kitchen has no dishes to order right now.');
  });

  it("shows the server's reason when it refuses, and the lock switch follows the group", async () => {
    api.get.mockImplementation((url: string) => Promise.resolve({data: url === BASE ? [{id: GROUP, kitchenId: KITCHEN, title: 'sai group order', status: 'OPEN', youAreHost: true}] : view()}));
    await mount();
    await press('sai group order');
    expect(tree.root.findByType(Switch).props.value).toBe(false);

    api.post.mockRejectedValue(new AppApiError('GROUP_NOT_OPEN', 'Request failed', 409, undefined, false, false, [], undefined, 'Only an open group order can be locked'));
    await act(async () => {
      tree.root.findByType(Switch).props.onValueChange(true);
    });
    expect(lines()).toContain('Only an open group order can be locked');
    await expect(groupOrdersApi.mine()).resolves.toHaveLength(1);
  });
});
