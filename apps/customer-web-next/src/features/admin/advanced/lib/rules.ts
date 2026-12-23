import { z } from "zod";
import { wholeNumber, type AnswerSchema, type Checked } from "@/features/admin/advanced/lib/advanced-admin";

/* Two rules staff must save once before customers can use a feature. The server has no default for them: "not set" means closed. */

type RuleForm = Record<string, string>;
export type Rule = {
  title: string;
  /** Shown while the rule was never saved. */
  closedText: string;
  notSetCode: string;
  readPath: string;
  savePath: string;
  fields: readonly { key: string; label: string; hint: string }[];
  /** The service's answer as the form's text. */
  schema: AnswerSchema<RuleForm>;
  toBody: (form: RuleForm) => Checked<Record<string, number>>;
};

export const reportDaysRule: Rule = {
  title: "Days a customer has to report a problem",
  closedText: "Not set yet: customers can't report order problems until this is saved.",
  notSetCode: "DISPUTE_POLICY_NOT_SET", readPath: "trust/disputes/policy", savePath: "trust/admin/disputes/policy",
  fields: [{ key: "days", label: "Days after the order finished", hint: "1 to 90. Suggested: 3 days." }],
  // The service counts hours; this page always saves whole days.
  schema: z.object({ windowHours: z.number().int() }).transform(rule => ({ days: String(rule.windowHours / 24) })),
  toBody: form => {
    const days = wholeNumber(form.days ?? "", 1, 90);
    return days === null ? { ok: false, error: "Days is a whole number from 1 to 90." } : { ok: true, body: { windowHours: days * 24 } };
  },
};

export const partyOrderRule: Rule = {
  title: "Party order rules",
  closedText: "Party orders are closed until these rules are saved.",
  notSetCode: "BULK_POLICY_NOT_SET", readPath: "bulk-orders/policy", savePath: "bulk-orders/admin/policy",
  fields: [
    { key: "minPortions", label: "Smallest party order (portions)", hint: "1 to 10000. Suggested: 10 portions." },
    { key: "minLeadHours", label: "Notice the kitchen needs (hours)", hint: "0 to 720. Suggested: 24 hours." },
    { key: "maxDaysAhead", label: "How far ahead people can book (days)", hint: "1 to 365. Suggested: 30 days." },
    { key: "depositPercent", label: "Paid when booking (%)", hint: "0 to 100. Suggested: 100% paid when booking." },
  ],
  schema: z.object({ minPortions: z.number().int(), minLeadHours: z.number().int(), maxDaysAhead: z.number().int(), depositPercent: z.number().int() })
    .transform(rule => Object.fromEntries(Object.entries(rule).map(([key, value]) => [key, String(value)]))),
  toBody: form => {
    const minPortions = wholeNumber(form.minPortions ?? "", 1, 10_000);
    if (minPortions === null) return { ok: false, error: "The smallest party order is a whole number from 1 to 10000 portions." };
    const minLeadHours = wholeNumber(form.minLeadHours ?? "", 0, 720);
    if (minLeadHours === null) return { ok: false, error: "The notice is a whole number from 0 to 720 hours." };
    const maxDaysAhead = wholeNumber(form.maxDaysAhead ?? "", 1, 365);
    if (maxDaysAhead === null) return { ok: false, error: "How far ahead is a whole number from 1 to 365 days." };
    if (minLeadHours > maxDaysAhead * 24) return { ok: false, error: "The notice is longer than how far ahead people can book." };
    const depositPercent = wholeNumber(form.depositPercent ?? "", 0, 100);
    if (depositPercent === null) return { ok: false, error: "The part paid when booking is a whole number from 0 to 100." };
    return { ok: true, body: { minPortions, minLeadHours, maxDaysAhead, depositPercent } };
  },
};
