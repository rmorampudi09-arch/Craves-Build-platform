import { z } from "zod";
import { wholeNumber, type Checked } from "@/features/admin/advanced/lib/advanced-admin";
import { weekDays } from "@/features/admin/coupons/lib/coupon-contract";
import { amountToPaise, rupeesToPaise } from "@/features/admin/fleet/lib/fleet-common";
import { formatPaise, paiseToRupees } from "@/features/admin/fleet/lib/payout-contract";

/* Office meals: companies that pay part of their people's meals (advanced-features-service, module corporatemeals). Money is whole paise; times are India time. */

const uuid = z.string().uuid();
const paise = z.number().int();
const time = z.string().max(20);
const termsSchema = z.object({
  sharePercent: z.number().int(), maxPerMealPaise: paise, mealsPerDay: z.number().int(), mealDays: z.array(z.enum(weekDays)).max(7),
  windowStart: time, windowEnd: time, monthlyBudgetPaise: paise, memberMonthlyCapPaise: paise.nullish(), paymentTermsDays: z.number().int(),
});
export type CompanyTerms = z.infer<typeof termsSchema>;
export const companySchema = z.object({
  id: uuid, name: z.string(), seatLimit: z.number().int(), members: z.number().int(), status: z.enum(["ACTIVE", "SUSPENDED"]), terms: termsSchema.nullish(),
  version: z.number().int(), month: z.string().max(10), monthCommittedPaise: paise,
});
export type Company = z.infer<typeof companySchema>;
export const companiesSchema = z.array(companySchema);
export const memberSchema = z.object({ personId: uuid, displayName: z.string(), role: z.enum(["MEMBER", "MANAGER"]) });
export const statementSchema = z.object({
  companyId: uuid, month: z.string().max(10), dueDate: z.string().max(20).nullish(), meals: z.number().int(), teamMeals: z.number().int(),
  subtotalPaise: paise, companySharePaise: paise,
  people: z.array(z.object({ personId: uuid, displayName: z.string().nullish(), meals: z.number().int(), teamMeals: z.number().int(), companySharePaise: paise })),
});
export type Statement = z.infer<typeof statementSchema>;
export const chargeSchema = z.object({ id: uuid, companyId: uuid, companySharePaise: paise, status: z.enum(["RESERVED", "CONFIRMED", "RELEASED", "VOIDED"]) });

export const isUuid = (text: string) => uuid.safeParse(text.trim()).success;
/** The service's nil id: the person erased their data, the money stays on the statement. */
export const ERASED_PERSON = "00000000-0000-0000-0000-000000000000";

export function companyBody(name: string, seats: string): Checked<{ name: string; seatLimit: number }> {
  const seatLimit = wholeNumber(seats, 1, 100_000);
  if (!name.trim()) return { ok: false, error: "Write the company's name." };
  if (seatLimit === null) return { ok: false, error: "Seats is a whole number from 1 to 100000." };
  return { ok: true, body: { name: name.trim(), seatLimit } };
}

export type TermsForm = {
  sharePercent: string; maxPerMeal: string; mealsPerDay: string; mealDays: string[]; windowStart: string; windowEnd: string;
  monthlyBudget: string; memberCap: string; paymentDays: string;
};
export function termsToForm(terms?: CompanyTerms | null): TermsForm {
  if (!terms) return { sharePercent: "", maxPerMeal: "", mealsPerDay: "", mealDays: [], windowStart: "", windowEnd: "", monthlyBudget: "", memberCap: "", paymentDays: "" };
  return {
    sharePercent: String(terms.sharePercent), maxPerMeal: paiseToRupees(terms.maxPerMealPaise), mealsPerDay: String(terms.mealsPerDay), mealDays: terms.mealDays,
    windowStart: terms.windowStart.slice(0, 5), windowEnd: terms.windowEnd.slice(0, 5), monthlyBudget: paiseToRupees(terms.monthlyBudgetPaise),
    memberCap: terms.memberMonthlyCapPaise == null ? "" : paiseToRupees(terms.memberMonthlyCapPaise), paymentDays: String(terms.paymentTermsDays),
  };
}

/** The company's terms to send, or the first thing to fix. A budget can be up to 9 rupee digits (99 crore). */
export function termsBody(form: TermsForm): Checked<CompanyTerms> {
  const fail = (error: string) => ({ ok: false, error }) as const;
  const sharePercent = wholeNumber(form.sharePercent, 1, 100);
  if (sharePercent === null) return fail("The company's part is a whole number from 1 to 100 percent.");
  const maxPerMealPaise = rupeesToPaise(form.maxPerMeal);
  if (!maxPerMealPaise || maxPerMealPaise > 10_000_000) return fail("Write the most the company pays for one meal in rupees, up to 100000.");
  const mealsPerDay = wholeNumber(form.mealsPerDay, 1, 5);
  if (mealsPerDay === null) return fail("Meals a day for each person is a whole number from 1 to 5.");
  const mealDays = weekDays.filter(day => form.mealDays.includes(day));
  if (mealDays.length === 0) return fail("Pick at least one day.");
  const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!clock.test(form.windowStart) || !clock.test(form.windowEnd)) return fail("Pick the start and end time.");
  if (form.windowStart >= form.windowEnd) return fail("The start time must be before the end time, on the same day.");
  const monthlyBudgetPaise = amountToPaise(form.monthlyBudget, 9);
  if (!monthlyBudgetPaise) return fail("Write the company's budget for a month in rupees.");
  const memberMonthlyCapPaise = form.memberCap.trim() ? amountToPaise(form.memberCap, 9) : null;
  if (form.memberCap.trim() && !memberMonthlyCapPaise) return fail("Write the most for one person in a month in rupees, or leave it empty.");
  const paymentTermsDays = wholeNumber(form.paymentDays, 0, 120);
  if (paymentTermsDays === null) return fail("Days to pay is a whole number from 0 to 120.");
  return { ok: true, body: { sharePercent, maxPerMealPaise, mealsPerDay, mealDays, windowStart: form.windowStart, windowEnd: form.windowEnd,
    monthlyBudgetPaise, memberMonthlyCapPaise, paymentTermsDays } };
}

export const termsText = (terms?: CompanyTerms | null) => terms
  ? `Pays ${terms.sharePercent}%, up to ${formatPaise(terms.maxPerMealPaise)} a meal` : "No terms yet: pays for nothing";
