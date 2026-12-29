import type {MapPoint} from '../../maps/OlaMapPicker';

/**
 * Google encoded polyline. Precision 5 (1e5) is what the order service sends; Craves' own route engine sends
 * precision 6 (1e6). A malformed or cut-off string gives [].
 */
export function decodePolyline(encoded: string, scale: 1e5 | 1e6 = 1e5): MapPoint[] {
  const points: MapPoint[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  const next = (): number | null => {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      if (index >= encoded.length) {
        return null;
      }
      byte = encoded.charCodeAt(index++) - 63;
      if (byte < 0 || byte > 63) {
        return null;
      }
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < encoded.length) {
    const dLat = next();
    const dLng = dLat === null ? null : next();
    if (dLat === null || dLng === null) {
      return [];
    }
    lat += dLat;
    lng += dLng;
    points.push({latitude: lat / scale, longitude: lng / scale});
  }
  return points;
}

function metersBetween(a: MapPoint, b: MapPoint): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.latitude - a.latitude) * rad) / 2) ** 2 +
    Math.cos(a.latitude * rad) *
      Math.cos(b.latitude * rad) *
      Math.sin(((b.longitude - a.longitude) * rad) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

/**
 * The part of the road path still ahead of the courier: the courier, then the path after its
 * nearest vertex. Null when there is no usable path or the courier is off it.
 */
export function remainingRoute(
  path: MapPoint[],
  courier: MapPoint,
  maxOffRouteMeters = 300,
): MapPoint[] | null {
  if (path.length < 2) {
    return null;
  }
  let nearest = 0;
  let nearestMeters = Infinity;
  path.forEach((point, i) => {
    const meters = metersBetween(point, courier);
    if (meters < nearestMeters) {
      nearest = i;
      nearestMeters = meters;
    }
  });
  if (nearestMeters > maxOffRouteMeters) {
    return null;
  }
  const rest = path.slice(nearest + 1);
  return [courier, ...(rest.length ? rest : [path[path.length - 1]])];
}

/** The server reports a rider who is still near the kitchen at the kitchen pin itself, because the kitchen is a home. */
export function waitsAtKitchen(kitchen: MapPoint | null, courier: MapPoint | null): boolean {
  return Boolean(kitchen && courier && metersBetween(kitchen, courier) < 1);
}

/** What the map keeps in view: everything, then only the rider and the door once the rider is close to it. */
export function pointsInView(
  home: MapPoint | null,
  courier: MapPoint | null,
  kitchen: MapPoint | null,
): MapPoint[] {
  const nearDoor =
    home && courier && !waitsAtKitchen(kitchen, courier) && metersBetween(home, courier) < 600;
  return [home, courier, nearDoor ? null : kitchen].filter(point => point !== null);
}

/** How long the pin takes to reach a new position: the time since the previous one, between 0.3 and 5 seconds. */
export function glideDuration(sinceLastMs: number): number {
  return Math.min(5000, Math.max(300, sinceLastMs));
}

/** The point a share of the way from one position to the next; at or past 1 it is the next position itself. */
export function pointBetween(from: MapPoint, to: MapPoint, share: number): MapPoint {
  if (!(share < 1)) {
    return to;
  }
  const t = Math.max(0, share);
  return {
    latitude: from.latitude + (to.latitude - from.latitude) * t,
    longitude: from.longitude + (to.longitude - from.longitude) * t,
  };
}
