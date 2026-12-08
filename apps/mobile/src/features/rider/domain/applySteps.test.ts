// Applying in three steps, one thing per screen (prototype v15): what is left and what comes next.
import type {RiderProfile} from '../api/contract';
import {applicationOf} from './application';
import {itemDone, itemsLeft, nextItem, reachable, stageItems, stageOf, type ApplyState} from './applySteps';

type Doc = RiderProfile['documents'][number];
const doc = (type: string, status: Doc['status']): Doc => ({type, label: type, status});
const profile = (kind: string, documents: Doc[], payout: Partial<RiderProfile> = {}): RiderProfile =>
  ({vehicle: {label: kind, kind, regNumberMasked: 'TS08xx4821'}, documents, ...payout}) as RiderProfile;

describe('applying in three steps', () => {
  it('starts a new rider with the name, then the vehicle: no paper before the sign-up', () => {
    const fresh: ApplyState = {signedUp: false, named: false};
    expect(nextItem(fresh, [])).toBe('name');
    expect(reachable('PAN', fresh)).toBe('name');
    const named: ApplyState = {signedUp: false, named: true};
    expect(nextItem(named, [])).toBe('vehicle');
    expect(reachable('BANK', named)).toBe('vehicle');
    // An electric vehicle needs no PUC.
    expect(stageItems('vehicle', {...named, kind: 'ELECTRIC'})).toEqual(['vehicle', 'DL', 'RC', 'INSURANCE']);
    expect(stageItems('vehicle', {...named, kind: 'PETROL'})).toContain('PUC');
  });

  it('goes through the papers in order, skipping what is sent and what the rider put off', () => {
    const application = applicationOf(
      profile('PETROL', [doc('SELFIE', 'PENDING'), doc('PAN', 'MISSING'), doc('DL', 'VERIFIED')], {payoutAccountSubmitted: 'UPI ••45'}),
    );
    const state: ApplyState = {signedUp: true, named: false, application};
    expect(stageItems('you', state)).toEqual(['name', 'SELFIE', 'PAN']);
    expect(itemDone('SELFIE', state)).toBe(true);
    expect(itemDone('payout', state)).toBe(true);
    expect(itemsLeft(state)).toEqual(['PAN', 'RC', 'INSURANCE', 'PUC', 'BANK']);
    expect(nextItem(state, [])).toBe('PAN');
    expect(nextItem(state, ['PAN', 'RC'])).toBe('INSURANCE');
    // Everything left put off: the first of them again.
    expect(nextItem(state, ['PAN', 'RC', 'INSURANCE', 'PUC', 'BANK'])).toBe('PAN');
    expect(reachable('BANK', state)).toBe('BANK');
    expect(stageOf('BANK')).toBe('pay');
  });

  it('keeps a paper type the app does not know in About you, so the application never gets stuck', () => {
    const application = applicationOf(profile('BICYCLE', [doc('PAN', 'PENDING'), doc('AADHAAR', 'MISSING')], {payoutAccountSubmitted: 'UPI ••45'}));
    const state: ApplyState = {signedUp: true, named: false, application};
    expect(stageItems('you', state)).toEqual(['name', 'PAN', 'AADHAAR']);
    expect(nextItem(state, [])).toBe('AADHAAR');
    expect(stageOf('AADHAAR')).toBe('you');
  });

  it('counts a paper sent back as one to send again', () => {
    const application = applicationOf(profile('ELECTRIC', [doc('RC', 'REJECTED')]));
    expect(itemDone('RC', {signedUp: true, named: false, application})).toBe(false);
  });
});
