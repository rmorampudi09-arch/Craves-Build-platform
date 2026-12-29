import type {NearbyKitchen, NearbyKitchenPage} from './api/nearbyChefDiscoveryApi';
import type {NearbyDish} from '../home/api/homeFeedApi';
import {
  buildHomeKitchenCards,
  kitchenCardImageUrls,
  filterLoadedNearbyKitchens,
  flattenNearbyKitchenPages,
  formatKitchenDistance,
  formatKitchenLocation,
  getKitchenInitials,
  summarizeKitchenDishes,
} from './chefDiscoveryPresentation';

const kitchen: NearbyKitchen = {
  id: '11111111-1111-4111-8111-111111111111',
  kitchenName: 'Lakshmi Home Kitchen',
  displayName: 'Lakshmi Kitchen',
  description: 'Fresh Andhra meals',
  areaName: 'Madhapur',
  city: 'Hyderabad',
  state: 'Telangana',
  latitude: 17.4483,
  longitude: 78.3915,
  distanceMeters: 1450,
  activeMenuItemCount: 8,
};

function page(pageNumber: number, kitchens: NearbyKitchen[]): NearbyKitchenPage {
  return {
    latitude: 17.4483,
    longitude: 78.3915,
    radiusMeters: 10000,
    page: {
      page: pageNumber,
      size: 20,
      totalElements: kitchens.length,
      totalPages: 1,
      hasNext: false,
    },
    kitchens,
  };
}

describe('P35 chef discovery presentation', () => {
  it('flattens paged kitchens without duplicating the same kitchen id', () => {
    expect(flattenNearbyKitchenPages([page(0, [kitchen]), page(1, [kitchen])])).toEqual([
      kitchen,
    ]);
  });

  it('filters only kitchen-facing fields and does not use display name', () => {
    expect(filterLoadedNearbyKitchens([kitchen], 'andhra')).toEqual([kitchen]);
    expect(filterLoadedNearbyKitchens([kitchen], 'madhapur')).toEqual([kitchen]);
    expect(filterLoadedNearbyKitchens([kitchen], 'lakshmi kitchen')).toEqual([]);
    expect(filterLoadedNearbyKitchens([kitchen], 'biryani')).toEqual([]);
  });

  it('formats authoritative kitchen-facing fields', () => {
    expect(formatKitchenDistance(850)).toBe('850 m away');
    expect(formatKitchenDistance(1450)).toBe('1.4 km away');
    expect(formatKitchenLocation(kitchen)).toBe('Madhapur, Hyderabad, Telangana');
    expect(getKitchenInitials(kitchen)).toBe('LH');
  });

  it('summarizes photos, prep time and cheapest price per kitchen', () => {
    const otherKitchenId = '22222222-2222-4222-8222-222222222222';
    const dish = (overrides: Partial<NearbyDish>): NearbyDish => ({
      id: '33333333-3333-4333-8333-333333333333',
      kitchenId: kitchen.id,
      kitchenName: kitchen.kitchenName,
      kitchenDisplayName: null,
      areaName: null,
      city: null,
      state: null,
      kitchenLatitude: null,
      kitchenLongitude: null,
      distanceMeters: 0,
      itemName: 'Pesarattu',
      description: null,
      category: 'Breakfast',
      foodType: 'VEG',
      price: 120,
      currency: 'INR',
      servesCount: null,
      preparationTimeMinutes: null,
      spiceLevel: null,
      unitPackageWeightGrams: null,
      thermoboxRequired: null,
      primaryImageUrl: null,
      ...overrides,
    });

    const summaries = summarizeKitchenDishes([
      dish({price: 150, preparationTimeMinutes: 40, primaryImageUrl: 'https://img/a.jpg'}),
      dish({price: 90, preparationTimeMinutes: 25, primaryImageUrl: ' https://img/a.jpg '}),
      dish({price: 110, primaryImageUrl: 'https://img/b.jpg'}),
      dish({kitchenId: otherKitchenId, price: 80, preparationTimeMinutes: 30}),
    ]);

    expect(summaries.get(kitchen.id)).toEqual({
      imageUrls: ['https://img/a.jpg', 'https://img/b.jpg'],
      preparationTimeLabel: '25–40 min',
      startingPriceLabel: '₹90',
    });
    expect(summaries.get(otherKitchenId)).toEqual({
      imageUrls: [],
      preparationTimeLabel: '30 min',
      startingPriceLabel: '₹80',
    });
  });

  it('leads the kitchen card with https kitchen photos, then dish photos, without duplicates', () => {
    const kitchen1 = 'https://media.craves.test/kitchens/k/kitchen/1.jpg';
    const kitchen2 = 'https://media.craves.test/kitchens/k/kitchen/2.jpg';
    const dish = 'https://media.craves.test/dishes/d.jpg';

    expect(kitchenCardImageUrls([kitchen1, 'http://insecure.test/x.jpg', kitchen2], [dish, kitchen1])).toEqual([
      kitchen1,
      kitchen2,
      dish,
    ]);
    expect(kitchenCardImageUrls(undefined, [dish])).toEqual([dish]);
    expect(kitchenCardImageUrls(null, [])).toEqual([]);
  });
});

