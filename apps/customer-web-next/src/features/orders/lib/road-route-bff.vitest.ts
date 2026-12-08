// @vitest-environment node
// Synthetic ids and coordinates; no backend or route engine is contacted.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const upstream = vi.hoisted(() => vi.fn());
vi.mock("@/shared/lib/server-api", async (original) => ({ ...await original<typeof import("@/shared/lib/server-api")>(), authenticatedApiFetch: upstream }));
import { GET } from "@/app/api/orders/[orderId]/road-route/route";
import { SessionRequiredError } from "@/shared/lib/server-api";

const ID = "11111111-2222-4333-8444-555555555555";
const AT = "2026-12-07T08:00:00Z";
const order = { id: ID, checkoutId: ID, kitchenId: ID, kitchenName: "Fixture kitchen", status: "OUT_FOR_DELIVERY", currency: "INR", foodSubtotal: 100, platformFee: 0, taxAmount: 0, deliveryFee: 0, grandTotal: 100, chefResponseNote: null, prepTimeMinutes: 20, items: [], createdAt: AT, updatedAt: AT,
  deliveryAddress: { recipientName: "Fixture", addressLine1: "1 Fixture Road", city: "Hyderabad", state: "Telangana", postalCode: "500081", latitude: 17.41, longitude: 78.44 } };
const delivery = { orderId: ID, deliveryJobId: null, providerId: "craves_fleet", status: "IN_TRANSIT", trackingUrl: null, observedAt: AT, history: [], deliveryCode: "4719",
  courierLocation: { latitude: 17.43, longitude: 78.47, observedAt: AT } };
// (17.43, 78.47) to (17.41, 78.44), encoded with six decimal places.
const SHAPE = "_~yf`@_vlttC~`f@~qy@";
const ask = () => GET(new NextRequest(`https://craves.in/api/orders/${ID}/road-route`), { params: Promise.resolve({ orderId: ID }) });
const serve = (orderBody: unknown, deliveryBody: unknown) => upstream.mockImplementation(async (_request: unknown, path: string) => Response.json(path.endsWith("/delivery-status") ? deliveryBody : orderBody));
const engine = vi.fn();

beforeEach(() => { upstream.mockReset(); engine.mockReset(); vi.stubGlobal("fetch", engine); vi.stubEnv("CRAVES_ROUTE_ENGINE_BASE_URL", "http://valhalla/"); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it("asks the route engine for a scooter route from the order's own rider position to its own door", async () => {
  serve(order, delivery);
  engine.mockResolvedValue(Response.json({ trip: { legs: [{ shape: SHAPE }], status: 0 } }));
  const response = await ask();
  expect([response.status, response.headers.get("cache-control"), await response.json()]).toEqual([200, "no-store", { routePath: SHAPE }]);
  expect(upstream.mock.calls.map((call) => call[1]).sort()).toEqual([`/orders/${ID}`, `/orders/${ID}/delivery-status`]);
  expect(engine.mock.calls[0][0]).toBe("http://valhalla/route");
  expect(JSON.parse(engine.mock.calls[0][1].body)).toEqual({
    locations: [{ lat: 17.43, lon: 78.47 }, { lat: 17.41, lon: 78.44 }],
    costing: "motor_scooter",
    directions_type: "none",
  });
});

it("gives no route, and asks the engine nothing, before pickup or without a pinned address", async () => {
  serve(order, { ...delivery, courierLocation: undefined });
  expect(await (await ask()).json()).toEqual({ routePath: null });
  serve({ ...order, deliveryAddress: null }, delivery);
  expect(await (await ask()).json()).toEqual({ routePath: null });
  expect(engine).not.toHaveBeenCalled();
});

it("gives no route when the engine is off, down, or answers with something that is not a route on the map", async () => {
  serve(order, delivery);
  for (const reply of [Response.json({ error: "no route" }, { status: 400 }), Response.json({ trip: { legs: [{ shape: "not a polyline" }] } }), Response.json({})]) {
    engine.mockResolvedValueOnce(reply);
    expect(await (await ask()).json()).toEqual({ routePath: null });
  }
  engine.mockRejectedValueOnce(new Error("connect"));
  expect([(await ask()).status]).toEqual([200]);
  vi.stubEnv("CRAVES_ROUTE_ENGINE_BASE_URL", "");
  upstream.mockClear();
  expect(await (await ask()).json()).toEqual({ routePath: null });
  expect(upstream).not.toHaveBeenCalled();
});

it("refuses a bad order id and reports a missing session", async () => {
  const bad = await GET(new NextRequest("https://craves.in/api/orders/nope/road-route"), { params: Promise.resolve({ orderId: "nope" }) });
  expect(bad.status).toBe(400);
  upstream.mockRejectedValue(new SessionRequiredError());
  expect((await ask()).status).toBe(401);
  upstream.mockReset();
  upstream.mockResolvedValue(new Response(null, { status: 401 }));
  expect((await ask()).status).toBe(401);
  expect(engine).not.toHaveBeenCalled();
});

it("takes the mobile app's bearer token as the session when there is no cookie, and never replaces a cookie", async () => {
  serve(order, delivery);
  engine.mockResolvedValue(Response.json({ trip: { legs: [{ shape: SHAPE }], status: 0 } }));
  const url = `https://craves.in/api/orders/${ID}/road-route`;
  const tokenSeen = () => (upstream.mock.calls.at(-1)![0] as NextRequest).cookies.get("craves_access_token")?.value;
  await GET(new NextRequest(url, { headers: { authorization: "Bearer aaa.bbb.ccc" } }), { params: Promise.resolve({ orderId: ID }) });
  expect(tokenSeen()).toBe("aaa.bbb.ccc");
  await GET(new NextRequest(url, { headers: { authorization: "Bearer aaa.bbb.ccc", cookie: "craves_access_token=web.session.token" } }), { params: Promise.resolve({ orderId: ID }) });
  expect(tokenSeen()).toBe("web.session.token");
  await GET(new NextRequest(url, { headers: { authorization: "Basic abc" } }), { params: Promise.resolve({ orderId: ID }) });
  expect(tokenSeen()).toBeUndefined();
});
