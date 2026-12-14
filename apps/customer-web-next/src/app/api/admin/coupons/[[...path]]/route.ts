import { NextRequest, NextResponse } from "next/server";
import { isSameOrigin } from "@/shared/lib/request-security";
import { authenticatedApiFetch, SessionRequiredError } from "@/shared/lib/server-api";
import { couponTarget, kitchenOptionsSchema } from "@/features/admin/coupons/lib/coupon-contract";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store", "Vary": "Cookie", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow" };
const failure = (status: number, message: string, extra: Record<string, unknown> = {}) => NextResponse.json({ ...extra, message }, { status, headers });
class LimitError extends Error {}

async function boundedText(stream: ReadableStream<Uint8Array> | null, max: number): Promise<string> {
  if (!stream) return "";
  const reader = stream.getReader(); const chunks: Uint8Array[] = []; let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      length += value.byteLength;
      if (length > max) { await reader.cancel(); throw new LimitError(); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
}

/** Upstream refusals keep their code and details (the page words them); session and outage failures get our own text. */
async function upstreamFailure(response: Response) {
  if (response.status === 401) { await response.body?.cancel(); return failure(401, "Administrator session expired. Sign in again."); }
  if (response.status === 403) { await response.body?.cancel(); return failure(403, "Your admin role can't do this. Coupons need Platform or Payments admin to change, and Support or Audit admin to view."); }
  if (response.status >= 500) { await response.body?.cancel(); return failure(503, "Coupon service is unavailable or switched off. Nothing was changed."); }
  const body = await response.json().catch(() => null) as { code?: unknown; message?: unknown; details?: unknown } | null;
  const code = typeof body?.code === "string" ? body.code.slice(0, 80) : undefined;
  const details = Array.isArray(body?.details) ? body.details.slice(0, 20).map(detail => String(detail).slice(0, 200)) : undefined;
  const message = typeof body?.message === "string" ? body.message.slice(0, 300) : "The coupon service refused this. Nothing was changed.";
  return failure(response.status === 404 && !code ? 404 : response.status, message, { code, details });
}

/** Catalog lists, cut to what the form needs: id and name. */
function lookup(path: string[], body: unknown) {
  if (path.length === 1) {
    const parsed = kitchenOptionsSchema.safeParse(
      (Array.isArray((body as { kitchens?: unknown })?.kitchens) ? (body as { kitchens: { id?: unknown; kitchenName?: unknown; displayName?: unknown }[] }).kitchens : [])
        .map(kitchen => ({ id: kitchen.id, name: String(kitchen.kitchenName || kitchen.displayName || "Kitchen").trim().slice(0, 120) })));
    return parsed.success ? parsed.data : null;
  }
  if (!Array.isArray(body)) return null;
  return body.slice(0, 500).flatMap((item: { id?: unknown; itemName?: unknown; price?: unknown }) =>
    typeof item?.id === "string" && typeof item.itemName === "string"
      ? [{ id: item.id, name: item.itemName.slice(0, 180), pricePaise: typeof item.price === "number" ? Math.round(item.price * 100) : null }] : []);
}

async function handle(request: NextRequest, context: { params: Promise<{ path?: string[] }> }) {
  const { path = [] } = await context.params;
  const target = couponTarget(request.method, path, request.nextUrl.searchParams);
  if (!target) return failure(404, "Unknown coupon operation.");
  if (request.method !== "GET" && !isSameOrigin(request)) return failure(403, "Invalid request origin.");
  try {
    let init: RequestInit = {};
    if (request.method !== "GET") {
      if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return failure(415, "JSON is required.");
      let input: unknown;
      try { input = JSON.parse(await boundedText(request.body, 64 * 1024)); } catch (error) {
        return error instanceof LimitError ? failure(413, "Coupon request is too large.") : failure(400, "Invalid coupon request.");
      }
      if (!input || typeof input !== "object" || Array.isArray(input)) return failure(400, "Invalid coupon request.");
      init = { method: request.method, body: JSON.stringify(input), headers: { "Content-Type": "application/json" } };
    }
    const upstream = await authenticatedApiFetch(request, target, init, 15_000, 4 * 1024 * 1024);
    if (!upstream.ok) return upstreamFailure(upstream);
    const body: unknown = await upstream.json().catch(() => undefined);
    if (body === undefined) return failure(502, "Invalid coupon service response. Refresh the page.");
    if (path[0] === "kitchens") {
      const options = lookup(path, body);
      return options ? NextResponse.json(options, { headers }) : failure(502, "Catalog returned an invalid list.");
    }
    return NextResponse.json(body, { status: upstream.status, headers });
  } catch (error) {
    return error instanceof SessionRequiredError ? failure(401, "Sign in with your administrator account.")
      : failure(503, "Coupon connection unavailable. Nothing was changed.");
  }
}
export { handle as GET, handle as POST, handle as PUT };
