import {apiClient} from '../../core/http/apiClient';

const BASE = '/api/v1/advanced/partner-offers';

/** An offer the order unlocks. Its code stays hidden until it is claimed. */
export interface PartnerOffer {
  id: string;
  partnerName: string;
  title: string;
  description: string;
  terms: string;
  endsAt: string;
  hasCode: boolean;
  claimed: boolean;
}
export interface PartnerOfferClaim {
  offerId: string;
  /** null: the offer is only a link. */
  code: string | null;
  /** null when the link is not a plain https link. */
  linkUrl: string | null;
}

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

export function parsePartnerOffer(value: unknown): PartnerOffer | null {
  const raw = record(value);
  const offer = {
    id: text(raw?.id),
    partnerName: text(raw?.partnerName),
    title: text(raw?.title),
    description: text(raw?.description),
    terms: text(raw?.terms),
    endsAt: text(raw?.endsAt),
    hasCode: raw?.hasCode === true,
    claimed: raw?.claimed === true,
  };
  return offer.id && offer.partnerName && offer.title && Number.isFinite(Date.parse(offer.endsAt)) ? offer : null;
}

/** https with a plain host: no user part, which could make the link look like another site. */
export const safePartnerLink = (value: unknown): string | null =>
  typeof value === 'string' && /^https:\/\/[a-z0-9.-]+(:\d+)?([/?#][^\s"'<>\\`]*)?$/i.test(value) ? value : null;

export function parsePartnerClaim(value: unknown): PartnerOfferClaim | null {
  const raw = record(value);
  const offerId = text(raw?.offerId);
  return offerId ? {offerId, code: text(raw?.code) || null, linkUrl: safePartnerLink(raw?.linkUrl)} : null;
}

const known = <T>(value: unknown, parse: (entry: unknown) => T | null): T[] => {
  if (!Array.isArray(value)) throw new Error('PARTNER_OFFERS_INVALID_RESPONSE');
  return value.map(parse).filter((entry): entry is T => entry !== null);
};

export const partnerOffersApi = {
  async forOrder(orderId: string): Promise<PartnerOffer[]> {
    return known((await apiClient.get<unknown>(`${BASE}/orders/${encodeURIComponent(orderId)}`)).data, parsePartnerOffer);
  },
  /** Everything the person claimed before, with the codes. */
  async claims(): Promise<PartnerOfferClaim[]> {
    return known((await apiClient.get<unknown>(`${BASE}/claims`)).data, parsePartnerClaim);
  },
  /** Claiming the same offer again answers with the first claim. */
  async claim(orderId: string, offerId: string): Promise<PartnerOfferClaim> {
    const claim = parsePartnerClaim((await apiClient.post<unknown>(`${BASE}/orders/${encodeURIComponent(orderId)}/claims`, {offerId})).data);
    if (claim?.offerId !== offerId) throw new Error('PARTNER_OFFERS_INVALID_RESPONSE');
    return claim;
  },
};
