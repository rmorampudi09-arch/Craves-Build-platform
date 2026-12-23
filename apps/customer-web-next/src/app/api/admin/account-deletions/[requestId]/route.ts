import { NextRequest } from "next/server";
import { parseAdminDetail } from "@/features/account-deletion/domain/deletion-contract";
import { forward, replyParsed, requestIdOf, type RequestContext } from "@/features/admin/account-deletions/lib/admin-deletion-bff";
import { staffRoles } from "@/features/admin/shell/lib/staff-roles";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const DECIDERS = ["PLATFORM_ADMIN", "COMPLIANCE_ADMIN"];

/** Whether the signed-in staff member may approve or reject. Only a hint for the page's buttons (the backend decides); the roles stay here. */
const staffCanDecide = async (request: NextRequest) => (await staffRoles(request))?.some(role => DECIDERS.includes(role)) ?? false;

/** One request with its open items and erasure steps. The backend asks eight services (up to about 21 s), so this waits 25 s. */
export async function GET(request: NextRequest, context: RequestContext) {
  const requestId = await requestIdOf(context);
  if (typeof requestId !== "string") return requestId;
  return forward(request, `/admin/account-deletions/${requestId}`, {}, 25_000,
    async body => replyParsed(parseAdminDetail(body, await staffCanDecide(request))));
}
