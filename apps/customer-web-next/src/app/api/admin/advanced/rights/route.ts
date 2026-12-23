import { NextRequest, NextResponse } from "next/server";
import { staffRoles } from "@/features/admin/shell/lib/staff-roles";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

// The roles the advanced service lets change things on each screen (its *AdminController classes).
const EDITORS = {
  orderProblems: ["PLATFORM_ADMIN", "PAYMENTS_ADMIN"],
  partnerOffers: ["PLATFORM_ADMIN", "OPERATIONS_ADMIN"],
  officeMeals: ["PLATFORM_ADMIN", "PAYMENTS_ADMIN"],
};

/** Which of these screens the signed-in staff member may change. Only a hint for the pages' buttons: the service decides. */
export async function GET(request: NextRequest) {
  const roles = await staffRoles(request);
  if (!roles) return NextResponse.json({ code: "IDENTITY_UNAVAILABLE" }, { status: 503, headers });
  return NextResponse.json(Object.fromEntries(Object.entries(EDITORS).map(([screen, allowed]) => [screen, allowed.some(role => roles.includes(role))])), { headers });
}
