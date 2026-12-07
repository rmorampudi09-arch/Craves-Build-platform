import {getAuth, getIdToken, reauthenticateWithCredential, updatePassword} from '@react-native-firebase/auth';
import {authApi} from '../api/authApi';
import {sessionManager} from '../api/sessionManager';
import {firebaseAuth} from './firebaseAuth';

jest.mock('@react-native-firebase/auth', () => ({
  EmailAuthProvider: {credential: jest.fn((email: string, password: string) => ({email, password}))},
  getAuth: jest.fn(),
  getIdToken: jest.fn(),
  reauthenticateWithCredential: jest.fn(),
  updatePassword: jest.fn(),
}));
jest.mock('../api/authApi', () => ({authApi: {exchangeFirebaseToken: jest.fn()}}));
jest.mock('../api/sessionManager', () => ({sessionManager: {acceptTokenPair: jest.fn()}}));

const user = {email: 'asha@example.com'};
const exchange = authApi.exchangeFirebaseToken as jest.Mock;
const accept = sessionManager.acceptTokenPair as jest.Mock;

describe('changing a password', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (getAuth as jest.Mock).mockReturnValue({currentUser: user});
    (reauthenticateWithCredential as jest.Mock).mockResolvedValue(undefined);
    (updatePassword as jest.Mock).mockResolvedValue(undefined);
    (getIdToken as jest.Mock).mockResolvedValue('fresh-id-token');
  });

  it('takes a new Craves session, because the change ends the ones from before it', async () => {
    const tokens = {accessToken: 'a', refreshToken: 'r'};
    exchange.mockResolvedValue(tokens);
    await firebaseAuth.changePassword('old-password', 'new-password');
    expect(updatePassword).toHaveBeenCalledWith(user, 'new-password');
    expect(exchange).toHaveBeenCalledWith('fresh-id-token');
    expect(accept).toHaveBeenCalledWith(tokens);
  });

  it('still succeeds when the new session cannot be taken', async () => {
    exchange.mockRejectedValue(new Error('offline'));
    await expect(firebaseAuth.changePassword('old-password', 'new-password')).resolves.toBeUndefined();
    expect(accept).not.toHaveBeenCalled();
  });

  it('fails, and takes no session, when the current password is wrong', async () => {
    (reauthenticateWithCredential as jest.Mock).mockRejectedValue(new Error('auth/wrong-password'));
    await expect(firebaseAuth.changePassword('wrong', 'new-password')).rejects.toThrow();
    expect(updatePassword).not.toHaveBeenCalled();
    expect(exchange).not.toHaveBeenCalled();
  });
});
