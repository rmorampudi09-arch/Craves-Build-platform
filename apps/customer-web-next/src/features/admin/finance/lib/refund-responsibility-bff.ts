import { NextRequest, NextResponse } from "next/server";
import { authenticatedApiFetch, SessionRequiredError } from "@/shared/lib/server-api";
import { readDocumentBytes } from "@/shared/lib/document-transport";
import { isSameOrigin } from "@/shared/lib/request-security";
import { isRefundId, refundDecisionSchema, refundRowSchema, refundRowsSchema } from "@/features/admin/finance/lib/refund-responsibility-contract";

const read = async (body: ReadableStream<Uint8Array> | null, limit: number): Promise<unknown> =>
  JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await readDocumentBytes(body, limit, 5000)));

/** GET: the refunds and their decisions. POST with a refund id: one admin decision, sent on unchanged after a strict check. */
export async function refundResponsibilityProxy(request: NextRequest, refundId?: string) {
  const headers = { "Cache-Control": "no-store", "Pragma": "no-cache" };
  const fail = (status: number, code: string) => NextResponse.json({ code }, { status, headers });
  if (refundId !== undefined && !isRefundId(refundId)) return fail(404, "REFUND_NOT_FOUND");
  let payload: string | undefined;
  if (refundId !== undefined) {
    if (!isSameOrigin(request)) return fail(403, "ORIGIN_REJECTED");
    if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return fail(415, "JSON_REQUIRED");
    try {
      const result = refundDecisionSchema.safeParse(await read(request.body, 8192));
      if (!result.success) return fail(400, "INVALID_REFUND_DECISION");
      payload = JSON.stringify(result.data);
    } catch { return fail(400, "INVALID_REFUND_DECISION"); }
  }
  try {
    const response = await authenticatedApiFetch(request, `/admin/finance/refund-responsibility${refundId ? `/${refundId}` : ""}`,
      payload === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: payload }, 20000);
    if (!response.ok) return fail(response.status, response.status === 401 ? "SESSION_EXPIRED" : response.status === 409 ? "REFUND_DECISION_CONFLICT" : "REFUND_DECISION_REJECTED");
    const result = (refundId ? refundRowSchema : refundRowsSchema).safeParse(await read(response.body, 524288));
    if (!result.success || (refundId && "refundId" in result.data && result.data.refundId.toLowerCase() !== refundId.toLowerCase())) return fail(502, "INVALID_REFUND_RESPONSE");
    return NextResponse.json(result.data, { headers });
  } catch (error) {
    return fail(error instanceof SessionRequiredError ? 401 : 503, error instanceof SessionRequiredError ? "SESSION_EXPIRED" : "REFUND_DECISIONS_UNAVAILABLE");
  }
}
