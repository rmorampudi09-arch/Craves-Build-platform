import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "../../../../proxy";

beforeEach(() => { vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("CRAVES_ADMIN_PORTAL", "false"); });
afterEach(() => vi.unstubAllEnvs());

describe("Legacy administrator entry points on the customer site", () => {
  it.each(["craves.in", "www.craves.in"])("moves %s admin bookmarks to the owning portal", async host => {
    const response = await proxy(new NextRequest(`https://${host}/admin/analytics?period=30d`));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://admin.craves.in/admin/analytics?period=30d");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.has("set-cookie")).toBe(false);
  });

  it("moves the reported sign-in URL before an OTP is requested", async () => {
    const response = await proxy(new NextRequest("https://craves.in/sign-in?returnTo=%2Fadmin"));
    expect(response.headers.get("location")).toBe("https://admin.craves.in/sign-in?returnTo=%2Fadmin");
  });

  it("preserves a safe deep link and does not forward unrelated sign-in parameters", async () => {
    const request = new NextRequest("https://craves.in/sign-in?returnTo=%2Fadmin%2Forders%3Fpage%3D2&phone=discard");
    const target = new URL((await proxy(request)).headers.get("location")!);
    expect(target.origin).toBe("https://admin.craves.in");
    expect(target.searchParams.get("returnTo")).toBe("/admin/orders?page=2");
    expect(target.searchParams.has("phone")).toBe(false);
  });

  it.each(["/", "/chef", "/sign-in", "/sign-in?returnTo=%2Fchef", "/api/auth/session",
    "/administrator", "/sign-in?returnTo=https%3A%2F%2Fattacker.invalid%2Fadmin", "/sign-in?returnTo=%2F%2Fattacker.invalid%2Fadmin"])("keeps %s on its existing handler", async path => {
    expect((await proxy(new NextRequest(`https://craves.in${path}`))).headers.get("x-middleware-next")).toBe("1");
  });

  it.each(["/api/admin/me", "/api/admin/finance/a.b"])("answers %s as not available on the customer site", async path => {
    const response = await proxy(new NextRequest(`https://craves.in${path}`));
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ code: "ADMIN_PORTAL_ROUTE_NOT_AVAILABLE" });
  });

  it("does not redirect a credential-bearing POST across hosts", async () => {
    expect((await proxy(new NextRequest("https://craves.in/sign-in?returnTo=%2Fadmin", {
      method: "POST", body: "synthetic-fixture",
    }))).headers.has("location")).toBe(false);
  });

  it("does not loop the dedicated portal back to itself", async () => {
    vi.stubEnv("CRAVES_ADMIN_PORTAL", "true");
    expect((await proxy(new NextRequest("https://admin.craves.in/admin"))).headers.get("x-middleware-next")).toBe("1");
    expect((await proxy(new NextRequest("https://admin.craves.in/sign-in?returnTo=%2Fadmin"))).headers.get("x-middleware-next")).toBe("1");
  });

  it("sends signed-in visitors from the landing page to /home without touching other paths", async () => {
    const signedIn = { headers: { cookie: "craves_access_token=opaque-fixture" } };
    const response = await proxy(new NextRequest("https://craves.in/?utm_source=fixture", signedIn));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://craves.in/home?utm_source=fixture");
    expect(response.headers.get("cache-control")).toContain("no-store");
    for (const path of ["/api/auth/session", "/home", "/_next/static/chunk.js"]) {
      expect((await proxy(new NextRequest(`https://craves.in${path}`, signedIn))).headers.has("location")).toBe(false);
    }
    expect((await proxy(new NextRequest("https://craves.in/", { ...signedIn, method: "HEAD" }))).headers.has("location")).toBe(false);
    vi.stubEnv("CRAVES_ADMIN_PORTAL", "true");
    expect((await proxy(new NextRequest("https://admin.craves.in/", signedIn))).headers.get("location")).toBe("https://admin.craves.in/admin");
  });

  it("keeps local development on the local app", async () => {
    vi.stubEnv("NODE_ENV", "development");
    expect((await proxy(new NextRequest("http://localhost:3000/admin"))).headers.has("location")).toBe(false);
  });
});
