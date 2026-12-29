import {httpClient} from '../../core/http/httpClient';
import {
  LEGACY_NEARBY_CHEF_DISCOVERY_PATH,
  NEARBY_CHEF_DISCOVERY_PATH,
  nearbyChefDiscoveryApi,
  normalizeNearbyKitchenPageRequest,
} from './api/nearbyChefDiscoveryApi';

jest.mock('../../core/http/httpClient', () => ({
  httpClient: {
    get: jest.fn(),
  },
}));

const getMock = httpClient.get as jest.Mock;

const response = {
  latitude: 17.4483,
  longitude: 78.3915,
  radiusMeters: 10000,
  page: {
    page: 0,
    size: 20,
    totalElements: 1,
    totalPages: 1,
    hasNext: false,
  },
  kitchens: [
    {
      id: '22222222-2222-4222-8222-222222222222',
      kitchenName: 'Kitchen One',
      displayName: 'Kitchen One',
      description: 'Fresh home-style meals',
      areaName: 'Madhapur',
      city: 'Hyderabad',
      state: 'Telangana',
      latitude: null,
      longitude: null,
      distanceMeters: 320,
      activeMenuItemCount: 6,
    },
  ],
};

const request = {
  latitude: 17.4483,
  longitude: 78.3915,
  radiusMeters: 10000,
  page: 0,
  size: 20,
};

