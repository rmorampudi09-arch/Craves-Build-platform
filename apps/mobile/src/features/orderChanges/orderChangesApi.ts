import {apiClient} from '../../core/http/apiClient';
import {toAppApiError} from '../../core/http/apiError';
import {formatPrice} from '../../shared/format/rupees';

const ORDERS = '/api/v1/orders';
const ASKED = '/api/v1/advanced/order-amendments';
export const LINE_NOTE_LIMIT = 200;
export const CHANGE_NOTE_LIMIT = 300;

export type ChangeSide = 'CUSTOMER' | 'CHEF';
export type LineChangeKind = 'REMOVE' | 'REDUCE' | 'REPLACE' | 'ADJUST';
export type RefundState = 'REQUESTED' | 'REFUND_PENDING' | 'REFUNDED' | 'REFUND_FAILED';

/** What order-service did to the order after payment: agreed changes and money sent back. */
export interface AppliedChange {
  id: string;
  kind: 'ORDER_CHANGED' | 'DISPUTE_RESOLVED';
  /** Rupees; null when a coupon lowers it or for the chef. */
  refundAmount: number | null;
  refundStatus: RefundState | null;
}
export interface OrderAftercare {
  canCancel: boolean;
  /** Set only when the free cancel time ends before the chef answers. */
  cancelUntil: string | null;
  changes: AppliedChange[];
}

export interface AskedLine {
  orderItemId: string;
  kind: LineChangeKind;
  itemName: string;
  quantityBefore: number;
  quantityAfter: number;
  substituteName: string | null;
  note: string | null;
}
/** A change one side asked for and the other answers. */
export interface AskedChange {
  id: string;
  orderId: string;
  proposedBy: ChangeSide;
  status: 'PROPOSED' | 'ACCEPTED' | 'DECLINED' | 'WITHDRAWN';
  lines: AskedLine[];
  /** Food taken off, in paise. */
  lessPaise: number;
  note: string | null;
  answerNote: string | null;
  expired: boolean;
  expiresAt: string;
  version: number;
  createdAt: string;
}
export interface LineChangeRequest {
  orderItemId: string;
  kind: LineChangeKind;
  quantity?: number;
  substituteMenuItemId?: string;
  note?: string;
}

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
const count = (value: unknown): number => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0);
const time = (value: unknown): string | null => (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null);
const REFUND_STATES = ['REQUESTED', 'REFUND_PENDING', 'REFUNDED', 'REFUND_FAILED'];
const LINE_KINDS = ['REMOVE', 'REDUCE', 'REPLACE', 'ADJUST'];
const ASKED_STATES = ['PROPOSED', 'ACCEPTED', 'DECLINED', 'WITHDRAWN'];

export function parseAftercare(value: unknown): OrderAftercare | null {
  const raw = record(value);
  if (!raw || typeof raw.canCancel !== 'boolean' || !Array.isArray(raw.changes)) {
    return null;
  }
  const changes: AppliedChange[] = [];
  for (const entry of raw.changes) {
    const change = record(entry);
    const id = text(change?.id);
    if (!change || !id || (change.kind !== 'ORDER_CHANGED' && change.kind !== 'DISPUTE_RESOLVED')) {
      return null;
    }
    changes.push({
      id,
      kind: change.kind,
      refundAmount: typeof change.refundAmount === 'number' && change.refundAmount > 0 ? change.refundAmount : null,
      refundStatus: REFUND_STATES.includes(change.refundStatus as string) ? (change.refundStatus as RefundState) : null,
    });
  }
  return {canCancel: raw.canCancel, cancelUntil: time(raw.cancelUntil), changes};
}

export function parseAskedChange(value: unknown): AskedChange | null {
  const raw = record(value);
  const id = text(raw?.id);
  const orderId = text(raw?.orderId);
  const expiresAt = time(raw?.expiresAt);
  const createdAt = time(raw?.createdAt);
  if (
    !raw || !id || !orderId || !expiresAt || !createdAt || !Array.isArray(raw.changes) || typeof raw.version !== 'number' ||
    (raw.proposedBy !== 'CUSTOMER' && raw.proposedBy !== 'CHEF') || !ASKED_STATES.includes(raw.status as string)
  ) {
    return null;
  }
  const lines: AskedLine[] = [];
  for (const entry of raw.changes) {
    const line = record(entry);
    const orderItemId = text(line?.orderItemId);
    if (!line || !orderItemId || !LINE_KINDS.includes(line.kind as string)) {
      return null;
    }
    lines.push({
      orderItemId,
      kind: line.kind as LineChangeKind,
      itemName: text(line.itemName) ?? 'Dish',
      quantityBefore: count(line.quantityBefore),
      quantityAfter: count(line.quantityAfter),
      substituteName: text(line.substituteName),
      note: text(line.note),
    });
  }
  return {
    id,
    orderId,
    proposedBy: raw.proposedBy,
    status: raw.status as AskedChange['status'],
    lines,
    lessPaise: typeof raw.foodDeltaPaise === 'number' && Number.isSafeInteger(raw.foodDeltaPaise) ? Math.max(0, -raw.foodDeltaPaise) : 0,
    note: text(raw.note),
    answerNote: text(raw.answerNote),
    expired: raw.expired === true,
    expiresAt,
    version: raw.version,
    createdAt,
  };
}

