// @vitest-environment jsdom
// Synthetic ids and coordinates; no backend is contacted.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
const fetchRoute = vi.hoisted(() => vi.fn());
vi.mock("@/shared/lib/session-fetch", () => ({ sessionFetch: fetchRoute }));
import { ASK_AGAIN_MS, metresOffRoute, useRoadRoute } from "./use-road-route";

const ID = "11111111-2222-4333-8444-555555555555";
// (17.43, 78.47) to (17.41, 78.44), encoded with six decimal places.
const SHAPE = "_~yf`@_vlttC~`f@~qy@";
const START = { latitude: 17.43, longitude: 78.47 };
let clock: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  fetchRoute.mockReset();
  fetchRoute.mockImplementation(async () => Response.json({ routePath: SHAPE }));
  clock = vi.spyOn(performance, "now").mockReturnValue(1_000);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("measures how far a point is from a route", () => {
  const route = [START, { latitude: 17.41, longitude: 78.44 }];
  expect(metresOffRoute(route, { latitude: 17.42, longitude: 78.455 })).toBeLessThan(1);
  // About 0.001 degrees of latitude north of the start, past the end of the line: 110 m.
  expect(metresOffRoute(route, { latitude: 17.431, longitude: 78.47 })).toBeGreaterThan(100);
  expect(metresOffRoute(route, { latitude: 17.431, longitude: 78.47 })).toBeLessThan(120);
});

it("asks for the road once when the rider appears, and again only when the rider has left it", async () => {
  const view = renderHook(({ rider, home }) => useRoadRoute(ID, rider, home), {
    initialProps: { rider: null as typeof START | null, home: true },
  });
  expect(view.result.current).toBeNull();
  expect(fetchRoute).not.toHaveBeenCalled();

  view.rerender({ rider: START, home: true });
  await waitFor(() => expect(view.result.current).toHaveLength(2));
  expect(fetchRoute).toHaveBeenCalledTimes(1);
  expect(fetchRoute.mock.calls[0][0]).toBe(`/api/orders/${ID}/road-route`);

  // Later, further along the same road: no new request.
  clock.mockReturnValue(1_000 + ASK_AGAIN_MS * 3);
  view.rerender({ rider: { latitude: 17.42, longitude: 78.455 }, home: true });
  await Promise.resolve();
  expect(fetchRoute).toHaveBeenCalledTimes(1);

  // Half a kilometre off the road: asked again.
  view.rerender({ rider: { latitude: 17.425, longitude: 78.45 }, home: true });
  await waitFor(() => expect(fetchRoute).toHaveBeenCalledTimes(2));
});

it("does not ask again within half a minute, and keeps no route without a door pin", async () => {
  fetchRoute.mockImplementation(async () => Response.json({ routePath: null }));
  const view = renderHook(({ rider, home }) => useRoadRoute(ID, rider, home), { initialProps: { rider: START, home: true } });
  await waitFor(() => expect(fetchRoute).toHaveBeenCalledTimes(1));
  clock.mockReturnValue(1_000 + ASK_AGAIN_MS - 1);
  view.rerender({ rider: { latitude: 17.4301, longitude: 78.47 }, home: true });
  await Promise.resolve();
  expect(fetchRoute).toHaveBeenCalledTimes(1);
  clock.mockReturnValue(1_000 + ASK_AGAIN_MS + 1);
  view.rerender({ rider: { latitude: 17.4302, longitude: 78.47 }, home: true });
  await waitFor(() => expect(fetchRoute).toHaveBeenCalledTimes(2));
  expect(view.result.current).toBeNull();

  const none = renderHook(() => useRoadRoute(ID, START, false));
  await Promise.resolve();
  expect(none.result.current).toBeNull();
  expect(fetchRoute).toHaveBeenCalledTimes(2);
});
