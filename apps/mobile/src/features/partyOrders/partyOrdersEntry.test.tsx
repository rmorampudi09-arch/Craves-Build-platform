import React from 'react';
import {Alert} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {AppApiError} from '../../core/http/apiError';
import {ChefPartyRequestsRow} from './ChefPartyRequestsRow';
import {PartyOrdersFlow} from './PartyOrdersFlow';
import {partyOrdersApi} from './partyOrdersApi';

const mockNavigate = jest.fn();
let mockLocation: unknown = null;
let mockOn = true;
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: mockNavigate}),
  useFocusEffect: (effect: () => void) => jest.requireActual<typeof import('react')>('react').useEffect(effect, [effect]),
}));
jest.mock('../../app/store/hooks', () => ({useAppSelector: (pick: (state: unknown) => unknown) => pick({customerShell: {selectedLocation: mockLocation}})}));
jest.mock('../../core/advanced/advancedFeatures', () => ({useAdvancedFeature: () => mockOn}));
jest.mock('./partyOrdersApi', () => ({
  partyOrdersApi: {checkout: jest.fn(), chefRequests: jest.fn()},
  partyState: () => ({label: '', tone: 'warning'}),
}));
jest.mock('./PartyOrders', () => ({PartyOrdersModal: () => null}));
jest.mock('./ChefPartyOrders', () => ({ChefPartyOrdersModal: () => null}));
jest.mock('./pageParts', () => {
  const {useCallback, useEffect, useState} = jest.requireActual<typeof import('react')>('react');
  return {
    failureText: (failure: Error) => failure.message,
    useLoad: (load: () => Promise<unknown>) => {
      const [data, setData] = useState<unknown>(undefined);
      const reload = useCallback(() => {
        load().then(setData, () => undefined);
      }, [load]);
      useEffect(reload, [reload]);
      return {data, reload};
    },
  };
});

const REQUEST = {id: 'request-1'};
const HOME = {kind: 'SAVED_ADDRESS', addressId: 'address-1', displayName: 'Home · Vasanth Nagar'};
const checkout = partyOrdersApi.checkout as jest.Mock;
const chefRequests = partyOrdersApi.chefRequests as jest.Mock;

describe('party order entries', () => {
  const onClose = jest.fn();
  let alert: jest.SpyInstance;
  beforeEach(() => {
    jest.clearAllMocks();
    mockLocation = HOME;
    mockOn = true;
    alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  });
  const pay = async () => {
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<PartyOrdersFlow onClose={onClose} />);
    });
    act(() => tree.root.findAll(node => typeof node.props.onPay === 'function')[0]!.props.onPay(REQUEST));
  };
  const confirm = () => act(async () => alert.mock.calls[0][2][1].onPress());

  it('places the order at the confirmed address and opens it for payment', async () => {
    checkout.mockResolvedValue({orders: [{orderId: 'order-1'}]});
    await pay();
    expect(checkout).not.toHaveBeenCalled();
    expect(alert.mock.calls[0][1]).toContain('Home · Vasanth Nagar');
    await confirm();
    expect(checkout).toHaveBeenCalledWith('request-1', 'address-1');
    expect(onClose).toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith('CustomerOrderDetail', {orderId: 'order-1'});
  });

  it('keeps the page open and says why when the order is refused', async () => {
    checkout.mockRejectedValue(new AppApiError('OUTSIDE_AREA', 'This address is too far.'));
    await pay();
    await confirm();
    expect(alert).toHaveBeenLastCalledWith('Order not placed', 'This address is too far.');
    expect(onClose).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('asks for a saved address before anything is placed', async () => {
    mockLocation = {...HOME, kind: 'LIVE_GPS'};
    await pay();
    expect(alert).toHaveBeenCalledWith('Where is the party?', expect.any(String));
  });

  it("shows the chef's row only when it is useful", async () => {
    const draw = async (onlyWaiting: boolean) => {
      let tree!: renderer.ReactTestRenderer;
      await act(async () => {
        tree = renderer.create(<ChefPartyRequestsRow onlyWaiting={onlyWaiting} />);
      });
      return JSON.stringify(tree.toJSON()) ?? '';
    };
    chefRequests.mockResolvedValue([{status: 'ACCEPTED'}]);
    expect(await draw(true)).toBe('null');
    expect(await draw(false)).toContain('Party requests');
    chefRequests.mockResolvedValue([{status: 'REQUESTED'}]);
    expect(await draw(true)).toContain('1 to price');
    mockOn = false;
    expect(await draw(false)).toBe('null');
  });
});
