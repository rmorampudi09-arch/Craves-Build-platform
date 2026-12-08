import type {IconName} from '../../../../shared/components';
import type {RiderStrings} from '../../strings/en';

/** The small picture of each thing to do, on the three steps' cards and the fixes (prototype v15). */
export const ITEM_ICON: Record<string, IconName> = {
  name: 'pencil-outline',
  vehicle: 'moped',
  payout: 'currency-inr',
  SELFIE: 'face-recognition',
  PAN: 'credit-card-outline',
  DL: 'card-account-details-outline',
  RC: 'document',
  INSURANCE: 'shield-check-outline',
  PUC: 'leaf',
  BANK: 'book-open-variant',
};

/** A paper's short name ("Vehicle RC"); a type this app doesn't know keeps the server's code. */
export const paperName = (type: string, strings: RiderStrings) =>
  strings.account.apply.three.papers[type] ?? strings.account.apply.docNames[type] ?? type;
