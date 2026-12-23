import { z } from "zod";

/*
 * Admin coupons: the staff side of advanced-features-service promotions (/api/v1/advanced/promotions/admin/...).
 * Money is integer paise on the wire and rupees in the form; times are instants on the wire and India time in the form.
 */

export const discountKinds = ["FLAT", "PERCENT", "BUY_X_GET_Y", "FREE_DELIVERY"] as const;
export type DiscountKind = typeof discountKinds[number];
export const couponStatuses = ["DRAFT", "ACTIVE", "PAUSED", "ENDED"] as const;
export type CouponStatus = typeof couponStatuses[number];
export const audiences = ["EVERYONE", "NEW_CUSTOMERS", "LISTED_PEOPLE"] as const;
export type Audience = typeof audiences[number];
export const weekDays = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"] as const;
export const paymentMethods = ["UPI", "CARD", "NETBANKING", "WALLET"] as const;
export const cardNetworks = ["VISA", "MASTERCARD", "RUPAY", "AMEX", "DINERS"] as const;

const uuid = z.string().uuid();
const paise = z.number().int().nullish();
const list = <T extends z.ZodTypeAny>(item: T, max: number) => z.array(item).max(max).nullish();

export const promotionTermsSchema = z.object({
  name: z.string().max(80), title: z.string().max(80), description: z.string().max(300).nullish(), code: z.string().max(20).nullish(),
  discountKind: z.enum(discountKinds), percentOff: z.number().int().nullish(), flatPaise: paise, maxDiscountPaise: paise,
  minOrderPaise: z.number().int(), kitchenIds: list(uuid, 50), fundedBy: z.enum(["CRAVES", "KITCHEN"]),
  perPersonLimit: z.number().int(), totalBudgetPaise: z.number().int(), maxRedemptions: z.number().int().nullish(),
  startsAt: z.string().max(64), endsAt: z.string().max(64), listed: z.boolean(),
  eligibility: z.object({
    audience: z.enum(audiences).nullish(), pincodePrefixes: list(z.string().max(6), 200), singleUseCodes: z.boolean().nullish(),
    daysOfWeek: list(z.enum(weekDays), 7), fromTimeIst: z.string().max(5).nullish(), untilTimeIst: z.string().max(5).nullish(),
    perPersonDailyLimit: z.number().int().nullish(),
  }).nullish(),
  dishes: z.object({ menuItemIds: list(uuid, 50), buyQuantity: z.number().int().nullish(), freeQuantity: z.number().int().nullish() }).nullish(),
  payment: z.object({
    methods: list(z.enum(paymentMethods), 4), upiApps: list(z.string().max(30), 20),
    cardNetworks: list(z.enum(cardNetworks), 5), cardBinPrefixes: list(z.string().max(8), 200),
  }).nullish(),
});
export type PromotionTerms = z.infer<typeof promotionTermsSchema>;

export const adminCouponSchema = z.object({
  id: uuid, promotion: promotionTermsSchema, status: z.enum(couponStatuses), activatedAt: z.string().max(64).nullish(),
  version: z.number().int(), updatedAt: z.string().max(64).nullish(), reserved: z.number().int(), confirmed: z.number().int(),
  committedPaise: z.number().int(),
});
export type AdminCoupon = z.infer<typeof adminCouponSchema>;
export const adminCouponListSchema = z.array(adminCouponSchema).max(2000);

