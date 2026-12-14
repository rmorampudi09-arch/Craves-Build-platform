import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const backend = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/shared/lib/server-api", () => ({ authenticatedApiFetch: backend.fetch, SessionRequiredError: class extends Error {} }));
import { GET, POST, PUT } from "@/app/api/admin/coupons/[[...path]]/route";

const origin = "https://admin.craves.in";
const context = (path: string[] = []) => ({ params: Promise.resolve({ path }) });
const id = "6212c931-b8ac-4cc7-8cf6-3a9672046b11";
const json = { Origin: origin, "Content-Type": "application/json" };

describe("admin coupons BFF", () => {
  beforeEach(() => { backend.fetch.mockReset(); });

  it("refuses calls outside the allowlist and cross-site writes", async () => {
    expect((await GET(new NextRequest(`${origin}/api/admin/coupons/x`), context(["..", "auth"]))).status).toBe(404);
    expect((await POST(new NextRequest(`${origin}/api/admin/coupons`, { method: "POST", headers: { Origin: "https://evil.example", "Content-Type": "application/json" }, body: "{}" }), context())).status).toBe(403);
    expect((await POST(new NextRequest(`${origin}/api/admin/coupons`, { method: "POST", headers: { Origin: origin, "Content-Type": "text/plain" }, body: "{}" }), context())).status).toBe(415);
    expect(backend.fetch).not.toHaveBeenCalled();
  });

  it("forwards a new coupon and passes the server's refusal code through", async () => {
    backend.fetch.mockResolvedValueOnce(Response.json({ code: "INVALID_PROMOTION", message: "The promotion's terms do not fit together", details: ["ENDS_BEFORE_START"] }, { status: 400 }));
    const response = await POST(new NextRequest(`${origin}/api/admin/coupons`, { method: "POST", headers: json, body: JSON.stringify({ title: "x" }) }), context());
    expect(backend.fetch.mock.calls[0][1]).toBe("/advanced/promotions/admin/promotions");
    expect(backend.fetch.mock.calls[0][2]).toMatchObject({ method: "POST", body: JSON.stringify({ title: "x" }) });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "INVALID_PROMOTION", details: ["ENDS_BEFORE_START"] });
  });

  it("words session, role and outage failures itself", async () => {
    backend.fetch.mockResolvedValueOnce(new Response(null, { status: 403 })).mockResolvedValueOnce(new Response("boom", { status: 500 }));
    expect((await PUT(new NextRequest(`${origin}/api/admin/coupons/${id}`, { method: "PUT", headers: json, body: "{}" }), context([id]))).status).toBe(403);
    const down = await GET(new NextRequest(`${origin}/api/admin/coupons`), context());
    expect(down.status).toBe(503);
    expect(down.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("cuts the kitchen and dish lists to id and name", async () => {
    backend.fetch
      .mockResolvedValueOnce(Response.json({ radius: {}, kitchens: [{ id, kitchenName: "Relangi kitchen", ownerPhone: "secret" }] }))
      .mockResolvedValueOnce(Response.json([{ id, itemName: "Biryani", price: 249.5, kitchenId: id }]));
    expect(await (await GET(new NextRequest(`${origin}/api/admin/coupons/kitchens`), context(["kitchens"]))).json()).toEqual([{ id, name: "Relangi kitchen" }]);
    expect(await (await GET(new NextRequest(`${origin}/api/admin/coupons/kitchens/${id}/dishes`), context(["kitchens", id, "dishes"]))).json())
      .toEqual([{ id, name: "Biryani", pricePaise: 24950 }]);
  });
});
