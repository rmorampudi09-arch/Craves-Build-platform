import { describe, expect, it } from "vitest";
import { launchExemptPath } from "./web-launch-security";

describe("launchExemptPath", () => {
  it("keeps the public account deletion page open while the site is locked", () => {
    expect(launchExemptPath("/account-deletion")).toBe(true);
  });

  it("keeps the rider recruitment page and the delivery-partner privacy notice open, and nothing else under them", () => {
    for (const path of ["/delivery-partners", "/delivery-partners/privacy", "/delivery-partners/privacy/en", "/delivery-partners/privacy/te", "/delivery-partners/privacy/hi"])
      expect(launchExemptPath(path), path).toBe(true);
    for (const path of ["/delivery-partners/x", "/delivery-partners/privacy/en/x", "/delivery-partners/privacy/fr", "/api/delivery-partners/privacy/en"])
      expect(launchExemptPath(path), path).toBe(false);
  });

  it("does not open anything under it, or the signed-in delete page", () => {
    for (const path of ["/account-deletion/x", "/account/delete", "/account"]) expect(launchExemptPath(path), path).toBe(false);
  });
});
