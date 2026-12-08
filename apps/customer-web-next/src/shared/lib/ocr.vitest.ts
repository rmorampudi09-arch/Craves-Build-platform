// @vitest-environment node
// Synthetic values; no backend is contacted.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/ocr/read/route";

const upstream = vi.fn();
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
function ask(kind: string, file: File | null, cookie = "craves_access_token=a.b.c", origin = "https://craves.in") {
  const form = new FormData();
  form.set("kind", kind);
  if (file) form.set("photo", file);
  return POST(new NextRequest("https://craves.in/api/ocr/read", { method: "POST", body: form, headers: { origin, ...(cookie ? { cookie } : {}) } }));
}
const photo = (type = "image/jpeg") => new File([JPEG], "menu.jpg", { type });

beforeEach(() => { upstream.mockReset(); vi.stubGlobal("fetch", upstream); vi.stubEnv("CRAVES_API_BASE_URL", "https://gw.test/api/v1"); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it("sends the photo with the person's session and returns only the contract", async () => {
  upstream.mockResolvedValue(Response.json({ kind: "MENU", fields: {}, items: [{ name: "పులిహోర", nameInEnglish: "Pulihora", price: "80", description: null }], debug: "dropped" }));
  const response = await ask("MENU", photo());
  expect([response.status, response.headers.get("cache-control"), await response.json()]).toEqual([200, "no-store",
    { kind: "MENU", fields: {}, items: [{ name: "పులిహోర", nameInEnglish: "Pulihora", price: "80", description: null }] }]);
  const [url, init] = upstream.mock.calls[0];
  expect(url).toBe("https://gw.test/api/v1/ocr/read");
  expect(init.headers.Authorization).toBe("Bearer a.b.c");
  expect((init.body as FormData).get("kind")).toBe("MENU");
});

it("refuses without a session, from another site, for an unknown kind or a file that is not a JPG or PNG", async () => {
  expect((await ask("MENU", photo(), "")).status).toBe(401);
  expect((await ask("MENU", photo(), "craves_access_token=a.b.c", "https://evil.example")).status).toBe(403);
  expect((await ask("INVOICE", photo())).status).toBe(400);
  expect((await ask("MENU", photo("application/pdf"))).status).toBe(422);
  expect((await ask("MENU", null)).status).toBe(422);
  expect(upstream).not.toHaveBeenCalled();
});

it("passes on the daily limit and hides every other upstream failure behind 'unavailable'", async () => {
  upstream.mockResolvedValueOnce(Response.json({}, { status: 429 }));
  expect([(await ask("MENU", photo())).status]).toEqual([429]);
  upstream.mockResolvedValueOnce(Response.json({ secret: "x" }, { status: 500 }));
  const failed = await ask("MENU", photo());
  expect([failed.status, await failed.json()]).toEqual([503, { code: "OCR_UNAVAILABLE" }]);
  upstream.mockResolvedValueOnce(Response.json({ kind: "CHEF_DOCUMENT", fields: {}, items: [] }));
  expect((await ask("MENU", photo())).status).toBe(502);
});
