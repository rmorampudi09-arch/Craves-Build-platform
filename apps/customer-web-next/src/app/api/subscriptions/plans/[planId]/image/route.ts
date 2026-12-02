import { NextRequest, NextResponse } from "next/server";
import { publicApiFetch } from "@/shared/lib/public-api";
import { authenticatedApiFetch, isUuid } from "@/shared/lib/server-api";
import { NO_STORE, planImageReply, planReply } from "@/features/chef/lib/chef-plan-bff";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ planId: string }> };

/**
 * The plan photo for customers. A live plan's photo is public and cached by its ?v=. A plan that is no longer live
 * answers 404 publicly, so a signed-in subscriber's own session is tried next and that copy stays in their browser only.
 */
export async function GET(request: NextRequest, context: Context) {
  const { planId } = await context.params;
  const version = request.nextUrl.searchParams.get("v");
  if (!isUuid(planId) || !version || !/^\d{1,15}$/.test(version))
    return planReply(400, { code: "INVALID_PLAN_IMAGE_REQUEST" });
  const path = `/subscriptions/plans/${planId}/image?v=${version}`;
  const init = { headers: { Accept: "image/jpeg, image/png" } };
  try {
    const open = await publicApiFetch(path, init);
    if (open.status !== 404 || !request.cookies.has("craves_access_token"))
      return planImageReply(open, "public, max-age=86400");
    return planImageReply(
      await authenticatedApiFetch(request, path, init),
      "private, max-age=86400",
    );
  } catch {
    return new NextResponse(null, { status: 503, headers: NO_STORE });
  }
}
