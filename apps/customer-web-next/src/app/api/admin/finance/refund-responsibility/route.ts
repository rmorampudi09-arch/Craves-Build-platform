import { NextRequest } from "next/server";
import { refundResponsibilityProxy } from "@/features/admin/finance/lib/refund-responsibility-bff";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {return refundResponsibilityProxy(request);}
