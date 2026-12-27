import { NextRequest, NextResponse } from "next/server";
import { boundBffRequest } from "@/shared/lib/bff-request-limits";
import { boundedFetch } from "@/shared/lib/bounded-fetch";
import { apiBaseUrl, authenticatedApiFetch, isUuid, SessionRequiredError } from "@/shared/lib/server-api";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store", Pragma: "no-cache" };
const fail = (status: number, code: string, message?: string) => NextResponse.json({ code, message }, { status, headers });
type Context = { params: Promise<{ path: string[] }> };

/** The FSSAI desk's server routes: each one maps to exactly one backend route, and nothing else is forwarded. */
function chefPath(path: string[]): { upstream: string; kind: "list" | "chef" | "document" | "folder" | "certificate" | "complete" | "ready" } | null {
  if (path[0] !== "chefs") return null;
  if (path.length === 1) return { upstream: "/fssai-desk/chefs", kind: "list" };
  if (!isUuid(path[1])) return null;
  const base = `/fssai-desk/chefs/${path[1]}`;
  if (path.length === 2) return { upstream: base, kind: "chef" };
  if (path.length === 3 && (path[2] === "folder" || path[2] === "certificate" || path[2] === "complete" || path[2] === "ready")) return { upstream: `${base}/${path[2]}`, kind: path[2] };
  if (path.length === 4 && path[2] === "documents" && isUuid(path[3])) return { upstream: `${base}/documents/${path[3]}`, kind: "document" };
  return null;
}

/** The backend's own code and sentence (written for the agent), or a plain fallback. */
async function relay(upstream: Response): Promise<NextResponse> {
  const body = await upstream.json().catch(() => null) as { code?: unknown; message?: unknown } | null;
  if (upstream.ok) return NextResponse.json(body, { headers });
  const code = typeof body?.code === "string" && body.code.length <= 80 ? body.code : upstream.status === 401 ? "SESSION_EXPIRED" : "FSSAI_DESK_UNAVAILABLE";
  const message = typeof body?.message === "string" && body.message.length <= 400 ? body.message : undefined;
  return fail(upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502, code, message);
}

function unavailable(error: unknown): NextResponse {
  return error instanceof SessionRequiredError ? fail(401, "AUTHENTICATION_REQUIRED") : fail(503, "FSSAI_DESK_UNAVAILABLE");
}

export async function GET(request: NextRequest, context: Context) {
  const target = chefPath((await context.params).path);
  if (!target || target.kind === "certificate" || target.kind === "complete" || target.kind === "ready") return fail(404, "NOT_FOUND");
  try {
    if (target.kind === "list" || target.kind === "chef") return await relay(await authenticatedApiFetch(request, target.upstream, {}, 30_000));
    // A chef's files: one upload is at most 10 MB; the folder holds all of them.
    const limit = target.kind === "folder" ? 64 * 1024 * 1024 : 12 * 1024 * 1024;
    const upstream = await authenticatedApiFetch(request, target.upstream, { headers: { Accept: "*/*" } }, 60_000, limit);
    if (!upstream.ok) return await relay(upstream);
    const bytes = await upstream.arrayBuffer();
    const response = new NextResponse(bytes, { status: 200, headers: { ...headers, "Content-Type": upstream.headers.get("content-type") ?? "application/octet-stream",
      "Content-Length": String(bytes.byteLength), "Content-Security-Policy": "sandbox", "X-Content-Type-Options": "nosniff" } });
    const disposition = upstream.headers.get("content-disposition");
    // The file name carries the chef's name: this is what the agent's computer saves it as.
    if (disposition && disposition.length <= 600 && !/[\r\n]/.test(disposition)) response.headers.set("Content-Disposition", disposition);
    return response;
  } catch (error) {
    return unavailable(error);
  }
}

export async function POST(request: NextRequest, context: Context) {
  const path = (await context.params).path;
  const bounded = await boundBffRequest(request, path[2] === "certificate" ? { maxBytes: 10 * 1024 * 1024 } : {});
  if (bounded instanceof NextResponse) return bounded;
  try {
    if (path.length === 2 && path[0] === "password" && (path[1] === "start" || path[1] === "finish")) {
      const input = await bounded.json().catch(() => null) as Record<string, unknown> | null;
      const text = (key: string, max: number) => typeof input?.[key] === "string" && (input[key] as string).length <= max ? input[key] as string : null;
      const body = path[1] === "start" ? { email: text("email", 320) } : { challengeId: text("challengeId", 36), otp: text("otp", 6), password: text("password", 128) };
      if (Object.values(body).some((value) => value === null)) return fail(400, "INVALID_REQUEST", "Check what you entered and try again.");
      // No session yet: the agent is setting the password they will sign in with.
      return await relay(await boundedFetch(`${apiBaseUrl()}/auth/desk-password/${path[1]}`, { method: "POST", cache: "no-store",
        headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body) }, 20_000, 64 * 1024));
    }
    const target = chefPath(path);
    if (target?.kind === "complete") {
      const input = await bounded.json().catch(() => null) as { fssaiNumber?: unknown } | null;
      if (typeof input?.fssaiNumber !== "string" || !/^[0-9]{14}$/.test(input.fssaiNumber)) return fail(400, "DESK_FSSAI_NUMBER_INVALID", "Enter the 14-digit FSSAI number from the certificate.");
      return await relay(await authenticatedApiFetch(bounded, target.upstream, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fssaiNumber: input.fssaiNumber }) }, 40_000));
    }
    if (target?.kind === "ready") {
      const input = await bounded.json().catch(() => null) as { ready?: unknown } | null;
      if (typeof input?.ready !== "boolean") return fail(400, "INVALID_REQUEST");
      return await relay(await authenticatedApiFetch(bounded, target.upstream, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ready: input.ready }) }, 20_000));
    }
    if (target?.kind === "certificate") {
      const file = (await bounded.formData().catch(() => null))?.get("file");
      if (!(file instanceof File) || !["application/pdf", "image/jpeg", "image/png"].includes(file.type) || file.size < 1 || file.size > 9 * 1024 * 1024) {
        return fail(422, "DESK_CERTIFICATE_INVALID", "Use a PDF, JPG or PNG file of up to 9 MB.");
      }
      const form = new FormData();
      form.set("file", file, file.name.slice(-120) || "certificate");
      return await relay(await authenticatedApiFetch(bounded, target.upstream, { method: "POST", body: form }, 40_000));
    }
    return fail(404, "NOT_FOUND");
  } catch (error) {
    return unavailable(error);
  }
}
