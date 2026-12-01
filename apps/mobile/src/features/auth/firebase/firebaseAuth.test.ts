import {authApi} from '../api/authApi';
import {sessionManager} from '../api/sessionManager';
import {firebaseAuth} from './firebaseAuth';

const user = {email: 'asha@example.com'};
const mockUpdatePassword = jest.fn();

jest.mock('@react-native-firebase/auth', () => ({
  EmailAuthProvider: {credential: (email: string, password: string) => ({email, password})},
  getAuth: () => ({currentUser: user}),
  getIdToken: jest.fn(async () => 'fresh-id-token'),
  reauthenticateWithCredential: jest.fn(async () => undefined),
  updatePassword: (...args: unknown[]) => mockUpdatePassword(...args),
}));
jest.mock('../api/authApi', () => ({authApi: {exchangeFirebaseToken: jest.fn()}}));
jest.mock('../api/sessionManager', () => ({sessionManager: {acceptTokenPair: jest.fn()}}));

describe('firebaseAuth.changePassword', () => {
  beforeEach(() => jest.clearAllMocks());

  it('exchanges the fresh ID token for a new Craves session', async () => {
    const tokens = {accessToken: 'a', refreshToken: 'r'};
    (authApi.exchangeFirebaseToken as jest.Mock).mockResolvedValue(tokens);
    await firebaseAuth.changePassword('old-password', 'new-password');
    expect(mockUpdatePassword).toHaveBeenCalledWith(user, 'new-password');
    expect(authApi.exchangeFirebaseToken).toHaveBeenCalledWith('fresh-id-token');
    expect(sessionManager.acceptTokenPair).toHaveBeenCalledWith(tokens);
  });

  it('still succeeds when the exchange fails, keeping the current session', async () => {
    (authApi.exchangeFirebaseToken as jest.Mock).mockRejectedValue(new Error('offline'));
    await expect(firebaseAuth.changePassword('old-password', 'new-password')).resolves.toBeUndefined();
    expect(sessionManager.acceptTokenPair).not.toHaveBeenCalled();
  });
});
