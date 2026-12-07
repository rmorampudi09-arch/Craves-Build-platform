import React from 'react';
import {Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {EmailAccountChooser, emailAccountRoles} from './EmailAccountChooser';

jest.mock('react-native-safe-area-context', () => ({useSafeAreaInsets: () => ({top: 0, right: 0, bottom: 0, left: 0})}));
jest.mock('../../../design/reducedMotion', () => ({useReducedMotionPreference: () => true}));

const accounts = [
  {accountId: '11111111-1111-4111-8111-111111111101', phone: '+91 ••••• 43210', roles: ['CUSTOMER', 'CHEF'], current: true},
  {accountId: '11111111-1111-4111-8111-111111111102', phone: '+91 ••••• 78901', roles: ['CUSTOMER'], current: false},
];

describe('EmailAccountChooser', () => {
  let tree: renderer.ReactTestRenderer;
  const lines = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));
  const labelled = (label: string) =>
    tree.root.findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0];
  afterEach(() => act(() => tree.unmount()));

  it('lists each account by its masked number and what it is used for, and hands back the pick', () => {
    const onChoose = jest.fn();
    const onCancel = jest.fn();
    act(() => {
      tree = renderer.create(<EmailAccountChooser accounts={accounts} email="asha@example.com" onCancel={onCancel} onChoose={onChoose} />);
    });
    expect(lines()).toEqual(
      expect.arrayContaining([
        'Choose an account',
        'asha@example.com is on 2 Craves accounts. Pick the one to open.',
        '+91 ••••• 43210',
        'Customer and chef',
        '+91 ••••• 78901',
        'Customer',
      ]),
    );

    act(() => labelled('Account +91 ••••• 78901')!.props.onPress());
    expect(onChoose).toHaveBeenCalledWith(accounts[1].accountId);

    act(() => labelled('Use phone OTP instead')!.props.onPress());
    expect(onCancel).toHaveBeenCalledWith(true);
  });

  it('names the roles', () => {
    expect(emailAccountRoles(['CHEF', 'CUSTOMER'])).toBe('Customer and chef');
    expect(emailAccountRoles(['CHEF'])).toBe('Chef');
    expect(emailAccountRoles([])).toBe('Customer');
  });
});
