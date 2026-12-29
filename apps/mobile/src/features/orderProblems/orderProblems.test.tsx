import React from 'react';
import {Text, TextInput} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {AppApiError} from '../../core/http/apiError';
import {apiClient} from '../../core/http/apiClient';
import {ChefOrderProblemCard, OrderProblemCard} from './OrderProblems';
import {orderProblemsApi, parseOrderProblem, typedPaise, windowText} from './orderProblemsApi';

jest.mock('../../core/advanced/advancedFeatures', () => ({useAdvancedFeature: () => true}));
jest.mock('../../core/http/apiClient', () => ({apiClient: {get: jest.fn(), post: jest.fn()}}));
jest.mock('../../app/store/hooks', () => ({
  useAppSelector: (pick: (state: unknown) => unknown) => pick({auth: {identity: {id: '11111111-1111-4111-8111-111111111401'}}}),
}));
jest.mock('react-native-safe-area-context', () => ({useSafeAreaInsets: () => ({top: 0, right: 0, bottom: 0, left: 0})}));

const get = apiClient.get as jest.Mock;
const post = apiClient.post as jest.Mock;
const problem = {id: 'd1', orderId: 'o1', category: 'WRONG_ITEMS', description: 'Got veg', status: 'OPEN', createdAt: '2026-12-23T10:00:00Z', chefStatement: null, refundPaise: null, decisionNote: null};
let tree: renderer.ReactTestRenderer;
const mount = async (element: React.ReactElement) => {
  const client = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: Infinity}}});
  await act(async () => {
    tree = renderer.create(<QueryClientProvider client={client}>{element}</QueryClientProvider>);
  });
  await act(async () => {
    await new Promise(resolve => setTimeout(() => resolve(undefined), 10));
  });
};
const shown = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat(3).join('')).join('|');
const press = (label: string) =>
  act(async () => {
    tree.root.findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0]!.props.onPress();
  });
const type = (label: string, value: string) =>
  act(async () => {
    tree.root.findAllByType(TextInput).find(node => node.props.accessibilityLabel === label)!.props.onChangeText(value);
  });
const serve = (answers: Record<string, unknown>) =>
  get.mockImplementation(async (url: string) => {
    const key = Object.keys(answers).find(end => url.endsWith(end));
    if (!key) throw new AppApiError('NOT_FOUND', 'x', 404);
    return {data: answers[key]};
  });

describe('order problems', () => {
  afterEach(() => act(() => tree?.unmount()));

  it('reads amounts and problems strictly', async () => {
    expect(['445', '35.5', '35.50', '0'].map(typedPaise)).toEqual([44_500, 3_550, 3_550, 0]);
    expect(['', '35.505', '-1', 'ten', '1,000'].map(typedPaise)).toEqual([null, null, null, null, null]);
    expect([windowText(48), windowText(72)]).toEqual(['within 48 hours', 'within 3 days']);
    expect(parseOrderProblem({...problem, status: 'MAYBE'})).toBeNull();
    serve({});
    await expect(orderProblemsApi.windowHours()).resolves.toBeNull();
  });

  it('sends a report with the amount in paise', async () => {
    serve({'/disputes/mine': [], '/disputes/policy': {windowHours: 72}});
    post.mockResolvedValue({data: {}});
    await mount(<OrderProblemCard order={{id: 'o1', status: 'DELIVERED', updatedAt: new Date().toISOString()}} title="#1 from sai" total="₹445" />);
    await press('Report a problem');
    await press('Wrong items');
    await type('What happened', ' Got veg ');
    await type('Amount you would like back in rupees', '120.50');
    await press('Send to Craves');
    expect(post).toHaveBeenLastCalledWith('/api/v1/advanced/trust/disputes', {orderId: 'o1', category: 'WRONG_ITEMS', description: 'Got veg', claimedPaise: 12_050});
  });

  it('shows the decision, and nothing once the time is over', async () => {
    serve({'/disputes/mine': [{...problem, status: 'RESOLVED', refundPaise: 3_500, decisionNote: 'Sorry about that'}], '/disputes/policy': {windowHours: 72}});
    await mount(<OrderProblemCard order={{id: 'o1', status: 'REFUNDED', updatedAt: new Date().toISOString()}} title="#1" total="₹445" />);
    expect(shown()).toContain('“Sorry about that”');
    expect(shown()).toContain('Craves decided to send back ₹35.');
    expect(shown()).not.toContain('Report a problem');
    act(() => tree.unmount());
    serve({'/disputes/mine': [], '/disputes/policy': {windowHours: 72}});
    await mount(<OrderProblemCard order={{id: 'o1', status: 'DELIVERED', updatedAt: '2026-01-01T00:00:00Z'}} title="#1" total="₹445" />);
    expect(shown()).toBe('');
  });

  it('lets the chef tell their side once', async () => {
    serve({'/chef/disputes': [problem, {...problem, id: 'd2', orderId: 'other'}]});
    post.mockResolvedValue({data: {}});
    await mount(<ChefOrderProblemCard orderId="o1" status="DELIVERED" />);
    expect(shown()).toContain('Customer reported: Wrong items');
    await type('Your side of what happened', 'Packed right');
    await press('Send to Craves');
    expect(post).toHaveBeenLastCalledWith('/api/v1/advanced/trust/chef/disputes/d1/statement', {statement: 'Packed right'});
  });
});
