import {httpClient} from '../../../core/http/httpClient';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ACCOUNT_PATTERN = /^[0-9]{6,24}$/;
// A UPI ID (name@bank) goes in the account number fields with an empty IFSC, as on the website.
export const UPI_PATTERN = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z]{2,32}$/;
const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;

export const CHEF_BANK_ROUTE = '/api/v1/chef-onboarding/bank' as const;
export const CHEF_BANK_CONSENT_VERSION =
  'craves-bank-validation-20260914-v1' as const;

export type ChefBankState =
  | 'NOT_SUBMITTED'
  | 'QUEUED'
  | 'SUBMITTING'
  | 'VALIDATING'
  | 'UNKNOWN'
  | 'WAITING_APPROVAL'
  | 'VERIFIED'
  | 'VALIDATION_FAILED'
  | 'NAME_MISMATCH'
  | 'APPLICANT_ACTION_REQUIRED'
  | 'SUPERSEDED';

export interface ChefBankStatus {
  id: string | null;
  state: ChefBankState;
  lastFour: string | null;
  ifsc: string | null;
  bankValidated: boolean;
  applicationApproved: boolean;
  automaticActivation: boolean;
  message: string;
  updatedAt: string | null;
  /** Newer integration-service responses name the account, bank and branch. */
  accountHolderName?: string | null;
  bankName?: string | null;
  branchName?: string | null;
}

export interface ChefBankSubmission {
  requestKey: string;
  expectedCurrentId: string | null;
  accountHolderName: string;
  accountNumber: string;
  accountNumberConfirmation: string;
  ifsc: string;
  consent: true;
  consentVersion: typeof CHEF_BANK_CONSENT_VERSION;
}

const STATES = new Set<ChefBankState>([
  'NOT_SUBMITTED',
  'QUEUED',
  'SUBMITTING',
  'VALIDATING',
  'UNKNOWN',
  'WAITING_APPROVAL',
  'VERIFIED',
  'VALIDATION_FAILED',
  'NAME_MISMATCH',
  'APPLICANT_ACTION_REQUIRED',
  'SUPERSEDED',
]);

const STATUS_KEYS = new Set([
  'id',
  'state',
  'lastFour',
  'ifsc',
  'bankValidated',
  'applicationApproved',
  'automaticActivation',
  'message',
  'updatedAt',
]);
const OPTIONAL_STATUS_KEYS = ['accountHolderName', 'bankName', 'branchName'] as const;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function exactKeys(
  raw: Record<string, unknown>,
  expected: ReadonlySet<string>,
  optional: readonly string[] = [],
): boolean {
  const keys = Object.keys(raw);
  return (
    [...expected].every(key => key in raw) &&
    keys.every(key => expected.has(key) || optional.includes(key))
  );
}

function timestamp(value: unknown): string | null | undefined {
  if (value == null) return null;
  return typeof value === 'string' && !Number.isNaN(Date.parse(value))
    ? value
    : undefined;
}

export function parseChefBankStatus(value: unknown): ChefBankStatus | null {
  const raw = asRecord(value);
  if (!raw || !exactKeys(raw, STATUS_KEYS, OPTIONAL_STATUS_KEYS)) return null;

  const id =
    raw.id == null
      ? null
      : typeof raw.id === 'string' && UUID_PATTERN.test(raw.id)
        ? raw.id
        : undefined;
  const state =
    typeof raw.state === 'string' && STATES.has(raw.state as ChefBankState)
      ? (raw.state as ChefBankState)
      : null;
  const lastFour =
    raw.lastFour == null
      ? null
      : typeof raw.lastFour === 'string' && /^[0-9]{4}$/.test(raw.lastFour)
        ? raw.lastFour
        : undefined;
  const ifsc =
    raw.ifsc == null
      ? null
      : typeof raw.ifsc === 'string' && IFSC_PATTERN.test(raw.ifsc)
        ? raw.ifsc
        : undefined;
  const updatedAt = timestamp(raw.updatedAt);

  if (
    id === undefined ||
    !state ||
    lastFour === undefined ||
    ifsc === undefined ||
    typeof raw.bankValidated !== 'boolean' ||
    typeof raw.applicationApproved !== 'boolean' ||
    typeof raw.automaticActivation !== 'boolean' ||
    typeof raw.message !== 'string' ||
    raw.message.length > 1000 ||
    updatedAt === undefined ||
    OPTIONAL_STATUS_KEYS.some(
      key => raw[key] != null && (typeof raw[key] !== 'string' || (raw[key] as string).length > 255),
    )
  ) {
    return null;
  }

  if (
    state === 'NOT_SUBMITTED' &&
    (id !== null || lastFour !== null || ifsc !== null || updatedAt !== null)
  ) {
    return null;
  }

  return {
    id,
    state,
    lastFour,
    ifsc,
    bankValidated: raw.bankValidated,
    applicationApproved: raw.applicationApproved,
    automaticActivation: raw.automaticActivation,
    message: raw.message,
    updatedAt,
    ...Object.fromEntries(
      OPTIONAL_STATUS_KEYS.filter(key => key in raw).map(key => [key, raw[key] ?? null]),
    ),
  };
}

