import { z } from "zod";
import { wholeNumber, type Checked } from "@/features/admin/advanced/lib/advanced-admin";
import { couponStatuses, instantToIstInput, istInputToInstant } from "@/features/admin/coupons/lib/coupon-contract";

/* Partner offers: another company's offer that a paid Craves order unlocks (advanced-features-service, module partneroffers). */

export const partnerOfferSchema = z.object({
  id: z.string().uuid(), partnerName: z.string(), title: z.string(), description: z.string(), terms: z.string(), linkUrl: z.string(),
  code: z.string().nullish(), startsAt: z.string().max(64), endsAt: z.string().max(64), claimLimit: z.number().int().nullish(),
  claimedCount: z.number().int(), status: z.enum(couponStatuses), version: z.number().int(),
});
export type PartnerOffer = z.infer<typeof partnerOfferSchema>;
export const partnerOffersSchema = z.array(partnerOfferSchema);

const FORM_KEYS = ["partnerName", "title", "description", "terms", "linkUrl", "code", "claimLimit", "startsAt", "endsAt"] as const;
export type PartnerOfferForm = Record<typeof FORM_KEYS[number], string>;

export function offerToForm(offer: PartnerOffer | null): PartnerOfferForm {
  if (!offer) return Object.fromEntries(FORM_KEYS.map(key => [key, ""])) as PartnerOfferForm;
  return {
    partnerName: offer.partnerName, title: offer.title, description: offer.description, terms: offer.terms, linkUrl: offer.linkUrl, code: offer.code ?? "",
    claimLimit: offer.claimLimit == null ? "" : String(offer.claimLimit), startsAt: instantToIstInput(offer.startsAt), endsAt: instantToIstInput(offer.endsAt),
  };
}

/** The same check as the service: a plain https link, with no user name in it that could make it look like another site. */
function safeLink(link: string): boolean {
  if (link.length > 500 || !/^https:\/\/[\x21-\x7E]+$/.test(link) || /["'<>\\`]/.test(link)) return false;
  try { const url = new URL(link); return url.hostname !== "" && !url.username && !url.password; } catch { return false; }
}

const DAY_MS = 86_400_000;
/** The body for a new draft (expectedVersion null) or a changed one, or the first thing to fix. */
export function offerBody(form: PartnerOfferForm, expectedVersion: number | null, now = Date.now()): Checked<Record<string, unknown>> {
  const fail = (error: string) => ({ ok: false, error }) as const;
  const partnerName = form.partnerName.trim(), title = form.title.trim(), description = form.description.trim(), terms = form.terms.trim();
  const linkUrl = form.linkUrl.trim(), code = form.code.trim();
  if (!partnerName) return fail("Write the partner's name.");
  if (!title) return fail("Write the title customers see.");
  if (!description) return fail("Write what the customer gets.");
  if (!terms) return fail("Write the partner's terms.");
  if (!safeLink(linkUrl)) return fail("The link must start with https:// and have no spaces.");
  if (code && !/^[A-Za-z0-9-]{3,40}$/.test(code)) return fail("A code is 3 to 40 letters, digits or dashes.");
  const claimLimit = form.claimLimit.trim() ? wholeNumber(form.claimLimit, 1, 10_000_000) : null;
  if (form.claimLimit.trim() && claimLimit === null) return fail("How many people can take it is a whole number from 1 to 10000000, or empty for no limit.");
  const startsAt = istInputToInstant(form.startsAt), endsAt = istInputToInstant(form.endsAt);
  if (!startsAt || !endsAt) return fail("Pick when the offer starts and ends.");
  const start = Date.parse(startsAt), end = Date.parse(endsAt);
  if (end <= start) return fail("The offer must end after it starts.");
  if (end <= now) return fail("The end must be in the future.");
  if (end - start > 366 * DAY_MS) return fail("An offer can run for at most 366 days.");
  return { ok: true, body: { partnerName, title, description, terms, linkUrl, code: code || null, startsAt, endsAt, claimLimit, expectedVersion } };
}
