import {apiClient} from '../../core/http/apiClient';
import {toAppApiError} from '../../core/http/apiError';

const BASE = '/api/v1/advanced/trust';
export const PROBLEM_TEXT_LIMIT = 1000;

/** The kinds of problem the server knows (`NewOrderDispute.category`), in the order of the owner's design. */
export const PROBLEM_KINDS = [
  {code: 'MISSING_ITEMS', label: 'Missing items'},
  {code: 'WRONG_ITEMS', label: 'Wrong items'},
  {code: 'QUALITY', label: 'Quality'},
  {code: 'FOOD_SAFETY', label: 'Food safety'},
  {code: 'NOT_DELIVERED', label: 'Not delivered'},
  {code: 'LATE', label: 'Late'},
  {code: 'OVERCHARGED', label: 'Overcharged'},
  {code: 'REFUND_ISSUE', label: 'Refund'},
  {code: 'OTHER', label: 'Other'},
] as const;
export const problemLabel = (code: string): string => PROBLEM_KINDS.find(kind => kind.code === code)?.label ?? 'Problem';

/** An order that is over can be reported; before that it is changed or cancelled instead. */
export const REPORTABLE_STATUSES: ReadonlySet<string> = new Set([
  'DELIVERED',
  'CHEF_REJECTED',
  'REFUND_PENDING',
  'REFUNDED',
  'REFUND_FAILED',
]);

export interface OrderProblem {
  id: string;
  orderId: string;
  category: string;
  description: string;
  chefStatement: string | null;
  status: 'OPEN' | 'RESOLVED' | 'REJECTED' | 'WITHDRAWN';
  refundPaise: number | null;
  decisionNote: string | null;
  createdAt: string;
}

const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
const STATES = ['OPEN', 'RESOLVED', 'REJECTED', 'WITHDRAWN'];

export function parseOrderProblem(value: unknown): OrderProblem | null {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  const id = text(raw?.id);
  const orderId = text(raw?.orderId);
  const createdAt = text(raw?.createdAt);
  if (!raw || !id || !orderId || !createdAt || !Number.isFinite(Date.parse(createdAt)) || !STATES.includes(raw.status as string)) {
    return null;
  }
  return {
    id,
    orderId,
    category: text(raw.category) ?? 'OTHER',
    description: text(raw.description) ?? '',
    chefStatement: text(raw.chefStatement),
    status: raw.status as OrderProblem['status'],
    refundPaise: typeof raw.refundPaise === 'number' && Number.isSafeInteger(raw.refundPaise) && raw.refundPaise > 0 ? raw.refundPaise : null,
    decisionNote: text(raw.decisionNote),
    createdAt,
  };
}

/** Rupees as typed ("445", "35.50") in paise; null when it is not an amount. */
export function typedPaise(value: string): number | null {
  const match = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(value.trim());
  return match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : null;
}

/** "within 3 days" / "within 48 hours", from the staff-set window. */
export const windowText = (hours: number): string =>
  hours >= 72 && hours % 24 === 0 ? `within ${hours / 24} days` : `within ${hours} hours`;

const REFUSALS: Record<string, string> = {
  DISPUTE_WINDOW_OVER: 'The time to report this order is over. Tap Help and our team will look at it.',
  DISPUTE_EXISTS: 'You already reported this order. Craves is looking at it.',
  TOO_MANY_DISPUTES: 'This order was reported too often. Tap Help and our team will look at it.',
  CLAIM_ABOVE_REFUNDABLE: 'You can ask back at most what you paid and did not get back yet.',
  DISPUTE_DECIDED: 'Craves already decided on this.',
};
export const problemFailureText = (failure: unknown): string =>
  REFUSALS[toAppApiError(failure).code] ?? "That didn't work. Check your connection and try again.";

async function forOrder(route: string, orderId: string): Promise<OrderProblem[]> {
  const {data} = await apiClient.get<unknown>(`${BASE}${route}`);
  if (!Array.isArray(data)) throw new Error('ORDER_PROBLEMS_INVALID_RESPONSE');
  return data
    .map(parseOrderProblem)
    .filter((problem): problem is OrderProblem => problem !== null && problem.orderId === orderId);
}

export const orderProblemsApi = {
  /** Hours after the order ended in which it can be reported; null while staff have not opened reporting. */
  async windowHours(): Promise<number | null> {
    try {
      const {data} = await apiClient.get<{windowHours?: unknown}>(`${BASE}/disputes/policy`);
      return typeof data?.windowHours === 'number' && data.windowHours > 0 ? data.windowHours : null;
    } catch (failure) {
      if (toAppApiError(failure).status === 404) return null;
      throw failure;
    }
  },
  mine: (orderId: string) => forOrder('/disputes/mine', orderId),
  async report(problem: {orderId: string; category: string; description: string; claimedPaise: number | null}): Promise<void> {
    await apiClient.post(`${BASE}/disputes`, {
      orderId: problem.orderId,
      category: problem.category,
      description: problem.description.trim(),
      ...(problem.claimedPaise ? {claimedPaise: problem.claimedPaise} : {}),
    });
  },
  async withdraw(id: string): Promise<void> {
    await apiClient.post(`${BASE}/disputes/${id}/withdraw`, {});
  },
  chef: (orderId: string) => forOrder('/chef/disputes', orderId),
  async tellChefSide(id: string, statement: string): Promise<void> {
    await apiClient.post(`${BASE}/chef/disputes/${id}/statement`, {statement: statement.trim()});
  },
};
