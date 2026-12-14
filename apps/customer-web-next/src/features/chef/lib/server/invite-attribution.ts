import "server-only";
import { createHmac } from "node:crypto";

/** Referral codes as the referral service issues them (no 0, 1, I or O). */
export const INVITE_CODE = /^[A-HJ-NP-Z2-9]{16}$/;
/** Auth refuses any span other than exactly 30 days (ReferralAttribution.java). */
const RETENTION_SECONDS = 2_592_000;

/**
 * The signed first touch auth verifies at sign-up: base64url(JSON).base64url(HMAC-SHA256).
 * capturedAt sits a minute back so a web clock slightly ahead of auth's is never "in the future".
 */
export function signInviteAttribution(code: string, key: Buffer, nowSeconds = Math.floor(Date.now() / 1000)): string {
  const capturedAt = nowSeconds - 60;
  const payload = Buffer.from(
    JSON.stringify({ v: 1, code, capturedAt, expiresAt: capturedAt + RETENTION_SECONDS }),
  ).toString("base64url");
  return `${payload}.${createHmac("sha256", key).update(payload).digest("base64url")}`;
}

/** The same key auth holds as CRAVES_REFERRAL_ATTRIBUTION_HMAC_BASE64; null when unset or too short. */
export function inviteAttributionKey(): Buffer | null {
  const raw = process.env.CRAVES_REFERRAL_ATTRIBUTION_HMAC_BASE64;
  if (!raw) return null;
  const key = Buffer.from(raw, "base64");
  return key.length >= 32 ? key : null;
}
