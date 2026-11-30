import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {CustomerNotificationsScreen} from './CustomerNotificationsScreen';

const mockParentNavigate = jest.fn();
const mockNavigation = {navigate: jest.fn(), getParent: jest.fn(() => ({navigate: mockParentNavigate}))};

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
  useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
}));
jest.mock('../../../design/reducedMotion', () => ({useReducedMotionPreference: () => true}));
jest.mock('@react-navigation/native', () => ({useNavigation: () => mockNavigation}));
jest.mock('../../../app/navigation/CustomerBottomNavController', () => ({
  useCustomerBottomNavScroll: () => ({onScroll: jest.fn(), scrollEventThrottle: 16}),
}));
jest.mock('../query/customerNotificationQueries', () => ({
  useCustomerNotificationsListQuery: () => ({
    data: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        title: 'A chef answered',
        body: 'Your plan request has news.',
        noticeType: 'PLAN_REQUEST_UPDATE',
        targetType: 'PLAN_REQUEST',
        targetId: '22222222-2222-4222-8222-222222222222',
        readAt: '2026-12-01T08:00:00.000Z',
        createdAt: new Date().toISOString(),
      },
    ],
    unreadCount: 0,
    sessionRequired: false,
    isPending: false,
    isError: false,
    isRefetching: false,
    v2Available: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    refetch: jest.fn(() => Promise.resolve()),
    fetchNextPage: jest.fn(() => Promise.resolve()),
  }),
  useMarkCustomerNotificationRead: () => ({mutateAsync: jest.fn(), isPending: false}),
  useMarkAllCustomerNotificationsRead: () => ({mutateAsync: jest.fn(), isPending: false}),
}));

describe('CustomerNotificationsScreen', () => {
  it('aPlanRequestNoticeOpensTheRequestFromAnyTab', async () => {
    let tree: renderer.ReactTestRenderer | undefined;
    act(() => {
      tree = renderer.create(<CustomerNotificationsScreen />);
    });
    const row = tree!.root.find(
      n => typeof n.type !== 'string' && String(n.props.accessibilityLabel).startsWith('A chef answered'),
    );
    await act(async () => {
      row.props.onPress();
    });
    expect(mockParentNavigate).toHaveBeenCalledWith('Home', {
      screen: 'CustomerSettingsSubscription',
      params: {
        screen: 'CustomPlanRequest',
        params: {requestId: '22222222-2222-4222-8222-222222222222'},
        initial: false,
      },
    });
    expect(mockNavigation.navigate).not.toHaveBeenCalled();
    act(() => tree?.unmount());
  });
});
