import {
  EmailAuthProvider,
  getAuth,
  getIdToken,
  reauthenticateWithCredential,
  sendPasswordResetEmail,
  signInWithCustomToken,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  signOut,
  updatePassword,
} from '@react-native-firebase/auth';
import {authApi} from '../api/authApi';
import {sessionManager} from '../api/sessionManager';

let phoneConfirmation: Awaited<ReturnType<typeof signInWithPhoneNumber>> | null = null;

export const firebaseAuth = {
  async beginPhoneSignIn(e164PhoneNumber: string): Promise<void> {
    phoneConfirmation = await signInWithPhoneNumber(getAuth(), e164PhoneNumber);
  },
  async confirmOtp(code: string): Promise<string> {
    if (!phoneConfirmation) {
      throw new Error('OTP_CHALLENGE_MISSING');
    }
    const credential = await phoneConfirmation.confirm(code);
    if (!credential?.user) {
      throw new Error('OTP_CONFIRMATION_FAILED');
    }
    phoneConfirmation = null;
    return getIdToken(credential.user, true);
  },
  /** Signs in with the custom token auth-service issues after an MSG91 OTP check; answers the ID token. */
  async signInWithCustomToken(customToken: string): Promise<string> {
    const credential = await signInWithCustomToken(getAuth(), customToken);
    return getIdToken(credential.user, true);
  },
  async signInWithEmail(email: string, password: string): Promise<string> {
    const credential = await signInWithEmailAndPassword(getAuth(), email.trim(), password);
    return getIdToken(credential.user, true);
  },
  async sendPasswordReset(email: string): Promise<void> {
    await sendPasswordResetEmail(getAuth(), email.trim());
  },
  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    const user = getAuth().currentUser;
    if (!user?.email) {
      throw new Error('PASSWORD_CHANGE_REQUIRES_EMAIL_SESSION');
    }
    const credential = EmailAuthProvider.credential(user.email, currentPassword);
    await reauthenticateWithCredential(user, credential);
    await updatePassword(user, newPassword);
    const firebaseIdToken = await getIdToken(user, true);
    // A new Craves session, as at sign-in, so this device stays signed in when sessions older than the change are refused.
    try {
      await sessionManager.acceptTokenPair(await authApi.exchangeFirebaseToken(firebaseIdToken));
    } catch {
      // The password is already saved, so this is not reported as a failed change. A failed exchange keeps the current
      // session; a failed save of the new tokens clears them (sessionManager), and the next request asks to sign in again.
    }
  },
  async signOut(): Promise<void> {
    phoneConfirmation = null;
    await signOut(getAuth());
  },
  hasPendingOtp(): boolean {
    return phoneConfirmation !== null;
  },
};
