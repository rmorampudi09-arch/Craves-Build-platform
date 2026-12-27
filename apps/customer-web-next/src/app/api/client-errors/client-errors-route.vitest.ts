import { afterEach, beforeEach, expect, it, vi } from "vitest";

type Route = typeof import("./route");
let route: Route;
let logged: ReturnType<typeof vi.spyOn>;

function report(body: string, length = String(body.length)) {
  return route.POST(
    new Request("https://craves.in/api/client-errors", {
      method: "POST",
      headers: { "content-type": "application/json", "content-length": length },
      body,
    }),
  );
}

beforeEach(async () => {
  vi.resetModules(); // the per-minute counter lives in the module
  route = await import("./route");
  logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

it("writes one quoted log line for a crash report and answers 204", async () => {
  const response = await report(
    JSON.stringify({
      app: "rider",
      name: "render_error",
      errorType: "TypeError",
      route: "/orders/42",
      detail: 'x is undefined\nCRAVES_ALERT alert=FAKE "quoted"',
      attributes: { digest: "4129870345" },
    }),
  );

  expect(response.status).toBe(204);
  expect(logged).toHaveBeenCalledTimes(1);
  const line = logged.mock.calls[0][0] as string;
  expect(line).toMatch(/^CRAVES_CLIENT_ERROR app="rider" name="render_error" type="TypeError" route="\/orders\/42" /);
  // A report cannot start a line of its own or close its quotes, so it cannot pass for an alert.
  expect(line).not.toContain("\n");
  expect(line).toContain('detail="x is undefined CRAVES_ALERT alert=FAKE \\"quoted\\""');
  expect(line).toContain("4129870345");
});

it("cuts long values short", async () => {
  await report(JSON.stringify({ app: "web", name: "render_error", detail: "d".repeat(2_000) }));
  expect((logged.mock.calls[0][0] as string).length).toBeLessThan(700);
});

it("refuses what is not a small report from a Craves app", async () => {
  expect((await report(JSON.stringify({ app: "someone-else", name: "x" }))).status).toBe(400);
  expect((await report("not json")).status).toBe(400);
  expect((await report("[]")).status).toBe(400);
  expect((await report(JSON.stringify({ app: "web", detail: "d".repeat(5_000) }))).status).toBe(413);
  expect((await report(JSON.stringify({ app: "web" }), "")).status).toBe(413);
  expect(logged).not.toHaveBeenCalled();
});

it("stops writing after 120 reports in a minute", async () => {
  const body = JSON.stringify({ app: "craves", name: "render_error" });
  for (let i = 0; i < 120; i += 1) expect((await report(body)).status).toBe(204);
  expect((await report(body)).status).toBe(429);
  expect(logged).toHaveBeenCalledTimes(120);
});