export const redemptionSchema = z.object({
  id: uuid, promotionId: uuid, personId: uuid, discountPaise: z.number().int(), subtotalPaise: z.number().int(),
  status: z.enum(["RESERVED", "CONFIRMED", "RELEASED", "VOIDED"]), orderId: uuid.nullish(), expiresAt: z.string().max(64).nullish(),
  createdAt: z.string().max(64), uniqueCode: z.string().max(40).nullish(),
});
export type Redemption = z.infer<typeof redemptionSchema>;
export const redemptionPageSchema = z.object({ items: z.array(redemptionSchema).max(200), nextCursor: z.string().max(500).nullish() });
export const peoplePageSchema = z.object({
  items: z.array(z.object({ personId: uuid, addedAt: z.string().max(64) })).max(200), nextCursor: z.string().max(500).nullish(),
});
export const codePageSchema = z.object({
  items: z.array(z.object({ id: uuid, code: z.string().max(40), createdAt: z.string().max(64), used: z.boolean(), reserved: z.boolean() })).max(1000),
  nextCursor: z.string().max(500).nullish(),
});
export const codeBatchSchema = z.object({ codes: z.array(z.string().max(40)).max(1000) });
export const kitchenOptionsSchema = z.array(z.object({ id: uuid, name: z.string().max(120) })).max(500);
export const dishOptionsSchema = z.array(z.object({ id: uuid, name: z.string().max(180), pricePaise: z.number().int().nullish() })).max(500);

const BASE = "/advanced/promotions/admin";
const CURSOR = /^[A-Za-z0-9_\-=.:+/]{1,500}$/;
const isId = (value: string | undefined) => value !== undefined && uuid.safeParse(value).success;

function paged(target: string, search: URLSearchParams, limit: number): string | null {
  const cursor = search.get("cursor");
  if (cursor !== null && !CURSOR.test(cursor)) return null;
  const query = new URLSearchParams({ limit: String(limit) });
  if (cursor) query.set("cursor", cursor);
  return `${target}?${query}`;
}

/** The only upstream calls the admin coupons page may make, or null for anything else. */
export function couponTarget(method: string, path: string[], search: URLSearchParams): string | null {
  const [first, second, third] = path;
  if (path.length === 0 && (method === "GET" || method === "POST")) return `${BASE}/promotions`;
  if (path.length === 1 && method === "PUT" && isId(first)) return `${BASE}/promotions/${first}`;
  if (path.length === 2 && isId(first)) {
    if (second === "redemptions" && method === "GET") return paged(`${BASE}/promotions/${first}/redemptions`, search, 100);
    if ((second === "people" || second === "codes") && method === "POST") return `${BASE}/promotions/${first}/${second}`;
    if (second === "people" && method === "GET") return paged(`${BASE}/promotions/${first}/people`, search, 200);
    if (second === "codes" && method === "GET") return paged(`${BASE}/promotions/${first}/codes`, search, 1000);
  }
  if (path.length === 3 && first === "redemptions" && isId(second) && third === "void" && method === "POST") return `${BASE}/redemptions/${second}/void`;
  if (method === "GET" && first === "kitchens" && path.length === 1) return "/catalog/kitchens";
  if (method === "GET" && first === "kitchens" && path.length === 3 && isId(second) && third === "dishes") return `/catalog/kitchens/${second}/menu-items`;
  return null;
}

/* ---------- Form <-> promotion ---------- */

export type CouponForm = {
  name: string; title: string; description: string; code: string; listed: boolean; singleUse: boolean;
  kind: DiscountKind; amountOff: string; percentOff: string; maxDiscount: string; minOrder: string; buyQuantity: string; freeQuantity: string;
  allKitchens: boolean; kitchenIds: string[]; menuItemIds: string[]; pincodes: string;
  audience: Audience; perPerson: string; perPersonDaily: string; maxRedemptions: string;
  startsAt: string; endsAt: string; days: string[]; fromTime: string; untilTime: string;
  anyPayment: boolean; methods: string[]; upiApps: string; cardNetworks: string[]; cardBins: string;
  budget: string;
};

