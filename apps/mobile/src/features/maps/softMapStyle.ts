import type {StyleSpecification} from '@maplibre/maplibre-react-native';
import {useQuery} from '@tanstack/react-query';
import {OWN_MAP_STYLE_URL} from './olaMapTiles';

const LAND = '#ECEAE8';
const GREEN = '#E1E8DA';
/** Small names that would fight with the pins. */
const HIDDEN = new Set(['pois_names', 'address_label', 'roads_labels_minor']);

function softColours(id: string, type: string): Record<string, string> {
  if (type === 'background') return {'background-color': LAND};
  if (type === 'symbol') return {'text-color': '#7F7873', 'text-halo-color': '#F4F2F1'};
  if (type === 'line' && id.startsWith('roads')) {
    return {'line-color': id.includes('casing') ? '#E0DDDA' : id.includes('rail') ? '#D3CFCB' : '#FFFFFF'};
  }
  if (id.startsWith('water')) return {[`${type}-color`]: '#CFDDE6'};
  if (type !== 'fill') return {};
  if (id === 'earth') return {'fill-color': LAND};
  if (id === 'buildings') return {'fill-color': '#E3E0DD'};
  if (id.startsWith('landuse')) return {'fill-color': /park|green/.test(id) ? GREEN : '#E6E3E0'};
  return {};
}

/** Craves' own map in light grey with white roads, so the pins stand out; null when the answer is not a map style. */
export function softenMapStyle(style: unknown): StyleSpecification | null {
  const layers = (style as {layers?: unknown} | null)?.layers;
  if (!Array.isArray(layers)) return null;
  return {
    ...(style as StyleSpecification),
    layers: layers
      .filter(layer => !HIDDEN.has(layer.id))
      .map(layer => ({...layer, paint: {...layer.paint, ...softColours(layer.id, layer.type)}})),
  };
}

async function fetchSoftMapStyle(signal?: AbortSignal): Promise<StyleSpecification> {
  const response = await fetch(OWN_MAP_STYLE_URL, {signal});
  const style = response.ok ? softenMapStyle(await response.json()) : null;
  if (!style) throw new Error('The map style could not be read');
  return style;
}

/** Asked once per app start: the website's style file stays the only copy, and only its colours change here. */
export function useSoftMapStyle(enabled: boolean) {
  return useQuery({
    queryKey: ['own-map-soft-style'],
    queryFn: ({signal}) => fetchSoftMapStyle(signal),
    enabled,
    staleTime: Infinity,
    retry: 1,
  });
}
