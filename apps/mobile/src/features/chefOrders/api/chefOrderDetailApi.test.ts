import {httpClient} from '../../../core/http/httpClient';
import {
  chefOrderDetailApi,
  parseChefOrderDetail,
} from './chefOrderDetailApi';

const ORDER_ID = '11111111-1111-4111-8111-111111111111';
const CHECKOUT_ID = '22222222-2222-4222-8222-222222222222';
const KITCHEN_ID = '33333333-3333-4333-8333-333333333333';
const ITEM_ID = '44444444-4444-4444-8444-444444444444';
const MENU_ITEM_ID = '55555555-5555-4555-8555-555555555555';
const ADDRESS_ID = '66666666-6666-4666-8666-666666666666';

function order(overrides: Record<string, unknown> = {}) {
  return {
    id: ORDER_ID,
    checkoutId: CHECKOUT_ID,
    customerIdentityId: '77777777-7777-4777-8777-777777777777',
    kitchenId: KITCHEN_ID,
    kitchenName: 'Meena’s Kitchen',
    status: 'CHEF_ACCEPTANCE_PENDING',
    currency: 'inr',
    foodSubtotal: 320,
    platformFee: 10,
    taxAmount: 16,
    deliveryFee: 25,
    grandTotal: 371,
    chefResponseNote: null,
    prepTimeMinutes: null,
    deliveryAddress: {
      sourceAddressId: ADDRESS_ID,
      recipientName: 'Customer',
      contactPhoneNumber: '+919999999999',
      addressLine1: '12 Sample Road',
      addressLine2: null,
      landmark: 'Near Park',
      areaName: 'Indiranagar',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560038',
      latitude: 12.9716,
      longitude: 77.6412,
    },
    items: [
      {
        id: ITEM_ID,
        menuItemId: MENU_ITEM_ID,
        itemName: 'Home-style meal',
        category: 'MEALS',
        foodType: 'VEG',
        unitPrice: 160,
        quantity: 2,
        lineTotal: 320,
      },
    ],
    createdAt: '2026-08-09T08:00:00Z',
    updatedAt: '2026-08-09T08:05:00Z',
    ...overrides,
  };
}

