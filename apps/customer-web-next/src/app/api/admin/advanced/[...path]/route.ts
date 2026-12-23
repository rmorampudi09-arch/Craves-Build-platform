import { NextRequest } from "next/server";
import { advancedProxy } from "@/shared/lib/advanced-bff";
import { STAFF_OPERATIONS } from "@/shared/lib/advanced-operations";

export const dynamic = "force-dynamic";

/** Staff calls to the advanced service: Order problems, Partner offers, Office meals and party order rules. */
async function handle(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  return advancedProxy(request, (await context.params).path, STAFF_OPERATIONS);
}
export { handle as GET, handle as POST, handle as PUT };