describe('Home kitchen cards', () => {
  const photo = (name: string) => `https://media.craves.test/${name}.jpg`;
  const near = (id: string, extra: Partial<NearbyKitchen> = {}): NearbyKitchen => ({...kitchen, id, kitchenName: id, ...extra});
  const dish = (kitchenId: string, price: number, minutes = 20) =>
    ({kitchenId, price, currency: 'INR', preparationTimeMinutes: minutes, primaryImageUrl: photo(`${kitchenId}-${price}`)}) as unknown as NearbyDish;
  const names = (cards: {kitchenName: string}[]) => cards.map(card => card.kitchenName);

  it('puts live kitchens first and keeps the server order inside each group', () => {
    const cards = buildHomeKitchenCards(
      [near('closed', {availableNow: false}), near('a', {availableNow: true}), near('b')],
      [],
    );
    expect(names(cards)).toEqual(['a', 'b', 'closed']);
    expect(cards.map(card => card.live)).toEqual([true, true, false]);
  });

  it('shows the kitchen photo, and a dish photo only when the kitchen has none', () => {
    const [own, dishOnly, closed, none] = buildHomeKitchenCards(
      [
        near('own', {kitchenPhotoUrls: [photo('kitchen'), photo('second')]}),
        near('dishOnly'),
        near('closed', {availableNow: false, dishPhotoUrls: [photo('from-server')]}),
        near('none', {availableNow: false}),
      ],
      [dish('own', 90), dish('dishOnly', 80)],
    );
    expect(own.imageUrl).toBe(photo('kitchen'));
    expect(dishOnly.imageUrl).toBe(photo('dishOnly-80'));
    expect(closed.imageUrl).toBe(photo('from-server'));
    expect(none.imageUrl).toBeNull();
  });

  it('gives price and time to live kitchens only', () => {
    const cards = buildHomeKitchenCards(
      [near('live'), near('paused', {availableNow: false})],
      [dish('live', 120, 15), dish('live', 90, 25), dish('paused', 50)],
    );
    expect(cards[0]).toMatchObject({startingPriceLabel: 'Starts from ₹90', preparationTimeLabel: '15–25 min'});
    expect(cards[1]).toMatchObject({startingPriceLabel: null, preparationTimeLabel: null});
  });

  it('follows the dish order for price and time sorts, live kitchens still first', () => {
    const cards = buildHomeKitchenCards(
      [near('dear'), near('cheap'), near('off', {availableNow: false}), near('noDish')],
      [dish('off', 10), dish('cheap', 50), dish('dear', 200), dish('cheap', 300)],
      {orderByDishes: true},
    );
    expect(names(cards)).toEqual(['cheap', 'dear', 'noDish', 'off']);
  });

  it('keeps only kitchens with a matching dish when only the dishes know the filter', () => {
    const cards = buildHomeKitchenCards([near('a'), near('b')], [dish('b', 50)], {onlyWithDishes: true});
    expect(names(cards)).toEqual(['b']);
  });
});
