// @vitest-environment node
// Synthetic ids and amounts; no backend is contacted.
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const upstream = vi.hoisted(() => vi.fn());
vi.mock("@/shared/lib/server-api", async (original) => ({ ...await original<typeof import("@/shared/lib/server-api")>(), authenticatedApiFetch: upstream }));
import { GET } from "@/app/api/admin/finance/refund-responsibility/route";
import { POST } from "@/app/api/admin/finance/refund-responsibility/[refund]/route";
import { refundDecisionSchema } from "@/features/admin/finance/lib/refund-responsibility-contract";

const ID = "11111111-2222-4333-8444-555555555555";
const KEY = "22222222-2222-4222-8222-222222222222";
const row = { refundId: ID, refundReference: "RF-1", chefIdentityId: ID, chefOrderId: ID, refundAmount: "120.00", refundedAt: "2026-12-07T08:00:00Z",
  chefEarning: "338.52", maximumDeduction: "338.52", responsibility: null, deducted: null, reason: null, decidedAt: null, recovered: false };
const url = `https://craves.in/api/admin/finance/refund-responsibility`;
const decide = (body: unknown, headers: Record<string, string> = { "content-type": "application/json", origin: "https://craves.in" }) =>
  POST(new NextRequest(`${url}/${ID}`, { method: "POST", headers, body: JSON.stringify(body) }), { params: Promise.resolve({ refund: ID }) });

beforeEach(() => upstream.mockReset());

it("accepts only a chef's-fault decision with an amount, or a Craves'-fault decision without one", () => {
  const base = { requestKey: KEY, reason: "Wrong dish packed" };
  expect(refundDecisionSchema.safeParse({ ...base, responsibility: "CHEF", amount: "100.00" }).success).toBe(true);
  expect(refundDecisionSchema.safeParse({ ...base, responsibility: "CRAVES", amount: null }).success).toBe(true);
  for (const bad of [{ responsibility: "CHEF", amount: null }, { responsibility: "CHEF", amount: "0.00" }, { responsibility: "CRAVES", amount: "1.00" },
    { responsibility: "CHEF", amount: "100" }, { responsibility: "RIDER", amount: null }])
    expect(refundDecisionSchema.safeParse({ ...base, ...bad }).success).toBe(false);
  expect(refundDecisionSchema.safeParse({ ...base, responsibility: "CRAVES", amount: null, reason: " " }).success).toBe(false);
});

it("lists the refunds through the admin API and refuses an answer that is not the contract", async () => {
  upstream.mockResolvedValueOnce(Response.json([row]));
  const listed = await GET(new NextRequest(url));
  expect([listed.status, listed.headers.get("cache-control"), await listed.json()]).toEqual([200, "no-store", [row]]);
  expect(upstream.mock.calls[0][1]).toBe("/admin/finance/refund-responsibility");
  upstream.mockResolvedValueOnce(Response.json([{ ...row, refundAmount: "abc" }]));
  expect((await GET(new NextRequest(url))).status).toBe(502);
});

it("sends one checked decision for one refund, from this site only", async () => {
  const decision = { requestKey: KEY, responsibility: "CHEF", amount: "100.00", reason: "Wrong dish packed" };
  upstream.mockResolvedValueOnce(Response.json({ ...row, responsibility: "CHEF", deducted: "100.00", reason: decision.reason, decidedAt: "2026-12-08T08:00:00Z" }));
  expect((await decide(decision)).status).toBe(200);
  expect(upstream.mock.calls[0][1]).toBe(`/admin/finance/refund-responsibility/${ID}`);
  expect(JSON.parse(upstream.mock.calls[0][2].body)).toEqual(decision);
  upstream.mockClear();
  expect((await decide({ ...decision, amount: null })).status).toBe(400);
  expect((await decide(decision, { "content-type": "application/json", origin: "https://evil.example" })).status).toBe(403);
  expect((await POST(new NextRequest(`${url}/x`, { method: "POST" }), { params: Promise.resolve({ refund: "not-an-id" }) })).status).toBe(404);
  expect(upstream).not.toHaveBeenCalled();
  upstream.mockResolvedValueOnce(Response.json({ code: "x" }, { status: 409 }));
  expect([(await decide(decision)).status]).toEqual([409]);
  upstream.mockResolvedValueOnce(Response.json({ ...row, refundId: KEY }));
  expect((await decide(decision)).status).toBe(502);
});
