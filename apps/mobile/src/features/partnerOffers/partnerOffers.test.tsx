import React from 'react';
import {Linking, Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {AppApiError} from '../../core/http/apiError';
import {apiClient} from '../../core/http/apiClient';
import {PartnerOffersCard} from './PartnerOffersCard';
import {parsePartnerOffer, safePartnerLink} from './partnerOffersApi';

jest.mock('../../core/http/apiClient', () => ({apiClient: {get: jest.fn(), post: jest.fn()}}));
jest.mock('react-native-safe-area-context', () => ({useSafeAreaInsets: () => ({top: 0, right: 0, bottom: 0, left: 0})}));
jest.mock('expo-clipboard', () => ({setStringAsync: jest.fn(() => Promise.resolve(true))}));

const ORDER = '11111111-1111-4111-8111-111111111101';
const NEW = '11111111-1111-4111-8111-111111111201';
const OLD = '11111111-1111-4111-8111-111111111202';
const BASE = '/api/v1/advanced/partner-offers';
const api = apiClient as unknown as Record<'get' | 'post', jest.Mock>;

const offer = {id: NEW, partnerName: 'FreshMart', title: 'Money off groceries', description: 'Delivered fast.', terms: 'New customers only', endsAt: '2026-11-30T12:00:00Z', hasCode: true, claimed: false};
const claimedOffer = {...offer, id: OLD, partnerName: 'CineHouse', title: 'Movie ticket', claimed: true};
const claim = {offerId: OLD, partnerName: 'CineHouse', title: 'Movie ticket', terms: '', linkUrl: 'https://cine.example/craves', code: 'MOVIE-1'};

let tree: renderer.ReactTestRenderer;
const lines = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));
const mount = async () => {
  await act(async () => {
    tree = renderer.create(<PartnerOffersCard orderId={ORDER} />);
  });
};
const press = async (match: (props: Record<string, unknown>) => boolean) => {
  await act(async () => {
    tree.root.findAll(node => typeof node.props.onPress === 'function' && match(node.props))[0]!.props.onPress();
  });
};

describe('partner offers', () => {
  beforeEach(() => jest.clearAllMocks());

  it('opens only plain https links and drops an offer it cannot read', () => {
    expect(safePartnerLink('https://cine.example/craves?x=1')).toBe('https://cine.example/craves?x=1');
    for (const link of ['http://cine.example', 'https://craves.in@evil.example/', 'javascript:alert(1)', 'https://', null]) {
      expect(safePartnerLink(link)).toBeNull();
    }
    expect(parsePartnerOffer({...offer, endsAt: 'soon'})).toBeNull();
  });

  it('claims a code, shows it with the partner link, and shows codes claimed before', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    api.get.mockImplementation((url: string) => Promise.resolve({data: url === `${BASE}/claims` ? [claim] : [offer, claimedOffer]}));
    await mount();
    expect(lines()).toEqual(expect.arrayContaining(['Offers from Craves partners', 'FreshMart', 'Ends 30 Nov', 'Get code', 'MOVIE-1', 'Claimed']));

    api.post.mockResolvedValue({data: {...claim, offerId: NEW, code: 'FRESH-9', linkUrl: 'http://not-safe.example'}});
    await press(props => props.label === 'Get code');
    expect(api.post).toHaveBeenCalledWith(`${BASE}/orders/${ORDER}/claims`, {offerId: NEW});
    expect(lines()).toEqual(expect.arrayContaining(['FRESH-9', 'Open CineHouse']));
    expect(lines()).not.toContain('Open FreshMart');

    await press(props => props.accessibilityRole === 'link');
    expect(open).toHaveBeenCalledWith('https://cine.example/craves');
  });

  it('says why an offer cannot be claimed, and shows nothing when offers cannot be read', async () => {
    api.get.mockResolvedValue({data: [offer]});
    api.post.mockRejectedValue(new AppApiError('OFFER_SOLD_OUT', 'x', 409, undefined, false, false, [], undefined, 'This offer has been fully claimed'));
    await mount();
    await press(props => props.label === 'Get code');
    expect(lines()).toContain('This offer has been fully claimed');

    api.get.mockRejectedValue(new Error('offline'));
    await mount();
    expect(tree.toJSON()).toBeNull();
  });
});
