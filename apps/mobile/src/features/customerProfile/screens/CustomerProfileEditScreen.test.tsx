import React from 'react';
import {Alert, TextInput} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {CustomerProfileEditScreen} from './CustomerProfileEditScreen';

const mockDispatch = jest.fn();
let mockPrevented: boolean;
let mockStopped: (options: {data: {action: unknown}}) => void;
const mockProfile = {status: 'ready', data: {profile: {firstName: 'Asha', lastName: 'Rao', email: 'qa@example.com', registeredPhone: {last4: null}}}};

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({goBack: jest.fn(), dispatch: mockDispatch}),
  usePreventRemove: (on: boolean, stopped: typeof mockStopped) => {
    mockPrevented = on;
    mockStopped = stopped;
  },
}));
jest.mock('../../../app/navigation/CustomerBottomNavController', () => ({useCustomerBottomNavScroll: () => ({})}));
jest.mock('../../../shared/components/ScreenShell', () => ({ScreenShell: require('react-native').View}));
jest.mock('../components/EmailVerificationPanel', () => ({EmailVerificationPanel: () => null}));
jest.mock('../query/customerProfileQueries', () => ({
  useCustomerProfileQuery: () => ({contractState: mockProfile}),
  useUpdateCustomerProfileMutation: () => ({isPending: false, mutateAsync: jest.fn()}),
}));

it('asks before any way out, the iPhone swipe back too, once something was changed', () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(<CustomerProfileEditScreen />);
  });
  expect(mockPrevented).toBe(false);
  act(() => tree.root.findAllByType(TextInput)[0]!.props.onChangeText('Usha'));
  expect(mockPrevented).toBe(true);

  const action = {type: 'POP'};
  mockStopped({data: {action}});
  expect(alert).toHaveBeenCalledWith('Discard changes?', expect.any(String), expect.any(Array));
  expect(mockDispatch).not.toHaveBeenCalled();
  alert.mock.calls[0]![2]!.find(choice => choice.text === 'Discard')!.onPress!();
  expect(mockDispatch).toHaveBeenCalledWith(action);
  act(() => tree.unmount());
});
