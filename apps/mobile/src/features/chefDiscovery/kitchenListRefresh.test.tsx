import React from 'react';
import {AppState} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {nearbyChefDiscoveryQueryPrefix, useKitchenListRefresh} from './query/nearbyChefDiscoveryQueries';

const mockRefetch = jest.fn();
jest.mock('@tanstack/react-query', () => {
  const client = {refetchQueries: (filter: unknown) => mockRefetch(filter)};
  return {useQueryClient: () => client};
});
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (effect: () => () => void) => require('react').useEffect(effect, [effect]),
}));

function Screen() {
  useKitchenListRefresh();
  return null;
}

it('reads old kitchen lists again on coming back to the screen or the app, not on leaving it', () => {
  const listen = jest.spyOn(AppState, 'addEventListener');
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(<Screen />);
  });
  // Only lists on screen that are already old: a fresh one is not asked again.
  expect(mockRefetch.mock.calls).toEqual([[{queryKey: nearbyChefDiscoveryQueryPrefix, type: 'active', stale: true}]]);

  const onAppState = listen.mock.calls.at(-1)![1];
  onAppState('background');
  expect(mockRefetch).toHaveBeenCalledTimes(1);
  onAppState('active');
  expect(mockRefetch).toHaveBeenCalledTimes(2);
  act(() => tree.unmount());
});