describe('chefOrderDetailApi contract', () => {
  it('detailCarriesChefAcceptance', () => {
    const parsed = parseChefOrderDetail(
      order({chefAcceptance: {requestedAt: '2026-12-01T10:00:00Z', expiresAt: '2026-12-01T10:05:30Z', serverTime: '2026-12-01T10:00:28Z'}}),
    );
    expect(parsed?.chefAcceptance).toMatchObject({expiresAt: '2026-12-01T10:05:30Z', rejectionCode: null});
  });

  it('malformedChefAcceptanceIsLeftOut', () => {
    const parsed = parseChefOrderDetail(order({chefAcceptance: 42}));
    expect(parsed).not.toBeNull();
    expect(parsed).not.toHaveProperty('chefAcceptance');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('parses the exact Chef OrderResponse detail fields used by mobile', () => {
    expect(parseChefOrderDetail(order())).toEqual(
      expect.objectContaining({
        id: ORDER_ID,
        checkoutId: CHECKOUT_ID,
        kitchenId: KITCHEN_ID,
        status: 'CHEF_ACCEPTANCE_PENDING',
        currency: 'INR',
        grandTotal: 371,
        deliveryAddress: expect.objectContaining({
          sourceAddressId: ADDRESS_ID,
          latitude: 12.9716,
          longitude: 77.6412,
        }),
        items: [
          expect.objectContaining({
            id: ITEM_ID,
            menuItemId: MENU_ITEM_ID,
            quantity: 2,
          }),
        ],
      }),
    );
  });

  it('accepts a meal-plan order, which has no checkout, with the checkout absent or null', () => {
    const withoutCheckout: Record<string, unknown> = order();
    delete withoutCheckout.checkoutId;
    expect(parseChefOrderDetail(withoutCheckout)).toEqual(expect.objectContaining({id: ORDER_ID, checkoutId: null}));
    expect(parseChefOrderDetail(order({checkoutId: null}))).toEqual(expect.objectContaining({id: ORDER_ID, checkoutId: null}));
    expect(parseChefOrderDetail(order())).toEqual(expect.objectContaining({checkoutId: CHECKOUT_ID}));
  });

  it('still rejects a checkout that is present but is not an id', () => {
    expect(parseChefOrderDetail(order({checkoutId: 'not-an-id'}))).toBeNull();
    expect(parseChefOrderDetail(order({checkoutId: 42}))).toBeNull();
  });

  it('accepts legacy orders whose delivery snapshot is absent', () => {
    expect(parseChefOrderDetail(order({deliveryAddress: null}))).toEqual(
      expect.objectContaining({deliveryAddress: null}),
    );
  });

  it('fails closed on unsupported status or malformed delivery coordinates', () => {
    expect(parseChefOrderDetail(order({status: 'NEW'}))).toBeNull();
    expect(
      parseChefOrderDetail(
        order({
          deliveryAddress: {
            ...order().deliveryAddress,
            latitude: 120,
          },
        }),
      ),
    ).toBeNull();
  });

  it('uses the exact Chef order-detail read route', async () => {
    const get = jest.spyOn(httpClient, 'get').mockResolvedValue(order());

    await expect(chefOrderDetailApi.getOrder(ORDER_ID)).resolves.toEqual(
      expect.objectContaining({id: ORDER_ID}),
    );

    expect(get).toHaveBeenCalledWith(`/api/v1/chef/orders/${ORDER_ID}`, {
      signal: undefined,
      dedupeKey: `chef-order-detail:${ORDER_ID}`,
    });
  });

  it('uses the exact accept request and forwards the stable idempotency key', async () => {
    const post = jest
      .spyOn(httpClient, 'post')
      .mockResolvedValue(order({status: 'CHEF_ACCEPTED', prepTimeMinutes: 35}));
    const request = {prepTimeMinutes: 35, note: 'Order confirmed'};

    await chefOrderDetailApi.acceptOrder(ORDER_ID, request, 'accept-key-1');

    expect(post).toHaveBeenCalledWith(
      `/api/v1/chef/orders/${ORDER_ID}/accept`,
      request,
      {
        signal: undefined,
        headers: {'Idempotency-Key': 'accept-key-1'},
      },
    );
  });

  it('uses the exact reject request and rejects invalid order identifiers locally', async () => {
    const post = jest
      .spyOn(httpClient, 'post')
      .mockResolvedValue(order({status: 'CHEF_REJECTED'}));
    const request = {reason: 'Unable to prepare this order'};

    await chefOrderDetailApi.rejectOrder(ORDER_ID, request, 'reject-key-1');

    expect(post).toHaveBeenCalledWith(
      `/api/v1/chef/orders/${ORDER_ID}/reject`,
      request,
      {
        signal: undefined,
        headers: {'Idempotency-Key': 'reject-key-1'},
      },
    );
    await expect(
      chefOrderDetailApi.getOrder('not-an-order-id'),
    ).rejects.toThrow('Chef order ID must be a UUID.');
  });

  it('uses the exact ready-for-pickup route without inventing unsupported request fields or headers', async () => {
    const post = jest
      .spyOn(httpClient, 'post')
      .mockResolvedValue(order({status: 'READY_FOR_PICKUP', prepTimeMinutes: 35}));

    await expect(chefOrderDetailApi.markReadyForPickup(ORDER_ID)).resolves.toEqual(
      expect.objectContaining({status: 'READY_FOR_PICKUP'}),
    );

    expect(post).toHaveBeenCalledWith(
      `/api/v1/chef/orders/${ORDER_ID}/ready-for-pickup`,
      undefined,
      {signal: undefined},
    );
  });
  it('reads the picked choices and the customer’s note', () => {
    const {items} = order();
    const chosen = parseChefOrderDetail(order({chefNote: 'Less salt', items: [{...items[0], chosenOptions: [{group: 'Size', choice: 'Full'}]}]}));
    expect(chosen).toMatchObject({customerNote: 'Less salt', items: [{choicesText: 'Size: Full'}]});
    const odd = parseChefOrderDetail(order({chefNote: 7, items: [{...items[0], chosenOptions: {}}]}));
    expect(odd?.id).toBe(ORDER_ID);
    expect(odd).not.toHaveProperty('customerNote');
    expect(odd?.items[0]).not.toHaveProperty('choicesText');
  });
  it('keeps the optional fields the server adds (deadline, note, history, courier, hand-over) and leaves them out otherwise', () => {
    const plain = parseChefOrderDetail(order());
    for (const key of ['chefAcceptanceExpiresAt', 'customerNote', 'statusHistory', 'deliveryPartner', 'chefHandedOverAt']) {
      expect(plain).not.toHaveProperty(key);
    }
    expect(
      parseChefOrderDetail(
        order({
          chefAcceptanceExpiresAt: '2026-08-09T08:05:00Z',
          customerNote: 'Less spicy please',
          deliveryPartner: {name: 'Suresh', phone: null, photoUrl: null, pickupEtaAt: null},
          chefHandedOverAt: null,
          statusHistory: [
            {status: 'CHEF_ACCEPTANCE_PENDING', at: '2026-08-09T08:00:00Z'},
            {status: 'NOT_A_STATUS', at: '2026-08-09T08:01:00Z'},
            {status: 'CHEF_ACCEPTED', at: 'yesterday'},
            {status: 'CHEF_ACCEPTED', at: '2026-08-09T08:02:00Z'},
          ],
        }),
      ),
    ).toMatchObject({
      chefAcceptanceExpiresAt: '2026-08-09T08:05:00Z',
      customerNote: 'Less spicy please',
      deliveryPartner: {name: 'Suresh'},
      chefHandedOverAt: null,
      statusHistory: [
        {status: 'CHEF_ACCEPTANCE_PENDING', at: '2026-08-09T08:00:00Z'},
        {status: 'CHEF_ACCEPTED', at: '2026-08-09T08:02:00Z'},
      ],
    });
  });

  it('posts the hand-over to its own route with no body', async () => {
    const post = jest
      .spyOn(httpClient, 'post')
      .mockResolvedValue(order({status: 'READY_FOR_PICKUP', chefHandedOverAt: '2026-08-09T08:30:00Z'}));

    await expect(chefOrderDetailApi.handedOver(ORDER_ID)).resolves.toMatchObject({
      chefHandedOverAt: '2026-08-09T08:30:00Z',
    });
    expect(post).toHaveBeenCalledWith(`/api/v1/chef/orders/${ORDER_ID}/handed-over`, undefined, {signal: undefined});
    await expect(chefOrderDetailApi.handedOver('nope')).rejects.toThrow('Chef order ID must be a UUID.');
  });
});
