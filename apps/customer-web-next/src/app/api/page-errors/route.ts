import { NextRequest, NextResponse } from "next/server";
import { boundBffRequest } from "@/shared/lib/bff-request-limits";

export const dynamic = "force-dynamic";

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 300; // per web replica; keeps a broken page from flooding the logs
let windowStart = 0;
let count = 0;

/** Record ids, long numbers (order ids, phone numbers) and email addresses become ":id", so the log carries none. */
const masked = (text: string) => text.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}|\d{4,}|\S+@\S+/gi, ":id");

/** The error pages report the crash a visitor saw. Logged as one JSON line for Log Analytics; no personal data. */
export async function POST(request: NextRequest) {
  const bounded = await boundBffRequest(request, { maxBytes: 1024, timeoutMs: 2_000 });
  if (bounded instanceof NextResponse) return bounded;
  const raw = (await bounded.json().catch(() => null)) as Record<string, unknown> | null;
  const path = typeof raw?.path === "string" ? raw.path : "";
  const name = typeof raw?.name === "string" ? raw.name : "";
  const message = typeof raw?.message === "string" ? raw.message : "";
  const digest = typeof raw?.digest === "string" ? raw.digest : undefined;
  if (!/^\/[A-Za-z0-9_\-/.]{0,200}$/.test(path) || !/^[A-Za-z][A-Za-z0-9]{0,60}$/.test(name)
      || (digest !== undefined && !/^[A-Za-z0-9]{1,40}$/.test(digest))) {
    return NextResponse.json({ code: "INVALID_PAGE_ERROR_REPORT" }, { status: 400 });
  }
  const now = Date.now();
  if (now - windowStart > WINDOW_MS) { windowStart = now; count = 0; }
  if (++count <= MAX_PER_WINDOW) {
    console.warn(JSON.stringify({ event: "PAGE_ERROR_SHOWN", path: masked(path), name, message: masked(message).slice(0, 160), digest }));
  }
  return new NextResponse(null, { status: 204 });
}
