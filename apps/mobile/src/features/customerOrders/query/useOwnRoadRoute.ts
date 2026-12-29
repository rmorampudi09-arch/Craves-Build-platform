import {useQuery} from '@tanstack/react-query';
import {tokenMemory} from '../../../core/security/tokenMemory';
import {insideOwnMap} from '../../maps/olaMapTiles';
import type {MapPoint} from '../../maps/OlaMapPicker';
import {decodePolyline} from '../presentation/orderRoute';

/** The website's step that asks Craves' own route engine for the road from the rider to the door. */
export const OWN_ROAD_ROUTE_URL = 'https://craves.in/api/orders';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The decoded road, or null for anything that is not a road on the own map. */
export function parseOwnRoadRoute(body: unknown): MapPoint[] | null {
  const encoded = (body as {routePath?: unknown} | null)?.routePath;
  if (typeof encoded !== 'string' || encoded.length > 20000) return null;
  const points = decodePolyline(encoded, 1e6);
  return points.length >= 2 && points.every(insideOwnMap) ? points : null;
}

async function fetchOwnRoadRoute(orderId: string, signal?: AbortSignal): Promise<MapPoint[] | null> {
  const token = tokenMemory.get();
  if (!token) return null;
  const response = await fetch(`${OWN_ROAD_ROUTE_URL}/${orderId}/road-route`, {
    headers: {Accept: 'application/json', Authorization: `Bearer ${token}`},
    signal,
  });
  return response.ok ? parseOwnRoadRoute(await response.json().catch(() => null)) : null;
}

/**
 * The road from the rider to the door on Craves' own map, asked again every 30 seconds while the rider is shown.
 * No road is not an error: the map keeps its dotted line.
 */
export function useOwnRoadRoute(orderId: string | undefined, enabled: boolean): MapPoint[] | null {
  const query = useQuery({
    queryKey: ['customer-order-own-road-route', orderId],
    queryFn: ({signal}) => fetchOwnRoadRoute(orderId as string, signal),
    enabled: enabled && Boolean(orderId && UUID.test(orderId)),
    refetchInterval: 30_000,
    staleTime: 30_000,
    retry: false,
  });
  return enabled ? query.data ?? null : null;
}
