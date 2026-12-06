import React from 'react';
import {Text, TextInput} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {CustomerRegistrationScreen} from './CustomerRegistrationScreen';

const mockSave = jest.fn();
let mockVerify: ((email: string) => void) | undefined;

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
  useSafeAreaInsets: () => ({top: 0, right: 0, bottom: 0, left: 0}),
}));
jest.mock('../../../app/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (select: (state: unknown) => unknown) =>
    select({auth: {accountResolution: {flow: 'CUSTOMER', onboardingStatus: 'PROFILE_REQUIRED'}}}),
}));
jest.mock('../api/profileApi', () => ({profileApi: {saveCustomerProfile: (...args: unknown[]) => mockSave(...args)}}));
jest.mock('../state/logoutCoordinator', () => ({completeLogout: jest.fn()}));
// The real panel talks to the server; here it only hands back "this email is verified".
jest.mock('../../customerProfile/components/EmailVerificationPanel', () => ({
  EmailVerificationPanel: ({email, onVerified}: {email: string; onVerified: (email: string) => void}) => {
    mockVerify = onVerified;
    const {Text: Label} = require('react-native');
    return <Label>{`verify panel for ${email}`}</Label>;
  },
}));

const navigation = {replace: jest.fn()};
let tree: renderer.ReactTestRenderer;
const lines = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));
// The form's onChange answers a promise, so every keystroke is awaited.
const type = (placeholder: string, value: string) =>
  act(async () => {
    await tree.root.findAllByType(TextInput).find(input => input.props.placeholder === placeholder)!.props.onChangeText(value);
  });
const create = async () => {
  const button = tree.root.findAll(
    node => node.props.accessibilityLabel === 'Create profile' && typeof node.props.onPress === 'function',
  )[0]!;
  await act(async () => {
    await button.props.onPress();
  });
};

describe('CustomerRegistrationScreen', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    mockVerify = undefined;
    mockSave.mockResolvedValue({});
    act(() => {
      tree = renderer.create(<CustomerRegistrationScreen navigation={navigation as never} route={{} as never} />);
    });
    await type('First name', 'Asha');
    await type('Last name', 'Rao');
  });
  afterEach(() => act(() => tree.unmount()));

  it('creates a profile without an email and shows no verify step', async () => {
    expect(lines().join('|')).not.toContain('verify panel');
    await create();
    expect(mockSave).toHaveBeenCalledWith({firstName: 'Asha', lastName: 'Rao'});
    expect(navigation.replace).toHaveBeenCalledWith('CustomerAccountStatus');
  });

  it('offers to verify a typed email and does not send it before it is verified', async () => {
    await type('Email address (optional)', 'asha@example.com');
    expect(lines()).toContain('verify panel for asha@example.com');

    await create();
    expect(mockSave).not.toHaveBeenCalled();
    expect(lines()).toContain('Verify this email below, or clear it and add it later in Profile.');

    act(() => mockVerify!('Asha@Example.com'));
    await create();
    expect(mockSave).toHaveBeenCalledWith({firstName: 'Asha', lastName: 'Rao', email: 'asha@example.com'});
  });

  it('asks again when the email is changed after it was verified', async () => {
    await type('Email address (optional)', 'asha@example.com');
    act(() => mockVerify!('asha@example.com'));
    await type('Email address (optional)', 'other@example.com');
    await create();
    expect(mockSave).not.toHaveBeenCalled();
  });
});
