import { describe, expect, it } from "vitest";
import { axis, chefsCsv, csvCell, growth, stageCounts, stageOf, statusWords, type DeskChef } from "./desk-data";

const chef = (over: Partial<DeskChef>): DeskChef => ({ identityId: "0d0e0f10-1112-4314-8516-171819202122", applicationId: null, firstName: "Kavitha", lastName: "Naidu",
  phoneNumber: "+919000000108", email: null, kitchenName: null, city: "Hyderabad", status: "REGISTRATION", step: "personal", fssaiNumber: null,
  startedAt: "2026-12-08T13:11:00Z", lastActivityAt: "2026-12-23T05:35:00Z", completedAt: null, ...over });

describe("FSSAI desk numbers", () => {
  it("puts every chef in exactly one stage and words the unfinished step", () => {
    const chefs = [chef({ step: "signed-in" }), chef({ step: "kitchen-photos" }), chef({ step: "review" }), chef({ status: "FSSAI_MISSING", step: "waiting" }),
      chef({ status: "FSSAI_TO_VERIFY", step: "approved" }), chef({ status: "COMPLETED", step: "approved", completedAt: "2026-12-20T00:00:00Z" })];
    expect(chefs.map(stageOf)).toEqual(["started", "kitchen", "proof", "fssai-missing", "fssai-verify", "completed"]);
    expect(stageCounts(chefs).reduce((sum, stage) => sum + stage.count, 0)).toBe(chefs.length);
    expect(statusWords(chefs[1])).toBe("Kitchen photos pending");
    expect(statusWords(chef({ step: "something-new" }))).toBe("Registration started");
  });

  it("draws on a zero-based whole-number axis that reaches the largest value", () => {
    expect(axis(0)).toEqual({ top: 1, ticks: [0, 1] });
    expect(axis(6)).toEqual({ top: 6, ticks: [0, 1, 2, 3, 4, 5, 6] });
    expect(axis(18)).toEqual({ top: 20, ticks: [0, 4, 8, 12, 16, 20] });
    expect(axis(101).top).toBeGreaterThanOrEqual(101);
  });

  it("counts weekly totals on Monday-to-Sunday India weeks", () => {
    // Friday 25 Dec 2026, 13:00 India time: the current week began Monday 21 Dec 00:00 IST (20 Dec 18:30 UTC).
    const now = new Date("2026-12-25T07:30:00Z");
    const weeks = growth([chef({ startedAt: "2026-12-20T18:29:59Z" }), chef({ startedAt: "2026-12-20T18:30:00Z" }),
      chef({ startedAt: "2026-11-01T00:00:00Z", status: "COMPLETED", completedAt: "2026-12-14T10:00:00Z" })], now);
    expect(weeks.map((week) => week.label)).toEqual(["16 Nov", "23 Nov", "30 Nov", "7 Dec", "14 Dec", "21 Dec"]);
    expect(weeks.map((week) => week.all)).toEqual([1, 1, 1, 1, 2, 3]);
    expect(weeks.map((week) => week.completed)).toEqual([0, 0, 0, 0, 1, 1]);
    expect(weeks.at(-1)?.inProgress).toBe(2);
  });

  it("writes a CSV a spreadsheet opens safely", () => {
    expect(csvCell('Asha "Home" Foods')).toBe('"Asha ""Home"" Foods"');
    expect(csvCell("=HYPERLINK(1)")).toBe(`"'=HYPERLINK(1)"`);
    expect(csvCell(null)).toBe('""');
    const csv = chefsCsv([chef({ fssaiNumber: "12345678901234" })]);
    expect(csv.startsWith("\uFEFF\"Name\"")).toBe(true);
    expect(csv).toContain(`"Kavitha Naidu","'+919000000108"`);
    expect(csv).toContain('"12345678901234"');
  });
});
