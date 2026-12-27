import { z } from "zod";

const text = z.string().max(400).nullable();
export const deskChefSchema = z.object({
  identityId: z.string().uuid(), applicationId: z.string().uuid().nullable(), firstName: text, lastName: text, phoneNumber: text, email: text,
  kitchenName: text, city: text, status: z.enum(["REGISTRATION", "FSSAI_MISSING", "FSSAI_TO_VERIFY", "COMPLETED"]), step: text, fssaiNumber: text,
  startedAt: z.string().datetime({ offset: true }), lastActivityAt: z.string().datetime({ offset: true }), completedAt: z.string().datetime({ offset: true }).nullable(),
  // The agents' star: ready to start the licence application. Absent from a backend older than the star.
  ready: z.boolean().optional(),
});
export type DeskChef = z.infer<typeof deskChefSchema>;
export const deskChefsSchema = z.array(deskChefSchema).max(5000);

const detail = z.union([z.string().max(2500), z.number(), z.boolean()]).nullable().optional();
export const deskChefDetailsSchema = z.object({
  chef: deskChefSchema,
  details: z.record(z.string().max(40), detail).nullable(),
  documents: z.array(z.object({ id: z.string().uuid(), type: z.string().max(40), fileName: z.string().max(300), contentType: z.string().max(100).nullable(), status: z.string().max(40) })).max(40),
  blockedBy: z.string().max(400).nullable(),
});
export type DeskChefDetails = z.infer<typeof deskChefDetailsSchema>;

export const chefName = (chef: Pick<DeskChef, "firstName" | "lastName">) => [chef.firstName, chef.lastName].filter(Boolean).join(" ") || "Name not entered yet";
export const isCompleted = (chef: DeskChef) => chef.status === "COMPLETED";

/** The six bars of "Where chefs are now", in the order a chef moves through them. */
export const STAGES = [
  { key: "started", label: "Registration started" },
  { key: "kitchen", label: "Kitchen details or photos pending" },
  { key: "proof", label: "ID proof or submission pending" },
  { key: "fssai-missing", label: "FSSAI number not given" },
  { key: "fssai-verify", label: "FSSAI number to verify" },
  { key: "completed", label: "Completed" },
] as const;
export type StageKey = (typeof STAGES)[number]["key"];

export function stageOf(chef: DeskChef): StageKey {
  if (chef.status === "COMPLETED") return "completed";
  if (chef.status === "FSSAI_TO_VERIFY") return "fssai-verify";
  if (chef.status === "FSSAI_MISSING") return "fssai-missing";
  if (chef.step === "kitchen" || chef.step === "kitchen-photos") return "kitchen";
  if (chef.step === "documents" || chef.step === "review") return "proof";
  return "started";
}

const STEP_WORDS: Record<string, string> = {
  "signed-in": "Signed in, form not started", personal: "Personal details pending", kitchen: "Kitchen details pending",
  "kitchen-photos": "Kitchen photos pending", documents: "ID proof pending", review: "Ready to submit",
};
/** What the list shows for a chef: the exact step for an unfinished registration. */
export function statusWords(chef: DeskChef): string {
  if (chef.status === "COMPLETED") return "Kitchen set, FSSAI verified";
  if (chef.status === "FSSAI_TO_VERIFY") return "FSSAI number to verify";
  if (chef.status === "FSSAI_MISSING") return "FSSAI number not given";
  return STEP_WORDS[chef.step ?? ""] ?? "Registration started";
}

export function stageCounts(chefs: readonly DeskChef[]) {
  return STAGES.map((stage) => ({ ...stage, count: chefs.filter((chef) => stageOf(chef) === stage.key).length }));
}

/** A zero-based axis with whole-number ticks: the top tick is at or above the largest value, so heights are true to the numbers. */
export function axis(max: number): { top: number; ticks: number[] } {
  const step = max <= 8 ? 1 : Math.ceil(max / 5);
  const top = Math.max(step, Math.ceil(max / step) * step);
  return { top, ticks: Array.from({ length: top / step + 1 }, (_, index) => index * step) };
}

const WEEK = 7 * 24 * 3600_000;
const IST = 330 * 60_000;
/** Totals at the end of each of the last `count` weeks (Monday to Sunday, India time); the last one is the week of `now`. */
export function growth(chefs: readonly DeskChef[], now: Date, count = 6): { label: string; all: number; completed: number; inProgress: number }[] {
  // 1 Jan 1970 was a Thursday; shifting by three days puts week boundaries on Monday 00:00 India time.
  const shifted = now.getTime() + IST - 4 * 24 * 3600_000;
  const thisMonday = Math.floor(shifted / WEEK) * WEEK + 4 * 24 * 3600_000 - IST;
  return Array.from({ length: count }, (_, index) => {
    const start = thisMonday - (count - 1 - index) * WEEK;
    const end = start + WEEK;
    const all = chefs.filter((chef) => Date.parse(chef.startedAt) < end).length;
    const completed = chefs.filter((chef) => chef.completedAt !== null && Date.parse(chef.completedAt) < end).length;
    const label = new Date(start + IST).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
    return { label, all, completed, inProgress: all - completed };
  });
}

export const indiaDate = (iso: string | null) => iso === null ? "" : new Date(Date.parse(iso) + IST).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** One CSV cell: quoted, and a leading = + - @ made harmless so a spreadsheet never runs a chef's text as a formula. */
export function csvCell(value: string | number | null): string {
  let cell = value === null ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(cell)) cell = `'${cell}`;
  return `"${cell.replace(/"/g, '""')}"`;
}

export function chefsCsv(chefs: readonly DeskChef[]): string {
  const rows: (string | number | null)[][] = [["Name", "Phone", "Email", "Kitchen", "City", "Status", "FSSAI number", "Started", "Last active", "Completed"],
    ...chefs.map((chef) => [chefName(chef), chef.phoneNumber, chef.email, chef.kitchenName, chef.city, statusWords(chef), chef.fssaiNumber,
      indiaDate(chef.startedAt), indiaDate(chef.lastActivityAt), indiaDate(chef.completedAt)])];
  // The byte-order mark tells Excel the file is UTF-8, so Telugu names open intact.
  return "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}

/** True for the roles the desk's backend lets in. */
export const hasDeskAccess = (roles: readonly string[]) => roles.includes("FSSAI_ADMIN") || roles.includes("PLATFORM_ADMIN");