const IST_MINUTES = 330;
/** "2026-12-01T00:00" read as India time. */
export function istInputToInstant(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const date = new Date(`${value}:00+05:30`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
export function instantToIstInput(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : new Date(date.getTime() + IST_MINUTES * 60_000).toISOString().slice(0, 16);
}

const toPaise = (rupees: string) => {
  const value = Number(rupees.trim());
  return rupees.trim() !== "" && Number.isFinite(value) && value >= 0 ? Math.round(value * 100) : null;
};
const toInt = (text: string) => {
  const value = Number(text.trim());
  return text.trim() !== "" && Number.isInteger(value) ? value : null;
};
const rupeesText = (value?: number | null) => value == null ? "" : String(value / 100);
const words = (text: string) => text.split(/[\s,]+/).map(part => part.trim()).filter(Boolean);

export function emptyCouponForm(now = new Date()): CouponForm {
  const start = instantToIstInput(now.toISOString()).slice(0, 10);
  const end = instantToIstInput(new Date(now.getTime() + 30 * 86_400_000).toISOString()).slice(0, 10);
  return {
    name: "", title: "", description: "", code: "", listed: true, singleUse: false,
    kind: "FLAT", amountOff: "", percentOff: "", maxDiscount: "", minOrder: "0", buyQuantity: "", freeQuantity: "",
    allKitchens: true, kitchenIds: [], menuItemIds: [], pincodes: "",
    audience: "EVERYONE", perPerson: "1", perPersonDaily: "", maxRedemptions: "",
    startsAt: `${start}T00:00`, endsAt: `${end}T23:59`, days: [], fromTime: "", untilTime: "",
    anyPayment: true, methods: [], upiApps: "", cardNetworks: [], cardBins: "", budget: "",
  };
}

export function couponToForm(terms: PromotionTerms): CouponForm {
  const who = terms.eligibility, dishes = terms.dishes, pay = terms.payment;
  const payLimits = Boolean(pay?.methods?.length || pay?.upiApps?.length || pay?.cardNetworks?.length || pay?.cardBinPrefixes?.length);
  return {
    name: terms.name, title: terms.title, description: terms.description ?? "", code: terms.code ?? "", listed: terms.listed,
    singleUse: Boolean(who?.singleUseCodes), kind: terms.discountKind, amountOff: rupeesText(terms.flatPaise),
    percentOff: terms.percentOff == null ? "" : String(terms.percentOff), maxDiscount: rupeesText(terms.maxDiscountPaise),
    minOrder: rupeesText(terms.minOrderPaise), buyQuantity: dishes?.buyQuantity == null ? "" : String(dishes.buyQuantity),
    freeQuantity: dishes?.freeQuantity == null ? "" : String(dishes.freeQuantity),
    allKitchens: !terms.kitchenIds?.length, kitchenIds: terms.kitchenIds ?? [], menuItemIds: dishes?.menuItemIds ?? [],
    pincodes: (who?.pincodePrefixes ?? []).join(", "), audience: who?.audience ?? "EVERYONE",
    perPerson: String(terms.perPersonLimit), perPersonDaily: who?.perPersonDailyLimit == null ? "" : String(who.perPersonDailyLimit),
    maxRedemptions: terms.maxRedemptions == null ? "" : String(terms.maxRedemptions),
    startsAt: instantToIstInput(terms.startsAt), endsAt: instantToIstInput(terms.endsAt), days: who?.daysOfWeek ?? [],
    fromTime: who?.fromTimeIst ?? "", untilTime: who?.untilTimeIst ?? "",
    anyPayment: !payLimits, methods: pay?.methods ?? [], upiApps: (pay?.upiApps ?? []).join(", "), cardNetworks: pay?.cardNetworks ?? [],
    cardBins: (pay?.cardBinPrefixes ?? []).join(", "), budget: rupeesText(terms.totalBudgetPaise),
  };
}

export type FormResult = { ok: true; promotion: PromotionTerms } | { ok: false; error: string };

/** The request body for create or update, or the first thing staff must fix, in plain words. */
export function formToPromotion(form: CouponForm): FormResult {
  const fail = (error: string): FormResult => ({ ok: false, error });
  const title = form.title.trim(), name = form.name.trim() || title, code = form.code.trim().toUpperCase();
  if (!title) return fail("Write the title customers see.");
  if (!form.singleUse && code && !/^[A-Z0-9]{4,20}$/.test(code)) return fail("A code is 4 to 20 capital letters or digits.");
  const minOrderPaise = toPaise(form.minOrder || "0");
  if (minOrderPaise === null) return fail("Write the minimum order in rupees (0 for none).");
  let flatPaise: number | null = null, percentOff: number | null = null, maxDiscountPaise: number | null = null;
  let buyQuantity: number | null = null, freeQuantity: number | null = null;
  if (form.kind === "FLAT") {
    flatPaise = toPaise(form.amountOff);
    if (!flatPaise) return fail("Write how many rupees the coupon takes off.");
  } else if (form.kind === "PERCENT") {
    percentOff = toInt(form.percentOff);
    if (!percentOff || percentOff < 1 || percentOff > 100) return fail("Percent off is a whole number from 1 to 100.");
    if (form.maxDiscount.trim()) {
      maxDiscountPaise = toPaise(form.maxDiscount);
      if (!maxDiscountPaise) return fail("Write the most the coupon can take off, in rupees.");
    }
  } else if (form.kind === "BUY_X_GET_Y") {
    buyQuantity = toInt(form.buyQuantity); freeQuantity = toInt(form.freeQuantity);
    if (!buyQuantity || buyQuantity < 1 || buyQuantity > 20 || !freeQuantity || freeQuantity < 1 || freeQuantity > 20) {
      return fail("Buy and free quantities are whole numbers from 1 to 20.");
    }
    if (form.menuItemIds.length === 0) return fail("Pick the dishes for Buy X get Y free in section 3.");
    if (form.maxDiscount.trim()) {
      maxDiscountPaise = toPaise(form.maxDiscount);
      if (!maxDiscountPaise) return fail("Write the most the coupon can take off, in rupees.");
    }
  } else {
    maxDiscountPaise = toPaise(form.maxDiscount);
    if (!maxDiscountPaise) return fail("Write the most of the delivery fee the coupon covers, in rupees.");
  }
  if (!form.allKitchens && form.kitchenIds.length === 0) return fail("Pick at least one kitchen, or choose All kitchens.");
  const pincodePrefixes = words(form.pincodes);
  if (pincodePrefixes.some(prefix => !/^[1-9][0-9]{2,5}$/.test(prefix))) return fail("Areas are 3 to 6 digit pincode starts, like 500 or 500081.");
  const perPersonLimit = toInt(form.perPerson);
  if (!perPersonLimit || perPersonLimit < 1 || perPersonLimit > 100) return fail("Uses per customer is a whole number from 1 to 100.");
  const daily = form.perPersonDaily.trim() ? toInt(form.perPersonDaily) : null;
  if (form.perPersonDaily.trim() && (!daily || daily < 1 || daily > perPersonLimit)) return fail("Uses per day must be at least 1 and not more than uses per customer.");
  const maxRedemptions = form.maxRedemptions.trim() ? toInt(form.maxRedemptions) : null;
  if (form.maxRedemptions.trim() && (!maxRedemptions || maxRedemptions < 1)) return fail("Total uses is a whole number above 0, or leave it empty.");
  const startsAt = istInputToInstant(form.startsAt), endsAt = istInputToInstant(form.endsAt);
  if (!startsAt || !endsAt) return fail("Pick when the coupon starts and ends.");
  if (endsAt <= startsAt) return fail("The coupon must end after it starts.");
  if (Boolean(form.fromTime) !== Boolean(form.untilTime) || (form.fromTime && form.fromTime === form.untilTime)) {
    return fail("Give both hours (from and until, different), or neither.");
  }
  const upiApps = form.anyPayment ? [] : words(form.upiApps).map(app => app.toUpperCase());
  const cardBinPrefixes = form.anyPayment ? [] : words(form.cardBins);
  const methods = form.anyPayment ? [] : form.methods as typeof paymentMethods[number][];
  const networks = form.anyPayment ? [] : form.cardNetworks as typeof cardNetworks[number][];
  if (!form.anyPayment) {
    if (methods.length === 0) return fail("Pick the payment methods, or choose Any payment.");
    if (upiApps.some(app => !/^[A-Z0-9_]{2,30}$/.test(app))) return fail("UPI apps are short names like PHONEPE or GPAY.");
    if (upiApps.length && !methods.includes("UPI")) return fail("Tick UPI to limit the coupon to some UPI apps.");
    if (cardBinPrefixes.some(bin => !/^[0-9]{4,8}$/.test(bin))) return fail("Card number starts are 4 to 8 digits.");
    if ((networks.length || cardBinPrefixes.length) && !methods.includes("CARD")) return fail("Tick Card to limit the coupon to some cards.");
  }
  const totalBudgetPaise = toPaise(form.budget);
  if (!totalBudgetPaise) return fail("Write the total budget in rupees.");
  return {
    ok: true,
    promotion: {
      name, title, description: form.description.trim() || null, code: form.singleUse || !code ? null : code,
      discountKind: form.kind, percentOff, flatPaise, maxDiscountPaise, minOrderPaise,
      kitchenIds: form.allKitchens ? [] : form.kitchenIds, fundedBy: "CRAVES", perPersonLimit, totalBudgetPaise, maxRedemptions,
      startsAt, endsAt, listed: form.listed,
      eligibility: {
        audience: form.audience, pincodePrefixes, singleUseCodes: form.singleUse, daysOfWeek: form.days as typeof weekDays[number][],
        fromTimeIst: form.fromTime || null, untilTimeIst: form.untilTime || null, perPersonDailyLimit: daily,
      },
      dishes: { menuItemIds: form.kind === "FREE_DELIVERY" ? [] : form.menuItemIds, buyQuantity, freeQuantity },
      payment: { methods, upiApps, cardNetworks: networks, cardBinPrefixes },
    },
  };
}

/* ---------- Words for staff ---------- */

export function rupees(paiseValue?: number | null): string {
  if (paiseValue == null) return "—";
  const value = paiseValue / 100;
  return `₹${value.toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 })}`;
}

export function discountText(terms: PromotionTerms): string {
  const min = terms.minOrderPaise > 0 ? ` · orders above ${rupees(terms.minOrderPaise)}` : "";
  const cap = terms.maxDiscountPaise ? `, up to ${rupees(terms.maxDiscountPaise)}` : "";
  switch (terms.discountKind) {
    case "FLAT": return `${rupees(terms.flatPaise)} off${min}`;
    case "PERCENT": return `${terms.percentOff}% off${cap}${min}`;
    case "BUY_X_GET_Y": return `Buy ${terms.dishes?.buyQuantity ?? "?"} get ${terms.dishes?.freeQuantity ?? "?"} free${cap}${min}`;
    default: return `Free delivery${cap}${min}`;
  }
}

const DAY_SHORT: Record<string, string> = { MONDAY: "Mon", TUESDAY: "Tue", WEDNESDAY: "Wed", THURSDAY: "Thu", FRIDAY: "Fri", SATURDAY: "Sat", SUNDAY: "Sun" };
const AUDIENCE_TEXT: Record<Audience, string> = { EVERYONE: "Everyone", NEW_CUSTOMERS: "New customers", LISTED_PEOPLE: "People on the list" };

export function whoText(terms: PromotionTerms, kitchenName: (id: string) => string): string {
  const who = terms.eligibility;
  const parts = [AUDIENCE_TEXT[who?.audience ?? "EVERYONE"]];
  parts.push(terms.kitchenIds?.length ? terms.kitchenIds.map(kitchenName).join(", ") : "All kitchens");
  if (who?.pincodePrefixes?.length) parts.push(`areas ${who.pincodePrefixes.join(", ")}`);
  if (who?.daysOfWeek?.length) parts.push(who.daysOfWeek.map(day => DAY_SHORT[day]).join(" "));
  if (who?.fromTimeIst && who.untilTimeIst) parts.push(`${who.fromTimeIst} – ${who.untilTimeIst}`);
  if (terms.payment?.methods?.length) parts.push(`pay by ${terms.payment.methods.join("/").toLowerCase()}`);
  return parts.join(" · ");
}

export function dateText(value?: string | null): string {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime())
    ? date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "";
}
export function timeText(value?: string | null): string {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime())
    ? date.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "";
}