/** "Paneer curry 2 → 1", "Paneer curry → Kadai paneer", "Biryani: No onions". */
export function lineText(line: AskedLine): string {
  const note = line.note ? `: “${line.note}”` : '';
  switch (line.kind) {
    case 'REMOVE':
      return `Remove ${line.itemName}${note}`;
    case 'REDUCE':
      return `${line.itemName} ${line.quantityBefore} → ${line.quantityAfter}${note}`;
    case 'REPLACE':
      return `${line.itemName} ×${line.quantityBefore} → ${line.substituteName ?? 'another dish'}${note}`;
    default:
      return `${line.itemName}${note}`;
  }
}

export const isWaiting = (change: AskedChange, now: number): boolean =>
  change.status === 'PROPOSED' && !change.expired && Date.parse(change.expiresAt) > now;

/** "in 9 minutes", rounded up so it never promises less time than there is. */
export function answerTimeText(expiresAt: string, now: number): string {
  const minutes = Math.ceil((Date.parse(expiresAt) - now) / 60_000);
  return minutes <= 1 ? 'in a minute' : `in ${minutes} minutes`;
}

export interface CurrentLine {
  id: string;
  menuItemId: string | null;
  name: string;
  quantity: number;
  unitPaise: number;
}
/** The dishes as they are now: the order's lines with every accepted change taken in, removed ones left out. */
export function currentLines(ordered: readonly CurrentLine[], asked: readonly AskedChange[]): CurrentLine[] {
  const lines = new Map(ordered.map(line => [line.id, line]));
  for (const change of [...asked].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))) {
    if (change.status !== 'ACCEPTED') {
      continue;
    }
    for (const item of change.lines) {
      const line = lines.get(item.orderItemId);
      if (line && (item.kind === 'REMOVE' || item.kind === 'REDUCE')) {
        lines.set(line.id, {...line, quantity: item.quantityAfter});
      } else if (line && item.kind === 'REPLACE') {
        // The new dish's own price may be lower; the server checks a second swap against it.
        lines.set(line.id, {...line, menuItemId: null, name: item.substituteName ?? line.name});
      }
    }
  }
  return [...lines.values()].filter(line => line.quantity > 0);
}

export const toPaise = (rupees: string | number): number => Math.round(Number(rupees) * 100);
export const paiseText = (paise: number): string => formatPrice(paise / 100);

export function refundText(change: AppliedChange): string | null {
  if (!change.refundStatus) {
    return null;
  }
  const amount = change.refundAmount === null ? 'Refund' : `${formatPrice(change.refundAmount)} refund`;
  switch (change.refundStatus) {
    case 'REFUNDED':
      return `${amount} sent`;
    case 'REFUND_FAILED':
      return `${amount} is delayed. Craves is working on it.`;
    default:
      return `${amount} on its way`;
  }
}

/** The server's own plain reason for a refusal, else `fallback`. */
export function changeFailureText(failure: unknown, fallback: string): string {
  const error = toAppApiError(failure);
  if (error.code === 'AMENDMENT_INVALID') {
    return 'This change does not fit the order any more. Close this and try again.';
  }
  return (error.status === 409 && error.backendMessage) || fallback;
}

const list = (data: unknown): AskedChange[] => {
  const parsed = Array.isArray(data) ? data.map(parseAskedChange) : [null];
  if (parsed.includes(null)) throw new Error('ORDER_CHANGES_INVALID_RESPONSE');
  return parsed as AskedChange[];
};
const side = (who: ChangeSide) => (who === 'CHEF' ? `${ASKED}/chef` : ASKED);

export const orderChangesApi = {
  async aftercare(orderId: string): Promise<OrderAftercare> {
    const parsed = parseAftercare((await apiClient.get<unknown>(`${ORDERS}/${encodeURIComponent(orderId)}/changes`)).data);
    if (!parsed) throw new Error('ORDER_CHANGES_INVALID_RESPONSE');
    return parsed;
  },
  /** Cancels a paid order the chef has not accepted yet; the server asks for the full refund. */
  async cancel(orderId: string): Promise<void> {
    await apiClient.post(`${ORDERS}/${encodeURIComponent(orderId)}/cancel`, {});
  },
  async asked(who: ChangeSide, orderId: string): Promise<AskedChange[]> {
    return list((await apiClient.get<unknown>(`${side(who)}/orders/${encodeURIComponent(orderId)}`)).data);
  },
  async ask(who: ChangeSide, orderId: string, changes: LineChangeRequest[], note: string, key: string): Promise<void> {
    await apiClient.post(
      `${side(who)}/orders/${encodeURIComponent(orderId)}`,
      {changes, ...(note.trim() ? {note: note.trim()} : {})},
      {headers: {'Idempotency-Key': key}},
    );
  },
  async accept(who: ChangeSide, change: AskedChange): Promise<void> {
    await apiClient.post(`${side(who)}/${change.id}/accept`, {expectedVersion: change.version});
  },
  async decline(who: ChangeSide, change: AskedChange): Promise<void> {
    await apiClient.post(`${side(who)}/${change.id}/decline`, {});
  },
  async withdraw(who: ChangeSide, change: AskedChange): Promise<void> {
    await apiClient.post(`${side(who)}/${change.id}/withdraw`, {});
  },
};
