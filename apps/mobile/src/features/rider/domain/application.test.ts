import type {RiderProfile} from '../api/contract';
import {applicationOf, knownKind, requiredDocuments, resumeStep, VEHICLE_KINDS, vehicleModel} from './application';

const doc = (type: string, status: RiderProfile['documents'][number]['status'], reason?: string) => ({type, label: type, status, reason});
const petrol = (documents: RiderProfile['documents'], payout: Partial<RiderProfile> = {}): RiderProfile => ({
  vehicle: {label: 'Honda Activa 6G', kind: 'PETROL'},
  documents,
  ...payout,
});
const ALL = ['DL', 'INSURANCE', 'PAN', 'BANK', 'SELFIE'];

describe('the application stage, as the server and the ops console count it', () => {
  it('asks for what a vehicle needs; a rider ops added without a kind sends the petrol set', () => {
    expect(requiredDocuments('ELECTRIC')).toEqual(ALL);
    expect(requiredDocuments(undefined)).toEqual(ALL);
  });

  it('reads a bicycle sign-up from before 1.3.4 as no choice made, and follows the server’s list for it', () => {
    expect(VEHICLE_KINDS).toEqual(['PETROL', 'ELECTRIC']);
    expect(knownKind('BICYCLE')).toBeUndefined();
    expect(knownKind('ELECTRIC')).toBe('ELECTRIC');
    const bicycle: RiderProfile = {vehicle: {label: 'Bicycle', kind: 'BICYCLE'}, documents: [doc('PAN', 'PENDING'), doc('BANK', 'MISSING'), doc('SELFIE', 'MISSING')]};
    const application = applicationOf(bicycle);
    expect(application.documents.map(item => item.type)).toEqual(['PAN', 'BANK', 'SELFIE']);
    expect(application.stage).toBe('APPLY');
    expect(vehicleModel('Bicycle')).toBeUndefined();
  });

  it('counts the reference selfie once the server lists it, so a server that asks for none yet still works', () => {
    const allButSelfie = ALL.slice(0, 4).map(type => doc(type, 'PENDING'));
    expect(applicationOf(petrol(allButSelfie)).documents.map(item => item.type)).toEqual([...ALL.slice(0, 4), 'RC']);
    expect(resumeStep(applicationOf(petrol(allButSelfie)))).toBe('payout');
    const asked = applicationOf(petrol([...allButSelfie, doc('SELFIE', 'MISSING')]));
    expect(asked.documents.map(item => item.type)).toEqual([...ALL, 'RC']);
    expect(resumeStep(asked)).toBe('documents');
  });

  it('is the rider’s turn while anything was never sent', () => {
    const application = applicationOf(petrol([...ALL.slice(0, 3).map(type => doc(type, 'PENDING')), doc('SELFIE', 'MISSING')]));
    expect(application.stage).toBe('APPLY');
    expect(application.documents.map(item => item.status)).toEqual(['PENDING', 'PENDING', 'PENDING', 'MISSING', 'MISSING', 'MISSING']);
    expect(application.sent).toBe(3);
    expect(application.payout).toBe('MISSING');
    expect(resumeStep(application)).toBe('documents');
  });

  it('goes on to the payout account once every photo is in', () => {
    const application = applicationOf(petrol(ALL.map(type => doc(type, 'PENDING'))));
    expect(application.stage).toBe('APPLY');
    expect(resumeStep(application)).toBe('payout');
  });

  it('is ops’s turn once everything is in, accepted or not yet checked', () => {
    const application = applicationOf(petrol(ALL.map((type, index) => doc(type, index % 2 ? 'VERIFIED' : 'PENDING')), {payoutAccountSubmitted: 'ra****@okaxis'}));
    expect(application.stage).toBe('REVIEW');
    expect(application.sent).toBe(5);
    expect(application.payout).toBe('SENT');
  });

  it('lists only what ops sent back, with its reason, and a returned payout account', () => {
    const sentBack = applicationOf(petrol([...ALL.slice(1).map(type => doc(type, 'VERIFIED')), doc('DL', 'REJECTED', 'Blurry')], {payoutAccountReturned: true}));
    expect(sentBack.stage).toBe('FIX');
    expect(sentBack.toFix).toEqual([doc('DL', 'REJECTED', 'Blurry')]);
    expect(sentBack.payout).toBe('RETURNED');
    // A document that expired before approval is sent again too.
    expect(applicationOf(petrol(ALL.map(type => doc(type, type === 'INSURANCE' ? 'EXPIRED' : 'VERIFIED')), {payoutAccountMasked: 'xxxxxx1234'})).stage).toBe('FIX');
  });

  it('lists the RC but never waits for it: not sent, sent back or expired, the application still goes to ops', () => {
    const paid = {payoutAccountSubmitted: 'xxxxxx1234'};
    const all = ALL.map(type => doc(type, 'PENDING'));
    const without = applicationOf(petrol(all, paid));
    expect(without.documents.find(item => item.type === 'RC')?.status).toBe('MISSING');
    expect(without.stage).toBe('REVIEW');
    expect(applicationOf(petrol([...all, doc('RC', 'REJECTED', 'Blurry')], paid)).stage).toBe('REVIEW');
    // Sent back with something required, it shows among the fixes.
    const fixes = applicationOf(petrol([doc('DL', 'REJECTED'), ...all.slice(1), doc('RC', 'REJECTED')], paid));
    expect(fixes.stage).toBe('FIX');
    expect(fixes.toFix.map(item => item.type)).toEqual(['DL', 'RC']);
  });

  it('keeps a model the rider typed and drops the kind’s own name', () => {
    expect(vehicleModel('Honda Activa 6G')).toBe('Honda Activa 6G');
    expect(vehicleModel('Petrol two-wheeler')).toBeUndefined();
    expect(vehicleModel(undefined)).toBeUndefined();
  });
});
