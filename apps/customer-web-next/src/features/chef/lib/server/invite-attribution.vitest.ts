import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { INVITE_CODE, signInviteAttribution } = await import("./invite-attribution");

const key = Buffer.alloc(32, 7);

describe("signInviteAttribution", () => {
  it("writes the exact wire format auth verifies", () => {
    const token = signInviteAttribution("FUMGPBK9GA68ZJMV", key, 1_800_000_000);
    const [payload, signature] = token.split(".");
    expect(payload).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(signature).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(createHmac("sha256", key).update(payload).digest("base64url")).toBe(signature);
    const body = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    expect(Object.keys(body).sort()).toEqual(["capturedAt", "code", "expiresAt", "v"]);
    expect(body).toEqual({ v: 1, code: "FUMGPBK9GA68ZJMV", capturedAt: 1_799_999_940, expiresAt: 1_799_999_940 + 2_592_000 });
    expect(token.length).toBeLessThanOrEqual(1024);
  });

  it("accepts only referral-service codes", () => {
    expect(INVITE_CODE.test("FUMGPBK9GA68ZJMV")).toBe(true);
    expect(INVITE_CODE.test("FUMGPBK9GA68ZJMO")).toBe(false);
    expect(INVITE_CODE.test("fumgpbk9ga68zjmv")).toBe(false);
    expect(INVITE_CODE.test("FUMGPBK9GA68ZJM")).toBe(false);
  });
});