describe('P34 nearby chef discovery API', () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('accepts the live production contract where stored kitchen coordinates can be null', async () => {
    getMock.mockResolvedValueOnce(response);

    const result = await nearbyChefDiscoveryApi.listNearbyKitchens(request);

    expect(getMock).toHaveBeenCalledWith(NEARBY_CHEF_DISCOVERY_PATH, {
      params: {
        ...request,
        query: null,
        category: null,
        foodType: null,
        minPrice: null,
        maxPrice: null,
        maxPreparationTimeMinutes: null,
        spiceLevel: null,
        sort: 'DISTANCE_ASC',
        includeOffline: true,
      },
      signal: undefined,
      dedupeKey:
        'nearby-chef-discovery:17.4483:78.3915:10000:0:20::::::::DISTANCE_ASC',
    });
    expect(result.kitchens[0].latitude).toBeNull();
    expect(result.kitchens[0].longitude).toBeNull();
  });

  it('rejects requests outside the backend discovery bounds before transport', () => {
    expect(() =>
      normalizeNearbyKitchenPageRequest({
        ...request,
        longitude: 181,
      }),
    ).toThrow('longitude must be between -180 and 180.');
  });

  it('validates the exact kitchen summary shape without inventing guide-only fields', async () => {
    getMock.mockResolvedValueOnce(response);

    const result = await nearbyChefDiscoveryApi.listNearbyKitchens(request);

    expect(result.kitchens[0]).toEqual(response.kitchens[0]);
    expect(result.kitchens[0]).not.toHaveProperty('rating');
    expect(result.kitchens[0]).not.toHaveProperty('deliveryEtaMinutes');
    expect(result.kitchens[0]).not.toHaveProperty('isFavorite');
  });

  it('keeps who is offline and the dish photos, and still reads a server that sends neither', async () => {
    const dishPhotoUrls = ['https://media.craves.test/dishes/1.jpg'];
    getMock.mockResolvedValueOnce({
      ...response,
      kitchens: [{...response.kitchens[0], availableNow: false, dishPhotoUrls}],
    });
    const [offline] = (await nearbyChefDiscoveryApi.listNearbyKitchens(request)).kitchens;
    expect(offline).toMatchObject({availableNow: false, dishPhotoUrls});

    getMock.mockResolvedValueOnce(response);
    const [older] = (await nearbyChefDiscoveryApi.listNearbyKitchens(request)).kitchens;
    expect(older.availableNow).toBeUndefined();
  });

  it('keeps the chef picture on a kitchen, and still parses one without it', async () => {
    const face = 'https://media.craves.test/public/chef-avatars/chef-avatar-04.jpg';
    getMock.mockResolvedValueOnce({
      ...response,
      page: {...response.page, totalElements: 2},
      kitchens: [
        {...response.kitchens[0], chefPhotoUrl: face},
        {...response.kitchens[0], id: '33333333-3333-4333-8333-333333333333', chefPhotoUrl: null},
      ],
    });

    const result = await nearbyChefDiscoveryApi.listNearbyKitchens(request);

    expect(result.kitchens.map(kitchen => kitchen.chefPhotoUrl)).toEqual([face, null]);
    getMock.mockResolvedValueOnce(response);
    const older = await nearbyChefDiscoveryApi.listNearbyKitchens(request);
    expect(older.kitchens[0].chefPhotoUrl).toBeUndefined();
  });

  it('keeps the kitchen photos the server sends, nearby and from the public catalog fallback', async () => {
    const photo = 'https://media.craves.test/public/kitchens/k/kitchen/registration-1.jpg';
    getMock.mockResolvedValueOnce({...response, kitchens: [{...response.kitchens[0], kitchenPhotoUrls: [photo]}]});
    expect((await nearbyChefDiscoveryApi.listNearbyKitchens(request)).kitchens[0].kitchenPhotoUrls).toEqual([photo]);

    getMock.mockRejectedValueOnce(new Error('discovery unavailable')).mockResolvedValueOnce({
      kitchens: [{
        id: '22222222-2222-4222-8222-222222222222', kitchenName: 'Kitchen One', displayName: null, description: null,
        areaName: null, city: null, latitude: null, longitude: null, distanceKm: 0.32, activeMenuItemCount: 6,
        kitchenPhotoUrls: [photo],
      }],
    });
    expect((await nearbyChefDiscoveryApi.listNearbyKitchens(request)).kitchens[0].kitchenPhotoUrls).toEqual([photo]);
  });

  it('keeps the chef picture from the public catalog fallback too', async () => {
    const face = 'https://media.craves.test/public/chef-avatars/chef-avatar-04.jpg';
    getMock.mockRejectedValueOnce(new Error('discovery unavailable')).mockResolvedValueOnce({
      kitchens: [
        {
          id: '22222222-2222-4222-8222-222222222222',
          kitchenName: 'Kitchen One',
          displayName: null,
          description: null,
          areaName: null,
          city: null,
          latitude: null,
          longitude: null,
          distanceKm: 0.32,
          activeMenuItemCount: 6,
          chefPhotoUrl: face,
        },
      ],
    });

    const result = await nearbyChefDiscoveryApi.listNearbyKitchens(request);

    expect(result.kitchens[0].chefPhotoUrl).toBe(face);
  });

  it('uses the public catalog fallback when nearby discovery is unavailable', async () => {
    getMock
      .mockRejectedValueOnce(new Error('discovery unavailable'))
      .mockResolvedValueOnce({
        kitchens: [
          {
            id: '22222222-2222-4222-8222-222222222222',
            kitchenName: 'Kitchen One',
            displayName: 'Kitchen One',
            description: 'Fresh home-style meals',
            areaName: 'Madhapur',
            city: 'Hyderabad',
            latitude: null,
            longitude: null,
            distanceKm: 0.32,
            activeMenuItemCount: 6,
          },
        ],
      });

    const result = await nearbyChefDiscoveryApi.listNearbyKitchens(request);

    expect(getMock).toHaveBeenNthCalledWith(2, LEGACY_NEARBY_CHEF_DISCOVERY_PATH, {
      params: {
        latitude: request.latitude,
        longitude: request.longitude,
        radiusKm: 10,
      },
      signal: undefined,
      dedupeKey: 'nearby-chef-discovery-fallback:17.4483:78.3915:10000',
    });
    expect(result.kitchens[0]).toEqual(
      expect.objectContaining({
        latitude: null,
        longitude: null,
        distanceMeters: 320,
      }),
    );
  });

  it('rejects a response whose location or pagination context differs from the request', async () => {
    getMock.mockResolvedValueOnce({
      ...response,
      radiusMeters: 5000,
    });

    await expect(nearbyChefDiscoveryApi.listNearbyKitchens(request)).rejects.toThrow(
      'Nearby kitchen response context does not match the request.',
    );
  });
});
