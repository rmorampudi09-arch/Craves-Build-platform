"use client";

import { useEffect, useRef, useState } from "react";
import { decodeRoute, type RoutePoint } from "@/features/orders/lib/delivery-status";
import { sessionFetch } from "@/shared/lib/session-fetch";

/** The road is asked for again only when the rider is this far off it. */
export const OFF_ROUTE_M = 120;
/** ...and never more often than this. */
export const ASK_AGAIN_MS = 30_000;

/** Metres from a point to the nearest part of a route (flat-earth maths: fine across a city). */
export function metresOffRoute(route: RoutePoint[], point: RoutePoint): number {
  const kx = 111_320 * Math.cos((point.latitude * Math.PI) / 180), ky = 110_540;
  const xy = (p: RoutePoint) => [(p.longitude - point.longitude) * kx, (p.latitude - point.latitude) * ky];
  let best = Infinity;
  for (let index = 0; index + 1 < route.length; index++) {
    const [ax, ay] = xy(route[index]), [bx, by] = xy(route[index + 1]);
    const dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy;
    const t = length ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

/**
 * The road from the rider to the door for the order's map, or null while there is none (then the map draws its
 * straight line). Asked once when the rider appears, and again only when the rider has left the road.
 */
export function useRoadRoute(orderId: string, rider: RoutePoint | null, hasHome: boolean): RoutePoint[] | null {
  const [route, setRoute] = useState<RoutePoint[] | null>(null);
  const asked = useRef({ at: -Infinity, busy: false });
  const latitude = rider?.latitude, longitude = rider?.longitude;
  useEffect(() => {
    if (latitude === undefined || longitude === undefined || !hasHome) return;
    const state = asked.current;
    if (state.busy || performance.now() - state.at < ASK_AGAIN_MS) return;
    if (route && metresOffRoute(route, { latitude, longitude }) <= OFF_ROUTE_M) return;
    state.busy = true;
    state.at = performance.now();
    let current = true;
    sessionFetch(`/api/orders/${encodeURIComponent(orderId)}/road-route`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { routePath?: unknown } | null) => {
        const next = decodeRoute(body?.routePath);
        if (next && current) setRoute(next);
      })
      .catch(() => undefined) // No road: the map keeps its straight line.
      .finally(() => {
        state.busy = false;
      });
    return () => {
      current = false;
    };
  }, [orderId, latitude, longitude, hasHome, route]);
  return rider && hasHome ? route : null;
}
