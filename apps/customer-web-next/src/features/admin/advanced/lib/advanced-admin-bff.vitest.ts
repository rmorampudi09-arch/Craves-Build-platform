import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const backend = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/shared/lib/server-api", () => ({ authenticatedApiFetch: backend.fetch, SessionRequiredError: class extends Error {} }));
import { GET, POST } from "@/app/api/admin/advanced/[...path]/route";
import { GET as RIGHTS } from "@/app/api/admin/advanced/rights/route";
import { POST as CUSTOMER_POST } from "@/app/api/advanced/[...path]/route";

const origin = "https://admin.craves.in";
const id = "6212c931-b8ac-4cc7-8cf6-3a9672046b11";
const at = (path: string) => ({ params: Promise.resolve({ path: path.split("/") }) });
const get = (path: string, query = "") => GET(new NextRequest(`${origin}/api/admin/advanced/${path}${query}`), at(path));
const post = (path: string, body: string, from = origin) =>
  new NextRequest(`${origin}/api/admin/advanced/${path}`, { method: "POST", headers: { Origin: from, "Content-Type": "application/json" }, body });

describe("admin advanced BFF", () => {
  beforeEach(() => { backend.fetch.mockReset(); });

  it("refuses unlisted calls, cross-site writes, odd query values and staff calls on the customer route", async () => {
    const decide = `trust/admin/disputes/${id}/decide`;
    expect((await get("trust/admin/reports")).status).toBe(404);
    expect((await get("food-lists")).status).toBe(404);
    expect((await POST(post(decide, "{}", "https://evil.example"), at(decide))).status).toBe(403);
    expect((await get("trust/admin/disputes", "?status=OPEN%26x")).status).toBe(400);
    expect((await get(`corporate-meals/admin/companies/${id}/statement`, "?month=2026-13")).status).toBe(400);
    expect((await CUSTOMER_POST(post(decide, "{}"), at(decide))).status).toBe(404);
    expect(backend.fetch).not.toHaveBeenCalled();
  });

  it("forwards the status and month only", async () => {
    backend.fetch.mockImplementation(async () => Response.json([]));
    await get("trust/admin/disputes", "?status=RESOLVED&limit=9");
    await get(`corporate-meals/admin/companies/${id}/statement`, "?month=2026-11");
    expect(backend.fetch.mock.calls.map(call => call[1])).toEqual(["/advanced/trust/admin/disputes?status=RESOLVED", `/advanced/corporate-meals/admin/companies/${id}/statement?month=2026-11`]);
  });

  it("keeps the service's refusal codes", async () => {
    const path = `trust/admin/disputes/${id}/decide`;
    for (const [status, code] of [[403, "OWN_CASE"], [412, "VERSION_MISMATCH"], [422, "REFUND_ABOVE_REFUNDABLE"], [404, "DISPUTE_NOT_FOUND"]] as const) {
      backend.fetch.mockResolvedValueOnce(Response.json({ code, message: "x" }, { status }));
      const response = await POST(post(path, "{}"), at(path));
      expect(response.ok).toBe(false);
      expect(await response.json()).toEqual({ code });
    }
  });

  it("takes a partner offer with the longest texts in an Indian script", async () => {
    backend.fetch.mockResolvedValueOnce(Response.json({ id }, { status: 201 }));
    const body = JSON.stringify({ partnerName: "క".repeat(80), title: "క".repeat(120), description: "క".repeat(1000), terms: "క".repeat(2000), linkUrl: `https://example.com/${"a".repeat(480)}` });
    expect((await POST(post("partner-offers/admin/offers", body), at("partner-offers/admin/offers"))).status).toBe(201);
  });

  it("tells each screen whether this person may change it, without sending the roles", async () => {
    const rights = async (...roles: string[]) => {
      backend.fetch.mockResolvedValueOnce(Response.json({ identity: { status: "ACTIVE", roles } }));
      return (await RIGHTS(new NextRequest(`${origin}/api/admin/advanced/rights`))).json();
    };
    expect(await rights("CUSTOMER", "platform_admin")).toEqual({ orderProblems: true, partnerOffers: true, officeMeals: true });
    expect(await rights("PAYMENTS_ADMIN")).toEqual({ orderProblems: true, partnerOffers: false, officeMeals: true });
    expect(await rights("OPERATIONS_ADMIN")).toEqual({ orderProblems: false, partnerOffers: true, officeMeals: false });
    expect(await rights("SUPPORT_ADMIN", "AUDIT_ADMIN")).toEqual({ orderProblems: false, partnerOffers: false, officeMeals: false });
    backend.fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
    expect((await RIGHTS(new NextRequest(`${origin}/api/admin/advanced/rights`))).status).toBe(503);
  });
});
