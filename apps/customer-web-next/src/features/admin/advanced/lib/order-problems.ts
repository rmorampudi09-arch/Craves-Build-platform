import { z } from "zod";
import type { Checked } from "@/features/admin/advanced/lib/advanced-admin";
import { formatPaise } from "@/features/admin/fleet/lib/payout-contract";
import { rupeesToPaise } from "@/features/admin/fleet/lib/fleet-common";

/* Order problems: a customer's dispute about a paid order that is over (advanced-features-service, module trust). Money is whole paise. */

export const PROBLEM_FILTERS = [
  { id: "OPEN", label: "Open" }, { id: "RESOLVED", label: "Accepted" }, { id: "REJECTED", label: "Rejected" }, { id: "WITHDRAWN", label: "Taken back" },
] as const;
export type ProblemStatus = typeof PROBLEM_FILTERS[number]["id"];

const when = z.string().max(64);
export const orderProblemSchema = z.object({
  dispute: z.object({
    id: z.string().uuid(), orderId: z.string().uuid(), category: z.string().max(40), description: z.string(), claimedPaise: z.number().int().nullish(),
    orderValuePaise: z.number().int(), refundablePaise: z.number().int(), chefStatement: z.string().nullish(), chefRespondedAt: when.nullish(),
    status: z.enum(["OPEN", "RESOLVED", "REJECTED", "WITHDRAWN"]), refundPaise: z.number().int().nullish(), decisionNote: z.string().nullish(),
    decidedAt: when.nullish(), version: z.number().int(), createdAt: when,
  }),
}).transform(item => item.dispute);
export type OrderProblem = z.infer<typeof orderProblemSchema>;
export const orderProblemsSchema = z.array(orderProblemSchema);
/** The service answers at most this many, oldest first. */
export const PROBLEM_LIMIT = 100;

const CATEGORY_TEXT: Record<string, string> = {
  MISSING_ITEMS: "Missing items", WRONG_ITEMS: "Wrong items", QUALITY: "Food quality", FOOD_SAFETY: "Food safety", NOT_DELIVERED: "Not delivered",
  LATE: "Late", OVERCHARGED: "Charged too much", REFUND_ISSUE: "Refund problem", OTHER: "Something else",
};
export const categoryText = (category: string) => CATEGORY_TEXT[category] ?? "Something else";

export type DecisionForm = { outcome: "" | "RESOLVED" | "REJECTED"; refund: string; note: string };
export type Decision = { outcome: "RESOLVED" | "REJECTED"; refundPaise: number | null; note: string; expectedVersion: number };

/** What to send for this decision, or the first thing to fix. */
export function decisionBody(form: DecisionForm, problem: OrderProblem): Checked<Decision> {
  if (!form.outcome) return { ok: false, error: "Choose Accept or Reject." };
  let refundPaise: number | null = null;
  if (form.outcome === "RESOLVED" && form.refund.trim()) {
    refundPaise = rupeesToPaise(form.refund);
    if (!refundPaise) return { ok: false, error: "Write the refund in rupees, like 120 or 120.50, or leave it empty for no refund." };
    if (refundPaise > problem.refundablePaise) return { ok: false, error: `The most that can be refunded for this order is ${formatPaise(problem.refundablePaise)}.` };
  }
  const note = form.note.trim();
  if (!note || note.length > 500) return { ok: false, error: "Write a note of up to 500 letters. The customer and the chef both see it." };
  return { ok: true, body: { outcome: form.outcome, refundPaise, note, expectedVersion: problem.version } };
}
