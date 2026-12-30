/** The admin centre's Follow-up calls page: what user-chef-service's ChefFollowupController returns, checked field by field. */
export type FollowUpCall = { placedAt: string; answered: boolean; outcome: string | null; feedback: string | null; language: string | null; step: string | null };
export type FollowUpPerson = {
  identityId: string; name: string | null; phoneNumber: string | null; step: string | null; lastActivityAt: string | null;
  stopped: boolean; nextCallAt: string | null; note: string | null; calls: FollowUpCall[];
  /** False for someone who has submitted since we rang them: nothing more to plan or stop. */
  open: boolean;
};
export type FollowUpPage = { active: boolean; window: string; people: FollowUpPerson[]; finished: FollowUpPerson[] };
export type FollowUpGroup = "help" | "queue" | "talked" | "unanswered" | "closed";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const text = (value: unknown, max: number) => typeof value === "string" && value.trim() && value.length <= max ? value.trim() : null;
const instant = (value: unknown) => typeof value === "string" && value.length <= 40 && Number.isFinite(Date.parse(value)) ? value : null;

function call(value: unknown): FollowUpCall | null {
  const raw = value as Record<string, unknown> | null;
  const placedAt = instant(raw?.placedAt);
  return raw && placedAt ? { placedAt, answered: raw.answered === true, outcome: text(raw.outcome, 40), feedback: text(raw.feedback, 1000), language: text(raw.language, 10), step: text(raw.step, 40) } : null;
}

function person(value: unknown, open: boolean): FollowUpPerson | null {
  const raw = value as Record<string, unknown> | null;
  const identityId = text(raw?.identityId, 36);
  if (!raw || !identityId || !UUID.test(identityId) || !Array.isArray(raw.calls) || raw.calls.length > 50) return null;
  const calls = raw.calls.map(call);
  if (calls.some(item => item === null)) return null;
  const name = open ? [text(raw.firstName, 120), text(raw.lastName, 120)].filter(Boolean).join(" ") || null : text(raw.name, 120);
  return { identityId, name, phoneNumber: text(raw.phoneNumber, 24), open, calls: calls as FollowUpCall[],
    step: raw.reviewStatus === "MORE_INFORMATION_REQUIRED" ? "changes-requested" : text(raw.step, 40), lastActivityAt: instant(raw.lastActivityAt),
    stopped: raw.stopped === true, nextCallAt: instant(raw.nextCallAt), note: text(raw.note, 120) };
}

export function parseFollowUpPage(value: unknown): FollowUpPage | null {
  const raw = value as Record<string, unknown> | null;
  if (!raw || !Array.isArray(raw.people) || !Array.isArray(raw.finished) || raw.people.length > 1000 || raw.finished.length > 5000) return null;
  const people = raw.people.map(item => person(item, true)), finished = raw.finished.map(item => person(item, false));
  if (people.some(item => item === null) || finished.some(item => item === null)) return null;
  return { active: raw.active === true, window: text(raw.window, 60) ?? "", people: people as FollowUpPerson[], finished: finished as FollowUpPerson[] };
}

const STEPS: Record<string, string> = {
  "signed-in": "Signed in, form not started", personal: "Basic details and email code", kitchen: "Kitchen details",
  "kitchen-photos": "Kitchen photos", fssai: "FSSAI licence", documents: "ID proof", review: "Only Submit is left",
  "changes-requested": "Sent back for changes",
};
export const stepWords = (step: string | null) => step ? STEPS[step] ?? step : "Not known";

const OUTCOMES: Record<string, string> = {
  WILL_COMPLETE: "Will finish the application", NEEDS_HELP: "Needs help from the team", CALL_LATER: "Asked for a call at another time",
  JUST_LOOKING: "Was only looking", NOT_INTERESTED: "Not interested", WRONG_NUMBER: "Wrong number",
  DO_NOT_CALL: "Asked not to be called", NOT_PLACED: "The call could not be placed",
};
/** What one call came to, in the words the page shows. */
export const callResult = (item: FollowUpCall) => item.outcome ? OUTCOMES[item.outcome] ?? item.outcome
  : item.answered ? "Picked up; the call ended before a result was saved" : "No answer";

/** The last call that really rang (one Exotel never took is not a call the person got). */
export const lastCall = (item: FollowUpPerson) => item.calls.findLast(entry => entry.outcome !== "NOT_PLACED") ?? null;

/**
 * Which list a person is in. "help" comes first because it is the only one that needs a person on the team:
 * they told the assistant they are stuck.
 */
export function followUpGroup(item: FollowUpPerson): FollowUpGroup {
  const last = lastCall(item);
  if (last?.outcome === "NEEDS_HELP") return "help";
  if (!item.open || !item.nextCallAt) return last || item.stopped ? "closed" : "queue";
  if (!last) return "queue";
  return last.answered ? "talked" : "unanswered";
}
