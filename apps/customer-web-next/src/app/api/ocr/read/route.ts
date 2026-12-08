import { boundedFetch } from "@/shared/lib/bounded-fetch";
import { boundBffRequest } from "@/shared/lib/bff-request-limits";
import { apiBaseUrl } from "@/shared/lib/server-api";
import { ocrKinds, ocrResultSchema } from "@/shared/lib/ocr-contract";
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
const MAX_BYTES = 5 * 1024 * 1024;
const headers = { "Cache-Control": "no-store", "Pragma": "no-cache" };
const fail = (status: number, code: string) => NextResponse.json({ code }, { status, headers });

/**
 * Reads one photo (a chef or rider document, or a menu) and returns what a form needs. The reading is a suggestion the
 * person checks before saving; nothing is stored here or upstream. Signed-in people only, from this site only.
 */
export async function POST(request: NextRequest) {
  const bounded = await boundBffRequest(request, { maxBytes: MAX_BYTES + 64 * 1024 });
  if (bounded instanceof NextResponse) return bounded;
  const token = bounded.cookies.get("craves_access_token")?.value;
  if (!token) return fail(401, "AUTHENTICATION_REQUIRED");
  const form = await bounded.formData().catch(() => null);
  const kind = form?.get("kind");
  const photo = form?.get("photo");
  if (typeof kind !== "string" || !ocrKinds.includes(kind as (typeof ocrKinds)[number])) return fail(400, "OCR_KIND_UNKNOWN");
  if (!(photo instanceof File) || !["image/jpeg", "image/png"].includes(photo.type) || photo.size < 1 || photo.size > MAX_BYTES) return fail(422, "OCR_PHOTO_INVALID");
  const upstreamForm = new FormData();
  upstreamForm.set("kind", kind);
  upstreamForm.set("photo", photo, "photo");
  try {
    const upstream = await boundedFetch(`${apiBaseUrl()}/ocr/read`, { method: "POST", headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      body: upstreamForm, cache: "no-store" }, 60_000, 256 * 1024);
    if (!upstream.ok) return fail(upstream.status === 401 ? 401 : upstream.status === 429 ? 429 : upstream.status === 422 ? 422 : 503,
      upstream.status === 401 ? "SESSION_EXPIRED" : upstream.status === 429 ? "OCR_DAILY_LIMIT" : upstream.status === 422 ? "OCR_PHOTO_INVALID" : "OCR_UNAVAILABLE");
    const result = ocrResultSchema.safeParse(await upstream.json().catch(() => null));
    return result.success && result.data.kind === kind ? NextResponse.json(result.data, { headers }) : fail(502, "OCR_INVALID_RESPONSE");
  } catch {
    return fail(503, "OCR_UNAVAILABLE");
  }
}
