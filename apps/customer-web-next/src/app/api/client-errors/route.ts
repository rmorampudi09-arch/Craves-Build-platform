import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

// Crash reports from the website and the two apps, written to this app's own log as one line each:
//   CRAVES_CLIENT_ERROR app="web" name="render_error" type="TypeError" route="/orders" detail="..." info="..."
// Anyone can call it, so it takes little and trusts nothing: small body, printable ASCII only, every value cut short
// and quoted, and a ceiling per minute so a flood cannot fill the log.
const APPS = ["web", "craves", "rider"];
const MAX_BODY = 4_000;
// shortcut: counted in this one replica's memory, move the limit to the gateway when the site runs more than one.
const MAX_PER_MINUTE = 120;
let minuteStartedAt = 0;
let seenThisMinute = 0;

function clean(value: unknown, max: number): string {
  const text = typeof value === "string" ? value : value == null ? "" : JSON.stringify(value);
  return JSON.stringify((text ?? "").replace(/[^\x20-\x7E]+/g, " ").slice(0, max));
}

export async function POST(request: Request) {
  const now = Date.now();
  if (now - minuteStartedAt >= 60_000) {
    minuteStartedAt = now;
    seenThisMinute = 0;
  }
  seenThisMinute += 1;
  if (seenThisMinute > MAX_PER_MINUTE) return new NextResponse(null, { status: 429 });

  // The length is checked before the body is read, so a huge body is never pulled into memory.
  const declared = Number(request.headers.get("content-length") ?? "");
  if (!Number.isInteger(declared) || declared <= 0 || declared > MAX_BODY) return new NextResponse(null, { status: 413 });

  let body: Record<string, unknown>;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY) return new NextResponse(null, { status: 413 });
    body = JSON.parse(text);
  } catch {
    return new NextResponse(null, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body) || !APPS.includes(body.app as string)) {
    return new NextResponse(null, { status: 400 });
  }

  console.error(
    `CRAVES_CLIENT_ERROR app="${body.app}" name=${clean(body.name, 80)} type=${clean(body.errorType, 80)}` +
      ` route=${clean(body.route, 120)} detail=${clean(body.detail, 300)} info=${clean(body.attributes, 600)}`,
  );
  return new NextResponse(null, { status: 204 });
}
