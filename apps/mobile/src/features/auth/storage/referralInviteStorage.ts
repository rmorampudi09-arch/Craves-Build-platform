import AsyncStorage from '@react-native-async-storage/async-storage';

/** A chef invite opened from craves.in/r/CODE: the signed first touch and the terms version the person accepted there. */
export type ReferralInvite = {attributionToken: string; termsVersion: string};

const KEY = 'craves:referral-invite:v1';
const INVITE_URL = /^craves:\/\/r\/[A-HJ-NP-Z2-9]{16}\?(.+)$/;

/** Reads craves://r/CODE?t=TOKEN&terms=VERSION; anything else is not an invite. */
export function parseReferralInviteUrl(url: string): ReferralInvite | null {
  const query = INVITE_URL.exec(url)?.[1];
  if (!query) return null;
  const params = new Map(
    query.split('&').map(part => {
      const [name, value = ''] = part.split('=');
      return [name, decodeURIComponent(value)] as const;
    }),
  );
  const attributionToken = params.get('t') ?? '';
  const termsVersion = params.get('terms') ?? '';
  if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(attributionToken) || attributionToken.length > 1024) return null;
  if (!termsVersion || termsVersion.length > 100) return null;
  return {attributionToken, termsVersion};
}

export const referralInviteStorage = {
  async read(): Promise<ReferralInvite | null> {
    try {
      const raw = await AsyncStorage.getItem(KEY);
      return raw ? (JSON.parse(raw) as ReferralInvite) : null;
    } catch {
      return null;
    }
  },
  save(invite: ReferralInvite): Promise<void> {
    return AsyncStorage.setItem(KEY, JSON.stringify(invite)).catch(() => undefined);
  },
  clear(): Promise<void> {
    return AsyncStorage.removeItem(KEY).catch(() => undefined);
  },
};
