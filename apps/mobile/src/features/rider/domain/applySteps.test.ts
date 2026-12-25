// Applying in three steps, one thing per screen (prototype v15): what is left and what comes next.
import type {RiderProfile} from '../api/contract';
import {applicationOf} from './application';
import {itemDone, itemsLeft, nextItem, reachable, stageFill, stageItems, stageLeft, stageOf, type ApplyState, type StageId} from './applySteps';

type Doc = RiderProfile['documents'][number];
const doc = (type: string, status: Doc['status']): Doc => ({type, label: type, status});
const profile = (kind: string, documents: Doc[], payout: Partial<RiderProfile> = {}): RiderProfile =>
  ({vehicle: {label: kind, kind, regNumberMasked: 'TS08xx4821'}, documents, ...payout}) as RiderProfile;

describe('applying in three steps', () => {
  it('starts a new rider with the name, then the vehicle: no paper before the sign-up', () => {
    const fresh: ApplyState = {signedUp: false, named: false};
    expect(nextItem(fresh, [])).toBe('name');
    // Nothing given yet: no part of the bar is green.
    expect(['you', 'vehicle', 'pay'].map(stage => stageFill(stage as StageId, fresh))).toEqual([0, 0, 0]);
    expect(reachable('PAN', fresh)).toBe('name');
    const named: ApplyState = {signedUp: false, named: true};
    expect(nextItem(named, [])).toBe('vehicle');
    expect(reachable('BANK', named)).toBe('vehicle');
    expect(stageItems('vehicle', {...named, kind: 'ELECTRIC'})).toEqual(['vehicle', 'DL', 'RC', 'INSURANCE']);
    expect(stageItems('vehicle', {...named, kind: 'PETROL'})).toEqual(['vehicle', 'DL', 'RC', 'INSURANCE']);
  });

  it('goes through the papers in order, skipping what is sent and what the rider put off', () => {
    const application = applicationOf(
      profile('PETROL', [doc('SELFIE', 'PENDING'), doc('PAN', 'MISSING'), doc('DL', 'VERIFIED')], {payoutAccountSubmitted: 'SBIN ••45'}),
    );
    const state: ApplyState = {signedUp: true, named: false, application};
    expect(stageItems('you', state)).toEqual(['name', 'SELFIE', 'PAN']);
    expect(itemDone('SELFIE', state)).toBe(true);
    expect(itemDone('payout', state)).toBe(true);
    expect(itemsLeft(state)).toEqual(['PAN', 'INSURANCE', 'BANK']);
    expect(nextItem(state, [])).toBe('PAN');
    // The optional RC is offered on the way through its step, and passed over once put off.
    expect(nextItem(state, ['PAN'])).toBe('RC');
    expect(nextItem(state, ['PAN', 'RC'])).toBe('INSURANCE');
    // Everything left put off: the first of them again.
    expect(nextItem(state, ['PAN', 'RC', 'INSURANCE', 'BANK'])).toBe('PAN');
    expect(reachable('BANK', state)).toBe('BANK');
    expect(stageOf('BANK')).toBe('pay');
  });

  it('keeps a paper type the app does not know in About you, so the application never gets stuck', () => {
    const application = applicationOf(profile('BICYCLE', [doc('PAN', 'PENDING'), doc('AADHAAR', 'MISSING')], {payoutAccountSubmitted: 'SBIN ••45'}));
    const state: ApplyState = {signedUp: true, named: false, application};
    expect(stageItems('you', state)).toEqual(['name', 'PAN', 'AADHAAR']);
    expect(nextItem(state, [])).toBe('AADHAAR');
    expect(stageOf('AADHAAR')).toBe('you');
  });

  it('is done with the vehicle step without the RC, and does not come back to it', () => {
    const application = applicationOf(profile('PETROL', [doc('DL', 'PENDING'), doc('INSURANCE', 'PENDING')]));
    const state: ApplyState = {signedUp: true, named: false, application};
    expect(stageLeft('vehicle', state)).toEqual([]);
    expect(stageFill('vehicle', state)).toBe(1);
    expect(nextItem(state, [])).toBe('PAN');
  });

  it('counts a paper sent back as one to send again', () => {
    const application = applicationOf(profile('ELECTRIC', [doc('DL', 'REJECTED')]));
    expect(itemDone('DL', {signedUp: true, named: false, application})).toBe(false);
  });
});