export function buildChefBankSubmission(input: {
  requestKey: string;
  expectedCurrentId: string | null;
  accountHolderName: string;
  accountNumber: string;
  accountNumberConfirmation: string;
  ifsc: string;
  consent: boolean;
}): ChefBankSubmission {
  const accountHolderName = input.accountHolderName.trim();
  const accountNumber = input.accountNumber.trim();
  const accountNumberConfirmation = input.accountNumberConfirmation.trim();
  const ifsc = input.ifsc.trim().toUpperCase();

  if (!UUID_PATTERN.test(input.requestKey)) {
    throw new Error('CHEF_BANK_INVALID_REQUEST_KEY');
  }
  if (
    input.expectedCurrentId !== null &&
    !UUID_PATTERN.test(input.expectedCurrentId)
  ) {
    throw new Error('CHEF_BANK_INVALID_CURRENT_ID');
  }
  if (accountHolderName.length < 2 || accountHolderName.length > 120) {
    throw new Error('CHEF_BANK_INVALID_ACCOUNT_HOLDER');
  }
  const upi = UPI_PATTERN.test(accountNumber);
  if (
    !(upi || ACCOUNT_PATTERN.test(accountNumber)) ||
    accountNumber !== accountNumberConfirmation
  ) {
    throw new Error('CHEF_BANK_ACCOUNT_MISMATCH');
  }
  if (upi ? ifsc !== '' : !IFSC_PATTERN.test(ifsc)) {
    throw new Error('CHEF_BANK_INVALID_IFSC');
  }
  if (!input.consent) {
    throw new Error('CHEF_BANK_CONSENT_REQUIRED');
  }

  return {
    requestKey: input.requestKey,
    expectedCurrentId: input.expectedCurrentId,
    accountHolderName,
    accountNumber,
    accountNumberConfirmation,
    ifsc,
    consent: true,
    consentVersion: CHEF_BANK_CONSENT_VERSION,
  };
}

function requireStatus(value: unknown): ChefBankStatus {
  const parsed = parseChefBankStatus(value);
  if (!parsed) {
    throw new Error('CHEF_BANK_INVALID_RESPONSE');
  }
  return parsed;
}

/** A saved UPI ID has no last four digits: the server sends "UPI" as the bank and the masked ID as the branch. */
export function savedUpiId(bank: ChefBankStatus | null | undefined): string | null {
  return bank?.bankName === 'UPI' && bank.branchName ? bank.branchName : null;
}

export const chefBankOnboardingApi = {
  /** The name the bank holds for the details typed, or null when it can't be had right now. Nothing is saved. */
  async nameAtBank(
    submission: ChefBankSubmission,
    signal?: AbortSignal,
  ): Promise<{status: 'FOUND'; name: string} | {status: 'INVALID'} | null> {
    const raw = asRecord(
      await httpClient.post<unknown>(`${CHEF_BANK_ROUTE}/name`, submission, {signal}),
    );
    if (raw?.status === 'INVALID') return {status: 'INVALID'};
    return raw?.status === 'FOUND' && typeof raw.nameAtBank === 'string' && raw.nameAtBank && raw.nameAtBank.length <= 200
      ? {status: 'FOUND', name: raw.nameAtBank}
      : null;
  },

  async getStatus(signal?: AbortSignal): Promise<ChefBankStatus> {
    return requireStatus(
      await httpClient.get<unknown>(CHEF_BANK_ROUTE, {
        signal,
        dedupeKey: 'chef-bank-status',
      }),
    );
  },

  async submit(
    submission: ChefBankSubmission,
    signal?: AbortSignal,
  ): Promise<ChefBankStatus> {
    return requireStatus(
      await httpClient.post<unknown>(CHEF_BANK_ROUTE, submission, {signal}),
    );
  },
};
