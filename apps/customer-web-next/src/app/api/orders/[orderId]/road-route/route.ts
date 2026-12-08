import { NextRequest, NextResponse } from "next/server";
import { decodeRoute, parseDeliveryStatusResponse } from "@/features/orders/lib/delivery-status";
import { parseCustomerOrder } from "@/features/orders/lib/order-contract";
import { homePin } from "@/features/orders/lib/order-journey";
import { authenticatedApiFetch, isUuid, SessionRequiredError } from "@/shared/lib/server-api";

export const dynamic = "force-dynamic";

const NO_ROUTE = { routePath: null };
const answer = (body: { routePath: string | null }, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * The road from the rider to the customer's door, from Craves' own route engine (Valhalla on OpenStreetMap, scooter
 * costing), as its six-decimal encoded polyline. Both ends come from the order's own records, never from the caller,
 * and the rider's position exists only after pickup. No route is not an error: the page keeps its straight line.
 */
export async function GET(request: NextRequest, context: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await context.params;
  if (!isUuid(orderId)) return NextResponse.json({ error: "INVALID_ORDER_ID" }, { status: 400 });
  const engine = process.env.CRAVES_ROUTE_ENGINE_BASE_URL?.replace(/\/+$/, "");
  if (!engine) return answer(NO_ROUTE);
  // The mobile app has no cookie: it sends its access token as a bearer header. Read-only, and the API checks the token.
  const bearer = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (bearer && !request.cookies.has("craves_access_token")) request.cookies.set("craves_access_token", bearer);
  try {
    const [order, delivery] = await Promise.all([
      authenticatedApiFetch(request, `/orders/${orderId}`),
      authenticatedApiFetch(request, `/orders/${orderId}/delivery-status`),
    ]);
    if (!order.ok || !delivery.ok) {
      return answer(NO_ROUTE, order.status === 401 || delivery.status === 401 ? 401 : 200);
    }
    const home = homePin(parseCustomerOrder(await order.json()));
    const rider = parseDeliveryStatusResponse(await delivery.json()).courierLocation;
    if (!home || !rider) return answer(NO_ROUTE);
    const reply = await fetch(`${engine}/route`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        locations: [
          { lat: rider.latitude, lon: rider.longitude },
          { lat: home.latitude, lon: home.longitude },
        ],
        costing: "motor_scooter",
        directions_type: "none",
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(4_000),
    });
    const shape: unknown = reply.ok ? (await reply.json())?.trip?.legs?.[0]?.shape : null;
    return answer({ routePath: typeof shape === "string" && decodeRoute(shape) ? shape : null });
  } catch (error) {
    return answer(NO_ROUTE, error instanceof SessionRequiredError ? 401 : 200);
  }
}
