import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {AppApiError} from '../../../core/http/apiError';
import {ReviewActions} from './ReviewActions';

const mockApi = {markHelpful: jest.fn(), removeHelpful: jest.fn(), report: jest.fn()};
let mockSignedIn = true;

jest.mock('../../../app/store/hooks', () => ({
  useAppSelector: (select: (state: unknown) => unknown) => select({auth: {identity: mockSignedIn ? {id: 'user-1'} : null}}),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({top: 0, right: 0, bottom: 0, left: 0}),
}));
jest.mock('../../../design/reducedMotion', () => ({useReducedMotionPreference: () => true}));
jest.mock('../api/customerReviewsApi', () => ({
  CUSTOMER_REVIEW_EXTRAS_AVAILABLE: true,
  customerReviewsApi: {
    markHelpful: (...args: unknown[]) => mockApi.markHelpful(...args),
    removeHelpful: (...args: unknown[]) => mockApi.removeHelpful(...args),
    report: (...args: unknown[]) => mockApi.report(...args),
  },
}));

const REVIEW = '123e4567-e89b-42d3-a456-426614174000';
let tree: renderer.ReactTestRenderer;

const labelled = (label: string) =>
  tree.root.findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0];
const press = async (label: string) => {
  await act(async () => {
    labelled(label)!.props.onPress();
  });
};
const texts = () => JSON.stringify(tree.toJSON());
const mount = () =>
  act(() => {
    tree = renderer.create(<ReviewActions helpfulCount={2} reviewId={REVIEW} />);
  });

describe('ReviewActions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSignedIn = true;
  });
  afterEach(() => act(() => tree.unmount()));

  it('marks a review helpful and takes the mark back, with the count the server answers', async () => {
    mockApi.markHelpful.mockResolvedValue({reviewId: REVIEW, helpfulByCaller: true, helpfulCount: 3});
    mockApi.removeHelpful.mockResolvedValue({reviewId: REVIEW, helpfulByCaller: false, helpfulCount: 2});
    mount();
    expect(labelled('Helpful · 2')!.props.accessibilityState.selected).toBe(false);

    await press('Helpful · 2');
    expect(mockApi.markHelpful).toHaveBeenCalledWith(REVIEW);
    expect(labelled('Helpful · 3')!.props.accessibilityState.selected).toBe(true);

    await press('Helpful · 3');
    expect(mockApi.removeHelpful).toHaveBeenCalledWith(REVIEW);
    expect(labelled('Helpful · 2')!.props.accessibilityState.selected).toBe(false);
  });

  it("says why when the server refuses, such as a person's own review", async () => {
    mockApi.markHelpful.mockRejectedValue(
      new AppApiError('REVIEW_SELF_VOTE_NOT_ALLOWED', 'Request failed', 409, undefined, false, false, [], undefined, 'You cannot mark your own review as helpful.'),
    );
    mount();
    await press('Helpful · 2');
    expect(texts()).toContain('You cannot mark your own review as helpful.');
    expect(labelled('Helpful · 2')!.props.accessibilityState.selected).toBe(false);
  });

  it('sends a report with the chosen reason, once', async () => {
    mockApi.report.mockResolvedValue({reportId: 'r1', reviewId: REVIEW, reasonCode: 'SPAM', detail: null, createdAt: '2026-12-06T10:00:00Z'});
    mount();
    await press('Report');
    // No reason yet: nothing is sent.
    await press('Send report');
    expect(mockApi.report).not.toHaveBeenCalled();

    await press('Spam or advertising');
    await press('Send report');
    expect(mockApi.report).toHaveBeenCalledWith(REVIEW, {reasonCode: 'SPAM', detail: null});
    expect(texts()).toContain('Report sent. Craves will check this review.');
    expect(labelled('Report')).toBeUndefined();
  });

  it('shows nothing to a person who is not signed in', () => {
    mockSignedIn = false;
    mount();
    expect(tree.toJSON()).toBeNull();
  });
});
