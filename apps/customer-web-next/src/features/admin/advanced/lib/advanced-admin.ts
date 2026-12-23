import { useEffect, useState } from "react";
import { z } from "zod";
import { adminFetch } from "@/features/admin/shell/lib/admin-renewal";

/*
 * What Order problems, Partner offers and Office meals share: calls to advanced-features-service through
 * /api/admin/advanced (only the calls in STAFF_OPERATIONS), its refusals in plain words, and who may change things.
 */

const PROBLEM_TEXT: Record<string, string> = {
  ACCESS_DENIED: "Your admin role can't do this. Nothing was changed.",
  ADMIN_ACCESS_REQUIRED: "This account does not have administrator access.",
  SESSION_EXPIRED: "Administrator session expired. Sign in again.",
  SESSION_RECONNECTING: "Reconnecting your sign-in. Wait a moment, then try again.",
  SESSION_RENEWED_RETRY_REQUIRED: "Your sign-in was renewed, so nothing was saved yet. Try again.",
  ADVANCED_UNAVAILABLE: "The service did not answer. Refresh to see whether your change was saved before you try again.",
  FEATURE_DISABLED: "This feature is switched off on the server. Nothing was changed.",
  FEATURE_UNAVAILABLE: "This feature is not working right now. Nothing was changed. Try again shortly.",
  FEATURE_BUSY: "This feature is busy. Nothing was changed. Try again in a moment.",
  FEATURE_NOT_AVAILABLE: "This feature is not on the server yet.",
  INVALID_RESPONSE: "The server sent something this page can't read. Refresh the page.",
  VALIDATION_FAILED: "The server refused these details. Check each field and try again.",
  BLANK_TEXT: "Write something in every text field; spaces alone don't count.",
  VERSION_MISMATCH: "Someone changed this since you opened it. Go back to the list and open it again.",
  // Order problems
  OWN_CASE: "This is about your own order or kitchen, so another staff member must decide it.",
  DISPUTE_DECIDED: "This problem was already decided, or the customer took it back.",
  DISPUTE_NOT_FOUND: "This problem is no longer there. Refresh the list.",
  REFUND_ABOVE_REFUNDABLE: "The refund is more than can be given back for this order.",
  REFUND_ONLY_WHEN_RESOLVED: "A refund goes only with Accept.",
  // Rules
  POLICY_CHANGED: "Someone saved these rules at the same moment. Refresh the page and check them.",
  POLICY_IMPOSSIBLE: "The notice is longer than how far ahead people can book.",
  // Partner offers
  INVALID_OFFER: "The server refused this offer. Check the link (https, no spaces) and the dates.",
  OFFER_NOT_FOUND: "This offer is no longer there. Go back to the list.",
  OFFER_NOT_DRAFT: "Only a draft can be edited. End this offer and make a new one.",
  OFFER_STATUS: "The offer's status changed since you opened it. Go back to the list and open it again.",
  OFFER_OVER: "The offer's end date has passed, so it can't go live.",
  // Office meals
  COMPANY_NOT_FOUND: "This company is no longer there. Go back to the list.",
  SEATS_BELOW_MEMBERS: "The company already has more people than that. Choose more seats.",
  COMPANY_FULL: "The company has no free seats. Add seats first.",
  IN_ANOTHER_COMPANY: "This person belongs to another company. They must leave it first.",
  INVALID_MEAL_WINDOW: "The start time must be before the end time, on the same day.",
  CHARGE_NOT_FOUND: "No company payment has this id.",
};

/** The service's refusal code in plain words. An unknown code is shown, so it can be passed on to the tech team. */
export const problemText = (code: string) => PROBLEM_TEXT[code] ?? `Something went wrong (${code}). Refresh and check before you try again.`;

export class StaffCallError extends Error {
  readonly code: string;
  constructor(code: string) { super(problemText(code)); this.code = code; }
}
export const errorText = (error: unknown) => error instanceof StaffCallError ? error.message : problemText("PAGE_ERROR");

/** Reads one answer of the service; the input is always unchecked JSON. */
export type AnswerSchema<T> = z.ZodType<T, z.ZodTypeDef, unknown>;

/** One staff call: the parsed answer, or a StaffCallError whose message can be shown as it is. */
export async function staffCall<T>(path: string, schema: AnswerSchema<T>, method: "GET" | "POST" | "PUT" = "GET", body?: unknown): Promise<T> {
  const response = await adminFetch(`/api/admin/advanced/${path}`, method === "GET" ? { cache: "no-store" }
    : { cache: "no-store", method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  if (!response) throw new StaffCallError("ADVANCED_UNAVAILABLE");
  const answer: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const code = answer && typeof answer === "object" ? (answer as { code?: unknown }).code : null;
    throw new StaffCallError(typeof code === "string" ? code : "ADVANCED_REQUEST_FAILED");
  }
  const parsed = schema.safeParse(answer);
  if (!parsed.success) throw new StaffCallError("INVALID_RESPONSE");
  return parsed.data;
}

const rightsSchema = z.object({ orderProblems: z.boolean(), partnerOffers: z.boolean(), officeMeals: z.boolean() });

/** Whether this person may change things on a screen, and what to tell them when not. The service checks every change itself. */
export function useStaffRight(screen: keyof z.infer<typeof rightsSchema>): { canChange: boolean; note: string } {
  const [right, setRight] = useState({ canChange: false, note: "" });
  useEffect(() => {
    staffCall("rights", rightsSchema)
      .then(rights => setRight({ canChange: rights[screen], note: rights[screen] ? "" : "Your admin role can look here but not change anything." }))
      .catch(() => setRight({ canChange: false, note: "Your admin role could not be checked. Refresh the page to make changes." }));
  }, [screen]);
  return right;
}

export type Checked<T> = { ok: true; body: T } | { ok: false; error: string };

/** A whole number as typed, or null when it is not one from min to max. */
export function wholeNumber(text: string, min: number, max: number): number | null {
  const value = /^\d{1,9}$/.test(text.trim()) ? Number(text.trim()) : null;
  return value !== null && value >= min && value <= max ? value : null;
}
