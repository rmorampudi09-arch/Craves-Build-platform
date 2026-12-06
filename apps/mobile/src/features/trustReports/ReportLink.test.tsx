import React from 'react';
import {Text, TextInput} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {AppApiError} from '../../core/http/apiError';
import {apiClient} from '../../core/http/apiClient';
import {missingParts} from '../tasteData/tasteData';
import {ReportLink} from './ReportLink';

let mockOn = true;
let mockSignedIn = true;
jest.mock('../../core/advanced/advancedFeatures', () => ({useAdvancedFeature: () => mockOn}));
jest.mock('../../app/store/hooks', () => ({
  useAppSelector: (select: (state: unknown) => unknown) => select({auth: {identity: mockSignedIn ? {id: 'user-1'} : null}}),
}));
jest.mock('../../core/http/apiClient', () => ({apiClient: {post: jest.fn(), get: jest.fn(), put: jest.fn(), delete: jest.fn()}}));
jest.mock('react-native-safe-area-context', () => ({useSafeAreaInsets: () => ({top: 0, right: 0, bottom: 0, left: 0})}));
jest.mock('../../design/reducedMotion', () => ({useReducedMotionPreference: () => true}));

const DISH = '11111111-1111-4111-8111-111111111101';
const post = apiClient.post as jest.Mock;
let tree: renderer.ReactTestRenderer;
const lines = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));
const labelled = (label: string) =>
  tree.root.findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0];
const press = async (label: string) => {
  await act(async () => {
    labelled(label)!.props.onPress();
  });
};
const mount = () =>
  act(() => {
    tree = renderer.create(<ReportLink name="Chicken biryani" targetId={DISH} targetType="DISH" />);
  });

describe('report a dish or kitchen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockOn = true;
    mockSignedIn = true;
  });
  afterEach(() => tree && act(() => tree.unmount()));

  it('sends a report only with a reason and details, then says it was sent', async () => {
    post.mockResolvedValue({data: {}});
    mount();
    await press('Report this dish');
    await press('Send report');
    await press('Wrong label');
    await press('Send report');
    expect(post).not.toHaveBeenCalled();

    act(() => tree.root.findByType(TextInput).props.onChangeText(' Marked mild, but it was very spicy. '));
    await press('Send report');
    expect(post).toHaveBeenCalledWith('/api/v1/advanced/trust/reports', {
      targetType: 'DISH',
      targetId: DISH,
      reason: 'WRONG_LABEL',
      details: 'Marked mild, but it was very spicy.',
    });
    expect(lines()).toContain('Report sent. Craves staff will look at it.');
    expect(labelled('Report this dish')).toBeUndefined();
  });

  it("shows the server's words when this was already reported", async () => {
    post.mockRejectedValue(
      new AppApiError('REPORT_EXISTS', 'Request failed', 409, undefined, false, false, [], undefined, 'You already reported this; our team is looking at it'),
    );
    mount();
    await press('Report this dish');
    await press('Hygiene');
    act(() => tree.root.findByType(TextInput).props.onChangeText('Hair in the food'));
    await press('Send report');
    expect(lines()).toContain('You already reported this; our team is looking at it');
  });

  it('is not offered to a person who is not signed in, or while the server does not offer it', () => {
    mockSignedIn = false;
    mount();
    expect(tree.toJSON()).toBeNull();
    act(() => tree.unmount());

    mockSignedIn = true;
    mockOn = false;
    mount();
    expect(tree.toJSON()).toBeNull();
  });
});

describe('full data download', () => {
  it('counts the parts the server could not read', () => {
    expect(missingParts({complete: false, missing: ['favorites', 'food-lists']})).toBe(2);
    expect(missingParts({complete: true, missing: []})).toBe(0);
    expect(missingParts(null)).toBe(0);
  });
});
