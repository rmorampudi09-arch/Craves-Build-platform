import React from 'react';
import {Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {apiClient} from '../../core/http/apiClient';
import {OrderChangesCard, planDraft} from './OrderChanges';
import {answerTimeText, currentLines, parseAftercare, parseAskedChange, refundText, type AskedChange} from './orderChangesApi';

jest.mock('../../core/http/apiClient', () => ({apiClient: {get: jest.fn(), post: jest.fn()}}));
jest.mock('../../core/http/correlation', () => ({createCorrelationId: () => 'key-1'}));
jest.mock('react-native-safe-area-context', () => ({useSafeAreaInsets: () => ({top: 0, right: 0, bottom: 0, left: 0})}));
const mockAsked = jest.fn();
jest.mock('./useOrderChanges', () => ({useAskedChanges: () => mockAsked()}));
jest.mock('../kitchenProfile/query/kitchenProfileQueries', () => ({
  useCustomerKitchenProfileQuery: () => ({
    isPending: false,
    data: {
      menuItems: [
        {id: 'cheap', itemName: 'Veg curry', price: {amount: 90, currency: 'INR'}},
        {id: 'dear', itemName: 'Mutton', price: {amount: 300, currency: 'INR'}},
      ],
    },
  }),
}));

const NOW = Date.parse('2026-12-23T10:00:00Z');
const raw = (over: Record<string, unknown> = {}) => ({
  id: 'c1', orderId: 'o1', proposedBy: 'CHEF', status: 'PROPOSED', foodDeltaPaise: -2000, note: 'Gravy ran out', expired: false,
  expiresAt: '2026-12-23T10:08:30Z', version: 1, createdAt: '2026-12-23T09:58:30Z', answerNote: null,
  changes: [{orderItemId: 'l1', kind: 'REPLACE', itemName: 'Paneer curry', quantityBefore: 2, quantityAfter: 2, substituteName: 'Veg curry', note: null}],
  ...over,
});
const asked = (over: Record<string, unknown> = {}) => parseAskedChange(raw(over)) as AskedChange;
const order = {
  id: 'o1', kitchenId: 'k1', status: 'CHEF_ACCEPTED',
  items: [
    {id: 'l1', menuItemId: 'm1', itemName: 'Paneer curry', quantity: 2, unitPrice: '100.00'},
    {id: 'l2', menuItemId: 'm2', itemName: 'Biryani', quantity: 1, unitPrice: '220.00'},
  ],
};
const lines = [
  {id: 'l1', menuItemId: 'm1', name: 'Paneer curry', quantity: 2, unitPaise: 10_000},
  {id: 'l2', menuItemId: 'm2', name: 'Biryani', quantity: 1, unitPaise: 22_000},
];
const draft = {kind: null, quantity: 1, swapId: null, note: ''};
const dishes = [{id: 'cheap', name: 'Veg curry', paise: 9_000}];

describe('order changes', () => {
  it('reads what the server did and refuses what it cannot read', () => {
    expect(
      parseAftercare({canCancel: true, cancelUntil: '2026-12-23T10:05:00Z', refundedTotal: 105, changes: [{id: 'c', kind: 'ORDER_CHANGED', lines: [], refundAmount: 105, refundStatus: 'REFUND_PENDING'}]}),
    ).toEqual({canCancel: true, cancelUntil: '2026-12-23T10:05:00Z', changes: [{id: 'c', kind: 'ORDER_CHANGED', refundAmount: 105, refundStatus: 'REFUND_PENDING'}]});
    expect(parseAftercare({changes: []})).toBeNull();
    expect(parseAskedChange(raw({changes: [{kind: 'GROW'}]}))).toBeNull();
    expect(refundText({id: 'c', kind: 'ORDER_CHANGED', refundAmount: 105, refundStatus: 'REFUNDED'})).toBe('₹105 refund sent');
    expect(refundText({id: 'c', kind: 'ORDER_CHANGED', refundAmount: null, refundStatus: null})).toBeNull();
    expect(answerTimeText('2026-12-23T10:08:30Z', NOW)).toBe('in 9 minutes');
  });

  it('works on the dishes as accepted changes left them', () => {
    const removed = asked({status: 'ACCEPTED', changes: [{orderItemId: 'l2', kind: 'REMOVE', itemName: 'Biryani', quantityBefore: 1, quantityAfter: 0}]});
    const fewer = asked({status: 'ACCEPTED', changes: [{orderItemId: 'l1', kind: 'REDUCE', itemName: 'Paneer curry', quantityBefore: 2, quantityAfter: 1}]});
    const declined = asked({status: 'DECLINED', changes: [{orderItemId: 'l1', kind: 'REMOVE', itemName: 'Paneer curry', quantityBefore: 2, quantityAfter: 0}]});
    expect(currentLines(lines, [declined, fewer, removed]).map(line => [line.id, line.quantity])).toEqual([['l1', 1]]);
  });

  it('prices a request and waits until it is filled in', () => {
    expect(planDraft(lines, {l1: {...draft, kind: 'REDUCE'}, l2: {...draft, kind: 'ADJUST', note: ' no onions '}}, dishes)).toEqual({
      changes: [{orderItemId: 'l1', kind: 'REDUCE', quantity: 1}, {orderItemId: 'l2', kind: 'ADJUST', note: 'no onions'}],
      lessPaise: 10_000,
    });
    expect(planDraft(lines, {l1: {...draft, kind: 'REPLACE', swapId: 'cheap'}}, dishes)?.lessPaise).toBe(2_000);
    expect(planDraft(lines, {l1: {...draft, kind: 'REPLACE'}}, dishes)).toBeNull();
    expect(planDraft(lines, {l1: {...draft, kind: 'ADJUST'}}, dishes)).toBeNull();
    expect(planDraft(lines, {}, dishes)).toBeNull();
    expect(planDraft(lines, {l1: {...draft, kind: 'REMOVE'}, l2: {...draft, kind: 'REMOVE'}}, dishes)).toBeNull();
  });

  it('shows the chef suggestion, accepts the version shown, and asks for a cheaper swap', async () => {
    const post = apiClient.post as jest.Mock;
    post.mockResolvedValue({data: {}});
    const refetch = jest.fn();
    const onAnswered = jest.fn();
    const change = asked();
    mockAsked.mockReturnValue({on: true, asked: [change], now: NOW, waiting: change, refetch});
    let tree!: renderer.ReactTestRenderer;
    const render = () => <OrderChangesCard onAnswered={onAnswered} order={order} otherName="sai" who="CUSTOMER" />;
    await act(async () => {
      tree = renderer.create(render());
    });
    const shown = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat(3).join('')).join('|');
    const press = (label: string) =>
      act(async () => {
        tree.root.findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0]!.props.onPress();
      });
    expect(shown()).toContain('sai suggests a change');
    expect(shown()).toContain('Answer in 9 minutes');
    expect(shown()).toContain('₹20 + tax comes back to you.');
    expect(shown()).not.toContain('Change this order');
    await press('Accept change');
    expect(post).toHaveBeenLastCalledWith('/api/v1/advanced/order-amendments/c1/accept', {expectedVersion: 1});
    expect(onAnswered).toHaveBeenCalledTimes(1);

    mockAsked.mockReturnValue({on: true, asked: [], now: NOW, waiting: null, refetch});
    await act(async () => tree.update(render()));
    await press('Change this order');
    await press('Swap, Paneer curry');
    const dear = tree.root.findAll(node => node.props.accessibilityLabel === 'Mutton, costs more')[0]!;
    expect(dear.props.disabled).toBe(true);
    await press('Veg curry, ₹90');
    await press('Send to sai');
    expect(post).toHaveBeenLastCalledWith(
      '/api/v1/advanced/order-amendments/orders/o1',
      {changes: [{orderItemId: 'l1', kind: 'REPLACE', substituteMenuItemId: 'cheap'}]},
      {headers: {'Idempotency-Key': 'key-1'}},
    );
    act(() => tree.unmount());
  });
});
