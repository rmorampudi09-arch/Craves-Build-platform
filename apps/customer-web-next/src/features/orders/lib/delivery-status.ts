export const DELIVERY_STATUSES = ["PENDING", "SEARCHING", "COURIER_ASSIGNED", "COURIER_TO_PICKUP", "AT_PICKUP", "PICKED_UP", "IN_TRANSIT", "AT_DROPOFF", "DELIVERED", "CANCELLED", "DELAYED", "RETURNING", "RETURNED", "FAILED"] as const;
export type DeliveryStatus = typeof DELIVERY_STATUSES[number];
export type DeliveryStatusHistoryItem = { oldStatus: DeliveryStatus | null; newStatus: DeliveryStatus; trackingUrl: string | null; observedAt: string; recordedAt: string };
/** The delivery partner's last reported position. */
export type CourierLocation = { latitude: number; longitude: number; observedAt: string };
/** A point on the road route from the kitchen to the customer. */
export type RoutePoint = { latitude: number; longitude: number };
/** courierLocation is absent until the server reports one. deliveryCode is set only while a Craves rider carries the order. route is the road route from Craves' own route engine, absent when there is none. */
export type DeliveryStatusResponse = { orderId: string; deliveryJobId: string | null; providerId: string | null; status: DeliveryStatus | null; trackingUrl: string | null; observedAt: string | null; history: DeliveryStatusHistoryItem[]; courierLocation?: CourierLocation; route?: RoutePoint[]; deliveryCode: string | null };
export type DeliveryStatusPresentation = { label: string; description: string; stage: number; terminal: boolean; attention: boolean };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STATUS_SET = new Set<string>(DELIVERY_STATUSES);
const PRESENTATION: Record<DeliveryStatus, DeliveryStatusPresentation> = {
  PENDING: { label: "Delivery is being prepared", description: "We are arranging delivery for your order.", stage: 0, terminal: false, attention: false },
  SEARCHING: { label: "Finding a delivery partner", description: "Craves is searching for an available delivery partner.", stage: 1, terminal: false, attention: false },
  COURIER_ASSIGNED: { label: "Delivery partner assigned", description: "A delivery partner has accepted the delivery.", stage: 2, terminal: false, attention: false },
  COURIER_TO_PICKUP: { label: "Heading to the chef", description: "Your delivery partner is travelling to the pickup location.", stage: 3, terminal: false, attention: false },
  AT_PICKUP: { label: "At the pickup location", description: "The delivery partner has reached the chef.", stage: 4, terminal: false, attention: false },
  PICKED_UP: { label: "Order picked up", description: "Your food has been collected and is ready to travel.", stage: 5, terminal: false, attention: false },
  IN_TRANSIT: { label: "On the way", description: "Your order is travelling to your delivery address.", stage: 6, terminal: false, attention: false },
  AT_DROPOFF: { label: "Arriving now", description: "The delivery partner has reached the drop-off location.", stage: 7, terminal: false, attention: false },
  DELIVERED: { label: "Delivered", description: "Your order has been delivered.", stage: 8, terminal: true, attention: false },
  CANCELLED: { label: "Delivery cancelled", description: "This delivery was cancelled. Check the order screen for updates.", stage: 8, terminal: true, attention: true },
  DELAYED: { label: "Delivery delayed", description: "The delivery is taking longer than expected.", stage: 6, terminal: false, attention: true },
  RETURNING: { label: "Delivery returning", description: "The delivery is returning to the pickup location.", stage: 7, terminal: false, attention: true },
  RETURNED: { label: "Delivery returned", description: "The delivery was returned to the pickup location.", stage: 8, terminal: true, attention: true },
  FAILED: { label: "Delivery needs support", description: "The delivery could not be completed. Please contact Craves support.", stage: 8, terminal: true, attention: true },
};
export function isUuid(value: string): boolean { return UUID.test(value.trim()); }
export function isDeliveryStatus(value: unknown): value is DeliveryStatus { return typeof value === "string" && STATUS_SET.has(value); }
export function presentationFor(status: DeliveryStatus | null): DeliveryStatusPresentation { return status ? PRESENTATION[status] : { label: "Waiting for delivery updates", description: "Tracking appears once delivery is booked.", stage: 0, terminal: false, attention: false }; }
export function shouldAutoRefresh(status: DeliveryStatus | null): boolean { return status === null || !PRESENTATION[status].terminal; }
export function safeTrackingUrl(value: unknown): string | null { if (typeof value !== "string" || value.length > 2048) return null; try { const url = new URL(value); return url.protocol === "https:" ? url.toString() : null; } catch { return null; } }
function nullableString(value: unknown, max: number): string | null { return value == null ? null : typeof value === "string" && value.length <= max ? value : null; }
function instant(value: unknown, nullable = false): string | null { if (value == null && nullable) return null; if (typeof value !== "string" || Number.isNaN(Date.parse(value))) throw new DeliveryStatusContractError("Invalid delivery timestamp"); return new Date(value).toISOString(); }
// A bad position is dropped, not fatal: the map just shows the home pin.
function courierLocation(value: unknown): CourierLocation | null { if (!value || typeof value !== "object" || Array.isArray(value)) return null; const { latitude, longitude, observedAt } = value as Record<string, unknown>; return typeof latitude === "number" && Math.abs(latitude) <= 90 && typeof longitude === "number" && Math.abs(longitude) <= 180 && typeof observedAt === "string" && !Number.isNaN(Date.parse(observedAt)) ? { latitude, longitude, observedAt: new Date(observedAt).toISOString() } : null; }
/** Craves' own map covers this box (west, south, east, north): a route with a point outside it is not drawn. */
export const OWN_MAP_BOUNDS: [number, number, number, number] = [78.1, 17.1, 78.85, 17.75];
/**
 * Decodes the road route: an encoded polyline with six decimal places, as Craves' own route engine sends it.
 * Anything else is dropped, not fatal: a malformed line, and a route from another source (Ola's has five decimal
 * places, so it decodes to points far outside the map), which must not be drawn on Craves' own map.
 */