/** Live means ACTIVE and inside its dates; the server's status stays ACTIVE before the start and after the end. */
export function statusLabel(coupon: { status: CouponStatus; promotion: { startsAt: string; endsAt: string } }, now = Date.now()): { label: string; tone: "live" | "draft" | "paused" | "ended" | "waiting" } {
  if (coupon.status === "DRAFT") return { label: "Draft", tone: "draft" };
  if (coupon.status === "PAUSED") return { label: "Paused", tone: "paused" };
  if (coupon.status === "ENDED") return { label: "Ended", tone: "ended" };
  if (Date.parse(coupon.promotion.endsAt) <= now) return { label: "Over", tone: "ended" };
  if (Date.parse(coupon.promotion.startsAt) > now) return { label: "Starts later", tone: "waiting" };
  return { label: "Live", tone: "live" };
}

const PROBLEM_TEXT: Record<string, string> = {
  PERCENT_NEEDS_PERCENT_OFF_ONLY: "A % off coupon needs only the percent (and an optional most-off).",
  FLAT_NEEDS_FLAT_PAISE_ONLY: "A ₹ off coupon needs only the amount off.",
  BUY_X_GET_Y_NEEDS_DISHES_AND_QUANTITIES_ONLY: "Buy X get Y free needs the dishes and both quantities.",
  FREE_DELIVERY_NEEDS_A_CAP_AND_NO_AMOUNT_OR_DISHES: "Free delivery needs the most it covers, and no dishes.",
  QUANTITIES_ONLY_FOR_BUY_X_GET_Y: "Buy and free quantities are only for Buy X get Y free.",
  UPI_APPS_NEED_UPI: "Tick UPI to limit the coupon to some UPI apps.",
  CARD_TERMS_NEED_CARD: "Tick Card to limit the coupon to some cards.",
  ENDS_BEFORE_START: "The coupon must end after it starts.",
  SINGLE_USE_CODES_NEED_NO_SHARED_CODE: "Single-use codes can't have a shared code too.",
  TIME_WINDOW_NEEDS_DIFFERENT_START_AND_END: "Give both hours (from and until, different), or neither.",
  DAILY_LIMIT_ABOVE_PERSON_LIMIT: "Uses per day can't be more than uses per customer.",
};
const CODE_TEXT: Record<string, string> = {
  VERSION_MISMATCH: "Someone changed this coupon since you opened it. Go back to the list and open it again.",
  PROMOTION_ENDED: "This coupon has ended and can't change. Make a new one.",
  INVALID_STATUS_CHANGE: "That status change isn't possible from here.",
  TERMS_FROZEN: "This coupon has been live, so only the title, description, list setting, end date, budget and total uses can change.",
  PROMOTION_HAS_CODES: "Single-use codes were made for this coupon, so it stays single-use.",
  PROMOTION_WINDOW_OVER: "The end date has passed. Move the end date later first.",
  BELOW_COMMITTED: "More has already been used or held than this budget or total allows.",
  UNKNOWN_KITCHEN: "One of the kitchens is not in the catalog any more. Pick the kitchens again.",
  CODE_IN_USE: "Another coupon already uses this code. Pick a different code.",
};

/** The upstream error body (code, message, details) in plain words. */
export function problemText(body: unknown, fallback: string): string {
  if (!body || typeof body !== "object") return fallback;
  const { code, message, details } = body as { code?: unknown; message?: unknown; details?: unknown };
  if (code === "INVALID_PROMOTION" && Array.isArray(details)) {
    const known = details.map(detail => PROBLEM_TEXT[String(detail)]).filter(Boolean);
    if (known.length) return known.join(" ");
  }
  if (typeof code === "string" && CODE_TEXT[code]) return CODE_TEXT[code];
  return typeof message === "string" && message ? message : fallback;
}
