import type {VehicleKind} from '../api/contract';
import {requiredDocuments, type Application} from './application';

/**
 * Applying in three steps (prototype v15 "Apply in 3 steps"), one thing per screen: the name, the vehicle, the payout
 * account, and each paper by its document type (SELFIE, PAN, DL, RC, INSURANCE, PUC, BANK).
 */
export type StageId = 'you' | 'vehicle' | 'pay';
export const STAGE_IDS: StageId[] = ['you', 'vehicle', 'pay'];

const STAGES: Record<StageId, string[]> = {
  you: ['name', 'SELFIE', 'PAN'],
  vehicle: ['vehicle', 'DL', 'RC', 'INSURANCE', 'PUC'],
  pay: ['payout', 'BANK'],
};

// The sign-up sends the name and the vehicle together, and no paper can go before it: a new rider answers both first.
const ORDER = ['name', 'vehicle', 'SELFIE', 'PAN', 'DL', 'RC', 'INSURANCE', 'PUC', 'payout', 'BANK'];

export const isPaper = (item: string) => item !== 'name' && item !== 'vehicle' && item !== 'payout';
const KNOWN = new Set(ORDER);

export interface ApplyState {
  /** Signed up (PENDING): the name and the vehicle are on file. */
  signedUp: boolean;
  /** A new rider gave the name on this phone; it goes with the vehicle. */
  named: boolean;
  /** The vehicle chosen, before or after the sign-up: it decides the papers (no PUC for an electric one). */
  kind?: VehicleKind;
  application?: Application;
}

/** The papers this rider sends: the server's list once signed up (applicationOf), else what the vehicle needs. */
function papers(state: ApplyState): string[] {
  return state.application ? state.application.documents.flatMap(doc => (doc.type ? [doc.type] : [])) : requiredDocuments(state.kind);
}

/** A paper the server asks for that this app has no place for (a new type): it goes in About you, last. */
const unknownPapers = (state: ApplyState) => papers(state).filter(type => !KNOWN.has(type));

export function stageItems(stage: StageId, state: ApplyState): string[] {
  const own = papers(state);
  const items = STAGES[stage].filter(item => !isPaper(item) || own.includes(item));
  return stage === 'you' ? [...items, ...unknownPapers(state)] : items;
}

export function itemDone(item: string, state: ApplyState): boolean {
  if (item === 'name') {
    return state.signedUp || state.named;
  }
  if (item === 'vehicle') {
    return state.signedUp;
  }
  if (item === 'payout') {
    return state.application?.payout === 'SENT' || state.application?.payout === 'CONFIRMED';
  }
  const status = state.application?.documents.find(doc => doc.type === item)?.status;
  return status === 'PENDING' || status === 'VERIFIED';
}

/** What is still to do, in the order a rider meets it. */
export function itemsLeft(state: ApplyState): string[] {
  const all = STAGE_IDS.flatMap(stage => stageItems(stage, state));
  return [...ORDER, ...unknownPapers(state)].filter(item => all.includes(item) && !itemDone(item, state));
}

/** The next thing to do: the first not put off for later, else the first put off. */
export function nextItem(state: ApplyState, later: readonly string[]): string | undefined {
  const left = itemsLeft(state);
  return left.find(item => !later.includes(item)) ?? left[0];
}

/** Where a tap on something leads: before the sign-up, the name and then the vehicle come first. */
export function reachable(item: string, state: ApplyState): string {
  if (state.signedUp || item === 'name') {
    return item;
  }
  return state.named ? 'vehicle' : 'name';
}

export function stageOf(item: string): StageId {
  return STAGE_IDS.find(stage => STAGES[stage].includes(item)) ?? 'you';
}
