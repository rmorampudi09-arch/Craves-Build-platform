import React from 'react';
import {Alert, Text, TextInput} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {AppApiError} from '../../../core/http/apiError';
import {httpClient} from '../../../core/http/httpClient';
import {parseLoginPasswordState, validateNewPassword} from '../../loginPassword/loginPassword';
import {CustomerSettingsChangePasswordScreen, CustomerSettingsPrivacySecurityScreen} from './CustomerSettingsLegacyScreens';

const mockGoBack = jest.fn();
let mockVerified: (() => void) | undefined;

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: jest.fn(), goBack: mockGoBack}),
  useFocusEffect: (effect: () => void) => require('react').useEffect(effect, [effect]),
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
  useSafeAreaInsets: () => ({top: 0, right: 0, bottom: 0, left: 0}),
}));
jest.mock('../../../app/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (select: (state: unknown) => unknown) => select({auth: {identity: {id: 'identity-1'}}}),
}));
jest.mock('../../accountDeletion/api/accountDeletionApi', () => ({accountDeletionApi: {getLatest: jest.fn().mockResolvedValue(null)}}));
jest.mock('../../../core/http/httpClient', () => ({httpClient: {get: jest.fn(), post: jest.fn()}}));
jest.mock('../../tasteData/tasteData', () => ({YourDataCard: () => null}));
// The real panel talks to the server; here it only reports "verified".
jest.mock('../../customerProfile/components/EmailVerificationPanel', () => ({
  EmailVerificationPanel: ({email, onVerified}: {email: string; onVerified: () => void}) => {
    mockVerified = onVerified;
    const {Text: Label} = require('react-native');
    return <Label>{`verify panel for ${email}`}</Label>;
  },
}));

const get = httpClient.get as jest.Mock;
const post = httpClient.post as jest.Mock;
const NO_PASSWORD = {passwordSet: false, email: 'asha@example.com', emailVerified: true};
let tree: renderer.ReactTestRenderer;
const lines = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));
const labelled = (label: string) =>
  tree.root.findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0];
const type = (label: string, value: string) =>
  act(() => tree.root.findAllByType(TextInput).find(input => input.props.accessibilityLabel === label)!.props.onChangeText(value));
const mount = async (screen: React.ReactElement) => {
  await act(async () => {
    tree = renderer.create(<QueryClientProvider client={new QueryClient()}>{screen}</QueryClientProvider>);
  });
  await act(async () => {
    await new Promise<void>(resolve => setTimeout(resolve, 0));
  });
};

describe('set a password', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockVerified = undefined;
    jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  });
  afterEach(() => act(() => tree.unmount()));

  it('offers "Set a password" on Privacy & security while the login has none', async () => {
    get.mockResolvedValue(NO_PASSWORD);
    await mount(<CustomerSettingsPrivacySecurityScreen />);
    expect(lines()).toEqual(expect.arrayContaining(['Set a password', 'Log in with your email and a password too']));
  });

  it('says "Change password" with the email once a password is set, and as before when the server has no such step', async () => {
    get.mockResolvedValue({...NO_PASSWORD, passwordSet: true});
    await mount(<CustomerSettingsPrivacySecurityScreen />);
    expect(lines()).toEqual(expect.arrayContaining(['Change password', 'For logging in with asha@example.com']));
    act(() => tree.unmount());

    get.mockRejectedValue(new AppApiError('NOT_FOUND', 'Request failed', 404));
    await mount(<CustomerSettingsPrivacySecurityScreen />);
    expect(lines()).toContain('Only for accounts that sign in with email and password');
  });

  it('saves a first password only when both entries match and are long enough', async () => {
    get.mockResolvedValue(NO_PASSWORD);
    post.mockResolvedValue({...NO_PASSWORD, passwordSet: true});
    await mount(<CustomerSettingsChangePasswordScreen />);
    expect(lines()).toEqual(expect.arrayContaining(['Set a password', 'asha@example.com', 'Verified']));

    type('New password', 'homefood24');
    type('Type it again', 'homefood25');
    await act(async () => labelled('Save password')!.props.onPress());
    expect(lines()).toContain('Passwords do not match.');
    expect(post).not.toHaveBeenCalled();

    type('Type it again', 'homefood24');
    await act(async () => labelled('Save password')!.props.onPress());
    expect(post).toHaveBeenCalledWith('/api/v1/auth/password', {password: 'homefood24'});
    expect(Alert.alert).toHaveBeenCalledWith('Password saved', 'You can now log in with your email.', expect.any(Array));
  });

  it("shows the server's words when the email belongs to another login", async () => {
    get.mockResolvedValue(NO_PASSWORD);
    post.mockRejectedValue(
      new AppApiError('EMAIL_IN_USE', 'Request failed', 409, undefined, false, false, [], undefined, 'This email is already used by another Craves login'),
    );
    await mount(<CustomerSettingsChangePasswordScreen />);
    type('New password', 'homefood24');
    type('Type it again', 'homefood24');
    await act(async () => labelled('Save password')!.props.onPress());
    expect(lines()).toContain('This email is already used by another Craves login');
  });

  it('asks to verify the email first and keeps the password part locked', async () => {
    get.mockResolvedValue({passwordSet: false, email: null, emailVerified: false});
    await mount(<CustomerSettingsChangePasswordScreen />);
    expect(lines()).toContain('Add and verify your email first');
    expect(tree.root.findAllByType(TextInput).find(input => input.props.accessibilityLabel === 'New password')!.props.editable).toBe(false);
    expect(labelled('Save password')!.props.disabled).toBe(true);

    type('Email address', 'asha@example.com');
    expect(lines()).toContain('verify panel for asha@example.com');
    get.mockResolvedValue(NO_PASSWORD);
    await act(async () => mockVerified!());
    expect(lines()).toContain('Verified');
  });

  it('keeps the old "Change password" form when a password exists or the server has no such step', async () => {
    get.mockRejectedValue(new AppApiError('NOT_FOUND', 'Request failed', 404));
    await mount(<CustomerSettingsChangePasswordScreen />);
    expect(lines()).toEqual(expect.arrayContaining(['Change password', 'Current password']));
  });

  it('says the password is shared when the other account on the email has it', async () => {
    get.mockResolvedValue({...NO_PASSWORD, sharedPassword: true});
    await mount(<CustomerSettingsPrivacySecurityScreen />);
    expect(lines()).toEqual(expect.arrayContaining(['Password', 'Shared with your other account on asha@example.com']));
    act(() => tree.unmount());

    await mount(<CustomerSettingsChangePasswordScreen />);
    expect(lines()).toEqual(
      expect.arrayContaining(['One password for every account on this email.', 'This email already has a password', '2. Craves asks which account to open. Choose this one.']),
    );
    expect(labelled('Save password')).toBeUndefined();
  });

  it('reads the server state strictly and checks the two entries', () => {
    expect(parseLoginPasswordState({passwordSet: true, email: ' a@b.c ', emailVerified: true})).toEqual({passwordSet: true, email: 'a@b.c', emailVerified: true, sharedPassword: false});
    expect(() => parseLoginPasswordState({email: 'a@b.c'})).toThrow();
    expect(validateNewPassword('1234567', '1234567')).toEqual({password: 'Use at least 8 characters.'});
    expect(validateNewPassword('12345678', '1234567x')).toEqual({again: 'Passwords do not match.'});
    expect(validateNewPassword('12345678', '12345678')).toEqual({});
  });
});