export function decodeRoute(value: unknown): RoutePoint[] | null {
  if (typeof value !== "string" || value.length < 2 || value.length > 20_000) return null;
  const [west, south, east, north] = OWN_MAP_BOUNDS;
  const points: RoutePoint[] = [];
  let index = 0, latitude = 0, longitude = 0;
  const next = (): number | null => {
    let result = 0, shift = 0, byte: number;
    do {
      if (index >= value.length || shift > 30) return null;
      byte = value.charCodeAt(index++) - 63;
      if (byte < 0 || byte > 63) return null;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < value.length) {
    const dLat = next(), dLng = next();
    if (dLat === null || dLng === null) return null;
    latitude += dLat; longitude += dLng;
    const point = { latitude: latitude / 1e6, longitude: longitude / 1e6 };
    if (point.latitude < south || point.latitude > north || point.longitude < west || point.longitude > east) return null;
    points.push(point);
  }
  return points.length >= 2 ? points : null;
}
export function parseDeliveryStatusResponse(value: unknown): DeliveryStatusResponse {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new DeliveryStatusContractError("Invalid delivery response");
  const raw = value as Record<string, unknown>; if (typeof raw.orderId !== "string" || !UUID.test(raw.orderId)) throw new DeliveryStatusContractError("Invalid order id");
  const status = raw.status == null ? null : isDeliveryStatus(raw.status) ? raw.status : (() => { throw new DeliveryStatusContractError("Unsupported delivery status"); })();
  const deliveryJobId = nullableString(raw.deliveryJobId, 36); if (deliveryJobId && !UUID.test(deliveryJobId)) throw new DeliveryStatusContractError("Invalid delivery job id");
  if (!Array.isArray(raw.history) || raw.history.length > 100) throw new DeliveryStatusContractError("Invalid delivery history");
  const history = raw.history.map((value): DeliveryStatusHistoryItem => { if (!value || typeof value !== "object" || Array.isArray(value)) throw new DeliveryStatusContractError("Invalid history row"); const row = value as Record<string, unknown>; const oldStatus = row.oldStatus == null ? null : isDeliveryStatus(row.oldStatus) ? row.oldStatus : (() => { throw new DeliveryStatusContractError("Invalid previous status"); })(); if (!isDeliveryStatus(row.newStatus)) throw new DeliveryStatusContractError("Invalid new status"); return { oldStatus, newStatus: row.newStatus, trackingUrl: safeTrackingUrl(row.trackingUrl), observedAt: instant(row.observedAt)!, recordedAt: instant(row.recordedAt)! }; });
  const courier = courierLocation(raw.courierLocation);
  const route = decodeRoute(raw.routePath);
  return { orderId: raw.orderId, deliveryJobId, providerId: nullableString(raw.providerId, 80), status, trackingUrl: safeTrackingUrl(raw.trackingUrl), observedAt: instant(raw.observedAt, true), history, ...(courier ? { courierLocation: courier } : {}), ...(route ? { route } : {}), deliveryCode: typeof raw.deliveryCode === "string" && /^[0-9]{4}$/.test(raw.deliveryCode) ? raw.deliveryCode : null };
}
export class DeliveryStatusContractError extends Error { constructor(message: string) { super(message); this.name = "DeliveryStatusContractError"; } }
