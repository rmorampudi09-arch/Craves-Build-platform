import { deletionCopy } from "@/features/account-deletion/domain/deletion-copy";
import type { DeletionScope, DeletionSide, DeletionView } from "@/features/account-deletion/domain/deletion-types";

export function formatDeletionDate(iso: string, style: "short" | "long", timeZone?: string): string {
  const date = new Date(iso);
  // A bad date from the server must not crash the page; callers treat '' as no date.
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", ...(style === "long" ? { year: "numeric" } : {}), timeZone }).format(date);
}

export type EntryState =
  | { kind: "start" }
  | { kind: "inReview" | "scheduled" | "waiting" | "erasing" | "declined"; view: DeletionView };

export function entryStateFor(latest: DeletionView | null): EntryState {
  switch (latest?.status) {
    case "PENDING_REVIEW": return { kind: "inReview", view: latest };
    case "SCHEDULED": return { kind: "scheduled", view: latest };
    case "WAITING_ON_OPEN_ITEMS": return { kind: "waiting", view: latest };
    case "ERASING": return { kind: "erasing", view: latest };
    case "REJECTED": return { kind: "declined", view: latest };
    // none, CANCELLED and COMPLETED: nothing open, the person can start again
    default: return { kind: "start" };
  }
}

export type ScopeChoice = { scope: DeletionScope; title: string; subtitle: string };
export type ScopePlan =
  | { kind: "direct"; scope: DeletionScope }
  /** rider: the choice is a delivery partner's (no chef side), so the chooser speaks of delivering, not of a kitchen. */
  | { kind: "choose"; options: ScopeChoice[]; riderNote: boolean; rider?: true };

/** What to ask the person: only the sides the account has, narrowed to the one they are signed in on; all of them when the page cannot tell (the explainer's sign-in link). */
export function scopePlanFor(roles: readonly string[], side: DeletionSide): ScopePlan {
  const isChef = roles.includes("CHEF");
  const isRider = roles.includes("RIDER");
  // A delivery partner (no chef side) chooses: the customer side only, or the whole account, which Craves reviews.
  // From the customer settings it stays the customer side, as before. The wider scope is never a default.
  if (!isChef && isRider && side !== "customer") {
    const { customerSide, whole } = deletionCopy.riderChooser;
    return {
      kind: "choose",
      rider: true,
      riderNote: false,
      options: [...(roles.includes("CUSTOMER") ? [{ scope: "CUSTOMER" as const, ...customerSide }] : []), { scope: "ALL" as const, ...whole }],
    };
  }
  // No chef side: the customer account is the whole account, whatever side the page says.
  if (!isChef) return { kind: "direct", scope: isRider ? "CUSTOMER" : "ALL" };
  const { chefSide, customerSide, whole } = deletionCopy.chooser;
  const sides: ScopeChoice[] = [
    ...(side !== "chef" && roles.includes("CUSTOMER") ? [{ scope: "CUSTOMER" as const, ...customerSide }] : []),
    ...(side !== "customer" ? [{ scope: "CHEF" as const, ...chefSide }] : []),
  ];
  // A rider account is not deleted on the website, so the whole account is never offered.
  const options = isRider ? sides : [...sides, { scope: "ALL" as const, ...whole }];
  // Nothing left on the page's side (a chef and rider with no customer side): ask as if the side were unknown.
  if (options.length === 0 && side) return scopePlanFor(roles, null);
  return { kind: "choose", options, riderNote: isRider };
}

export type SummaryKind = "customerAll" | "customerSide" | "chefSide" | "chefAll" | "riderAll";

export function summaryKindFor(scope: DeletionScope, roles: readonly string[]): SummaryKind {
  if (scope === "CHEF") return "chefSide";
  if (scope === "CUSTOMER") return "customerSide";
  if (roles.includes("CHEF")) return "chefAll";
  return roles.includes("RIDER") ? "riderAll" : "customerAll";
}

/** The code the server answers an order or meal plan with while a deletion request is open. */
export const isDeletionPaused = (code: string | null | undefined): boolean => code === "ACCOUNT_DELETION_PENDING";
