import React from 'react';
import {Alert, Text, TextInput} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {AppApiError} from '../../core/http/apiError';
import {apiClient} from '../../core/http/apiClient';
import {TeamMealsModal} from './TeamMeals';
import {codeIn, inviteOpen, parseTeamInvite, parseTeamMembership, paysNow, paysText, shiftMonth} from './teamMealsApi';

jest.mock('../../core/http/apiClient', () => ({apiClient: {get: jest.fn(), post: jest.fn(), delete: jest.fn()}}));
jest.mock('react-native-safe-area-context', () => ({useSafeAreaInsets: () => ({top: 0, right: 0, bottom: 0, left: 0})}));
jest.mock('expo-clipboard', () => ({setStringAsync: jest.fn(() => Promise.resolve(true))}));

const BASE = '/api/v1/advanced/corporate-meals';
const CODE = 'aB3-_dEfGhIjKlMnOpQrStUvWxYz0123456789aBcDe';
const api = apiClient as unknown as Record<'get' | 'post' | 'delete', jest.Mock>;
const allowance = {sharePercent: 50, maxPerMealPaise: 15000, mealsPerDay: 1, mealDays: ['FRIDAY', 'MONDAY', 'TUESDAY', 'THURSDAY', 'WEDNESDAY'], windowStart: '12:00:00', windowEnd: '15:00:00', memberMonthlyCapPaise: 300000};
const member = {companyId: 'c', companyName: 'Acme Labs', role: 'MEMBER', displayName: 'Asha', allowance, payingNow: true, mealsLeftToday: 1, monthLeftPaise: 240000};
const company = {id: 'c', name: 'Acme Labs', seatLimit: 25, members: 18, status: 'ACTIVE', month: '2026-11', monthCommittedPaise: 1};
const invite = {id: 'i1', code: null, maxUses: 10, uses: 3, expiresAt: '2099-11-30T12:00:00Z', revoked: false};

let tree: renderer.ReactTestRenderer;
const lines = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));
const labelled = (label: string) =>
  tree.root.findAll(node => (node.props.accessibilityLabel ?? node.props.label) === label && typeof node.props.onPress === 'function')[0];
const press = async (label: string) => {
  await act(async () => {
    labelled(label)!.props.onPress();
  });
};
const type = (label: string, value: string) =>
  act(() => tree.root.findAllByType(TextInput).find(input => input.props.accessibilityLabel === label)!.props.onChangeText(value));
const mount = async () => {
  await act(async () => {
    tree = renderer.create(<TeamMealsModal onClose={jest.fn()} visible />);
  });
};

describe('team meals', () => {
  beforeEach(() => jest.clearAllMocks());
  afterEach(() => tree && act(() => tree.unmount()));

  it('says what the company pays, when, and until when', () => {
    const parsed = parseTeamMembership(member)!;
    expect(paysText('Acme Labs', parsed.allowance!)).toBe('Acme Labs pays 50% of each meal, up to ₹150, on weekdays 12:00 to 3:00 pm.');
    expect(paysText('Acme Labs', {...parsed.allowance!, sharePercent: 100, mealDays: [0, 2, 5], windowStart: '11:00:00'})).toBe(
      'Acme Labs pays for each meal, up to ₹150, on Mon, Wed and Sat 11:00 am to 3:00 pm.',
    );
    expect([paysNow(parsed), paysNow({...parsed, mealsLeftToday: 0}), paysNow({...parsed, monthLeftPaise: 0})]).toEqual([true, false, false]);
    expect(parseTeamMembership({...member, allowance: {sharePercent: 50}})).toBeNull();
    expect(parseTeamMembership({...member, allowance: null, monthLeftPaise: null})?.allowance).toBeNull();
    expect([shiftMonth('2026-01', -1), shiftMonth('2026-12', 1), shiftMonth('2026-11', -1)]).toEqual(['2025-12', '2027-01', '2026-10']);
    expect(codeIn(`Join Acme and paste this code: ${CODE}`)).toBe(CODE);
    expect(codeIn(CODE.slice(1))).toBeNull();
    const parsedInvite = parseTeamInvite(invite)!;
    expect([inviteOpen(parsedInvite), inviteOpen({...parsedInvite, uses: 10}), inviteOpen({...parsedInvite, revoked: true})]).toEqual([true, false, false]);
  });

  it('joins with a code, shows what is left, and leaves only after a yes', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    api.get.mockRejectedValue(new AppApiError('NOT_IN_A_COMPANY', 'x', 404));
    api.post.mockResolvedValue({data: member});
    api.delete.mockResolvedValue({data: ''});
    await mount();
    type('Your name', 'Asha');
    type('Code from your company', ` ${CODE}\n`);
    await press('Join');
    expect(api.post).toHaveBeenCalledWith(`${BASE}/join`, {code: CODE, displayName: 'Asha'});
    expect(lines()).toEqual(expect.arrayContaining(['Acme Labs', 'Meal left today', '₹2,400', 'Left this month', 'Paying now']));
    expect(lines()).not.toContain('Manage the team');

    await press('Leave Acme Labs');
    expect(api.delete).not.toHaveBeenCalled();
    await act(async () => {
      (alert.mock.calls[0]![2] as {onPress?: () => void}[])[1]!.onPress!();
    });
    expect(api.delete).toHaveBeenCalledWith(`${BASE}/me`);
    expect(labelled('Join')).toBeDefined();
  });

  it('gives a manager the codes, the seats and the month’s statement', async () => {
    api.get.mockImplementation((url: string, config?: {params?: {month?: string}}) => {
      if (url.endsWith('/me')) return Promise.resolve({data: {...member, role: 'MANAGER'}});
      if (url.endsWith('/manager/company')) return Promise.resolve({data: company});
      if (url.endsWith('/manager/invites')) return Promise.resolve({data: [invite, {...invite, id: 'i2', revoked: true}]});
      return Promise.resolve({
        data: {month: config?.params?.month, dueDate: '2026-12-15', meals: 12, teamMeals: 1, subtotalPaise: 360000, companySharePaise: 180000,
          people: [{personId: 'p', displayName: 'Asha', meals: 12, teamMeals: 1, companySharePaise: 180000}]},
      });
    });
    await mount();
    expect(labelled('Members, 18 of 25 seats')).toBeDefined();
    expect(lines()).not.toContain('Order a team meal');

    await press('Monthly statement, November');
    expect(lines()).toEqual(expect.arrayContaining(['November 2026', '₹1,800', '12 meals · 1 team meal', '15 Dec']));
    await press('Month before');
    expect(api.get).toHaveBeenLastCalledWith(`${BASE}/manager/statement`, {params: {month: '2026-10'}});

    await press('Back');
    api.post.mockResolvedValue({data: {...invite, id: 'i3', uses: 0, maxUses: 7, code: CODE}});
    await press('Invite people, 1 open code');
    await press('Make a code');
    expect(api.post).toHaveBeenCalledWith(`${BASE}/manager/invites`, {maxUses: 7, expiresInDays: 7});
    expect(lines()).toEqual(expect.arrayContaining([CODE, '0 of 7 used', '3 of 10 used']));
  });
});
