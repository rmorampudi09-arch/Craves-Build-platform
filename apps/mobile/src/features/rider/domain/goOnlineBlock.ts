import type {RiderProfile} from '../api/contract';
import {isOptional} from './application';

export type GoOnlineBlock<Id extends string> = {kind: 'setup'; id: Id} | {kind: 'document'; label: string; expired: boolean};

/**
 * What still stops Go online (the owner's rule, 5 Dec 2026): every phone setup step done, then every document but
 * the optional RC verified and not expired. Only the first one, so the pop-up names one thing to fix. A step the phone hasn't answered for yet
 * (`known` false) and documents that couldn't be read never block: the rider is not stopped on a guess.
 */
export function goOnlineBlock<Id extends string>(
  steps: {id: Id; done: boolean; known: boolean}[],
  documents: RiderProfile['documents'] | undefined,
  now = Date.now(),
): GoOnlineBlock<Id> | null {
  const step = steps.find(each => each.known && !each.done);
  if (step) {
    return {kind: 'setup', id: step.id};
  }
  for (const doc of documents ?? []) {
    if (isOptional(doc.type)) {
      continue;
    }
    const expired = doc.status === 'EXPIRED' || (doc.expiresOn !== undefined && Date.parse(doc.expiresOn) < now);
    if (expired || doc.status !== 'VERIFIED') {
      return {kind: 'document', label: doc.label, expired};
    }
  }
  return null;
}
