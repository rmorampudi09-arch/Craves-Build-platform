import { NextRequest } from "next/server";
import { refundResponsibilityProxy } from "@/features/admin/finance/lib/refund-responsibility-bff";
export const dynamic = "force-dynamic";
export async function POST(request: NextRequest, context: {params: Promise<{refund: string}>}) {return refundResponsibilityProxy(request, (await context.params).refund);}
