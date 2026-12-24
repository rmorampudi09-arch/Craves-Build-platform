import { httpClient } from '../../../core/http/httpClient';
import { publicApiClient } from '../../../core/http/transport';
import { refreshTokenStore } from '../../../core/security/refreshTokenStore';
import type { AuthTokenResponse, Identity } from '../domain/types';
import { z } from 'zod';
import { AppApiError } from '../../../core/http/apiError';
import { referralInviteStorage } from '../storage/referralInviteStorage';

const challengeSchema = z.object({
  challengeId: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  expiresAt: z.number().int().positive(),
  resendAvailableAt: z.number().int().positive(),
});
const msg91VerificationSchema = z.object({
  firebaseCustomToken: z.string().min(100).max(20000),
});

const emailAccountsSchema = z.object({
  accounts: z
    .array(
      z.object({
        accountId: z.uuid(),
        phone: z.string().min(1).max(40),
        roles: z.array(z.string().max(40)).max(10),
        current: z.boolean(),
      }),
    )
    .max(50),
});

/** One Craves account that holds the email: `phone` is masked to its last five digits by the server. */
export type EmailAccount = z.infer<typeof emailAccountsSchema>['accounts'][number];

const authPath = '/api/v1/auth';

export const authApi = {
  async sendPhoneOtp(
    phone: string,
    challengeId?: string,
  ): Promise<z.infer<typeof challengeSchema>> {
    const response = await publicApiClient.post<unknown>(
      `${authPath}/otp/send`,
      {
        phoneNumber: phone.slice(3),
        countryCode: '91',
        ...(challengeId ? { challengeId } : {}),
      },
      { timeout: 15000 },
    );
    const parsed = challengeSchema.safeParse(response.data);
    if (!parsed.success) {
      throw new AppApiError(
        'OTP_UNAVAILABLE',
        'Phone verification is temporarily unavailable. Please try again shortly.',
      );
    }
    return parsed.data;
  },
  async verifyPhoneOtp(challengeId: string, otp: string): Promise<string> {
    const response = await publicApiClient.post<unknown>(
      `${authPath}/otp/verify`,
      { challengeId, otp },
      { timeout: 15000 },
    );
    const parsed = msg91VerificationSchema.safeParse(response.data);
    if (!parsed.success) {
      throw new AppApiError(
        'OTP_RESTART',
        'Sign-in could not be completed. Go back and request a new code.',
      );
    }
    return parsed.data.firebaseCustomToken;
  },
  /**
   * The accounts that hold the email just signed in with. Empty when there is nothing to choose,
   * or when the server has no such step (an older server): the sign-in then goes on as before.
   */
  async listEmailAccounts(firebaseIdToken: string): Promise<EmailAccount[]> {
    try {
      const response = await publicApiClient.post<unknown>(
        `${authPath}/email-accounts`,
        { firebaseIdToken },
        { timeout: 10000 },
      );
      const parsed = emailAccountsSchema.safeParse(response.data);
      return parsed.success ? parsed.data.accounts : [];
    } catch {
      return [];
    }
  },
  /** A custom token for the chosen account, used exactly like the one after a phone OTP. */
  async chooseEmailAccount(
    firebaseIdToken: string,
    accountId: string,
  ): Promise<string> {
    const response = await publicApiClient.post<unknown>(
      `${authPath}/email-accounts/select`,
      { firebaseIdToken, accountId },
      { timeout: 10000 },
    );
    const parsed = msg91VerificationSchema.safeParse(response.data);
    if (!parsed.success) {
      throw new AppApiError(
        'EMAIL_ACCOUNT_UNAVAILABLE',
        'That account could not be opened. Log in again.',
      );
    }
    return parsed.data.firebaseCustomToken;
  },
  async exchangeFirebaseToken(
    firebaseIdToken: string,
  ): Promise<AuthTokenResponse> {
    const invite = await referralInviteStorage.read();
    const exchange = (body: object) =>
      publicApiClient.post<AuthTokenResponse>(`${authPath}/firebase/exchange`, body, { timeout: 10000 });
    let response;
    if (invite) {
      // Auth uses the invite only when this sign-in creates the account; a refused invite must never block sign-in.
      try {
        response = await exchange({ firebaseIdToken, referral: { ...invite, termsAccepted: true } });
      } catch {
        response = await exchange({ firebaseIdToken });
      }
      await referralInviteStorage.clear();
    } else {
      response = await exchange({ firebaseIdToken });
    }
    return response.data;
  },
  async me(): Promise<Identity> {
    const response = await httpClient.get<{ identity: Identity }>(
      `${authPath}/me`,
    );
    return response.identity;
  },
  async logout(): Promise<void> {
    const refreshToken = await refreshTokenStore.get();
    if (!refreshToken) {
      return;
    }
    await publicApiClient.post(
      `${authPath}/logout`,
      { refreshToken },
      { timeout: 8000 },
    );
  },
};
