import { NextRequest, NextResponse } from "next/server";
import { boundBffRequest } from "@/shared/lib/bff-request-limits";
import { authenticatedApiFetch, isUuid, SessionRequiredError } from "@/shared/lib/server-api";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store", Pragma: "no-cache" };
const fail = (status: number, code: string, message?: string) => NextResponse.json({ code, message }, { status, headers });
type Context = { params: Promise<{ action: string }> };

/** Admin access: the backend checks the caller is a platform administrator and that their phone OTP confirmed the change. */
async function relay(upstream: Response): Promise<NextResponse> {
  const body = await upstream.json().catch(() => null) as { code?: unknown; message?: unknown } | null;
  if (upstream.ok) return NextResponse.json(body, { headers });
  const code = typeof body?.code === "string" && body.code.length <= 80 ? body.code : "ADMIN_ACCESS_UNAVAILABLE";
  return fail(upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502, code,
    typeof body?.message === "string" && body.message.length <= 400 ? body.message : undefined);
}

const unavailable = (error: unknown) => error instanceof SessionRequiredError ? fail(401, "AUTHENTICATION_REQUIRED") : fail(503, "ADMIN_ACCESS_UNAVAILABLE");

export async function GET(request: NextRequest, context: Context) {
  if ((await context.params).action !== "people") return fail(404, "NOT_FOUND");
  try {
    return await relay(await authenticatedApiFetch(request, "/admin/access/people", {}, 20_000));
  } catch (error) {
    return unavailable(error);
  }
}

export async function POST(request: NextRequest, context: Context) {
  const { action } = await context.params;
  const bounded = await boundBffRequest(request);
  if (bounded instanceof NextResponse) return bounded;
  const input = await bounded.json().catch(() => null) as Record<string, unknown> | null;
  const text = (key: string, max: number) => typeof input?.[key] === "string" && (input[key] as string).length <= max ? input[key] as string : null;
  let body: Record<string, unknown> | null = null;
  if (action === "grant") {
    const roles = Array.isArray(input?.roles) && input.roles.length <= 12 && input.roles.every((role) => typeof role === "string" && /^[A-Z_]{3,32}$/.test(role)) ? input.roles : null;
    body = { fullName: text("fullName", 160), email: text("email", 320), phoneNumber: text("phoneNumber", 20), roles };
  } else if (action === "remove") {
    const identityId = text("identityId", 36);
    body = { identityId: identityId && isUuid(identityId) ? identityId : null };
  } else if (action === "confirm") {
    const challengeId = text("challengeId", 36), otp = text("otp", 6);
    body = { challengeId: challengeId && isUuid(challengeId) ? challengeId : null, otp: otp && /^[0-9]{6}$/.test(otp) ? otp : null };
  }
  if (!body) return fail(404, "NOT_FOUND");
  if (Object.values(body).some((value) => value === null)) return fail(400, "ACCESS_REQUEST_INVALID", "Check what you entered and try again.");
  try {
    return await relay(await authenticatedApiFetch(bounded, `/admin/access/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, 30_000));
  } catch (error) {
    return unavailable(error);
  }
}
