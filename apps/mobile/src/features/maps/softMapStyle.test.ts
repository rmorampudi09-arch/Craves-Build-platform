import {softenMapStyle} from './softMapStyle';

jest.mock('@tanstack/react-query', () => ({useQuery: jest.fn()}));

const style = {
  version: 8,
  sources: {protomaps: {type: 'vector'}},
  layers: [
    {id: 'background', type: 'background', paint: {'background-color': '#ffffff'}},
    {id: 'earth', type: 'fill', paint: {'fill-color': '#ffffff'}},
    {id: 'landuse_park', type: 'fill', paint: {'fill-color': '#e9f1e5', 'fill-opacity': 0.5}},
    {id: 'roads_major', type: 'line', paint: {'line-color': '#bdbdbd', 'line-width': 3}},
    {id: 'roads_major_casing_early', type: 'line', paint: {'line-color': '#ffffff'}},
    {id: 'water_river', type: 'line', paint: {'line-color': '#d5e2ea'}},
    {id: 'places_locality', type: 'symbol', layout: {'text-size': 12}, paint: {'text-color': '#1a1a1a'}},
    {id: 'pois_names', type: 'symbol', paint: {}},
    {id: 'something_new', type: 'circle', paint: {'circle-color': '#123456'}},
  ],
};

describe('the soft look of the order map', () => {
  const layers = softenMapStyle(style)!.layers as {id: string; paint: Record<string, unknown>; layout?: Record<string, unknown>}[];
  const layer = (id: string) => layers.find(entry => entry.id === id);

  it('draws white roads on light grey land', () => {
    expect(layer('background')?.paint['background-color']).toBe('#ECEAE8');
    expect(layer('earth')?.paint['fill-color']).toBe('#ECEAE8');
    expect(layer('roads_major')?.paint).toEqual({'line-color': '#FFFFFF', 'line-width': 3});
    expect(layer('roads_major_casing_early')?.paint['line-color']).toBe('#E0DDDA');
    expect(layer('water_river')?.paint['line-color']).toBe('#CFDDE6');
  });

  it('keeps everything that is not a colour, and layers it does not know', () => {
    expect(layer('landuse_park')?.paint['fill-opacity']).toBe(0.5);
    expect(layer('places_locality')?.layout).toEqual({'text-size': 12});
    expect(layer('something_new')?.paint).toEqual({'circle-color': '#123456'});
  });

  it('leaves out the names that would fight with the pins', () => {
    expect(layer('pois_names')).toBeUndefined();
  });

  it('says so when the answer is not a map style', () => {
    expect(softenMapStyle(null)).toBeNull();
    expect(softenMapStyle({message: 'not found'})).toBeNull();
  });
});
