import {
  EmailAuthProvider,
  getAuth,
  getIdToken,
  reauthenticateWithCredential,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithCustomToken,
  signOut,
  updatePassword,
} from '@react-native-firebase/auth';
import {authApi} from '../api/authApi';
import {sessionManager} from '../api/sessionManager';

export const firebaseAuth = {
  async signInWithBackendToken(customToken: string): Promise<string> {
    const credential = await signInWithCustomToken(getAuth(), customToken);
    return getIdToken(credential.user, true);
  },
  async signInWithEmail(email: string, password: string): Promise<string> {
    const credential = await signInWithEmailAndPassword(
      getAuth(),
      email.trim(),
      password,
    );
    return getIdToken(credential.user, true);
  },
  async sendPasswordReset(email: string): Promise<void> {
    await sendPasswordResetEmail(getAuth(), email.trim());
  },
  async changePassword(
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    const user = getAuth().currentUser;
    if (!user?.email) {
      throw new Error('PASSWORD_CHANGE_REQUIRES_EMAIL_SESSION');
    }
    const credential = EmailAuthProvider.credential(
      user.email,
      currentPassword,
    );
    await reauthenticateWithCredential(user, credential);
    await updatePassword(user, newPassword);
    // A password change ends every Craves session that began before it, on every device. This phone proved the
    // current password a moment ago, so it takes a new session and stays signed in. If that fails the password
    // is still changed: the person is asked to sign in again within a few minutes.
    try {
      const firebaseIdToken = await getIdToken(user, true);
      await sessionManager.acceptTokenPair(await authApi.exchangeFirebaseToken(firebaseIdToken));
    } catch {
      // Nothing to undo.
    }
  },
  async signOut(): Promise<void> {
    await signOut(getAuth());
  },
};
