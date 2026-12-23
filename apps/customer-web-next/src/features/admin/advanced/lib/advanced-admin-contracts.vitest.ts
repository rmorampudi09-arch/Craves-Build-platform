import { describe, expect, it } from "vitest";
import { problemText } from "./advanced-admin";
import { chargeSchema, companyBody, companySchema, isUuid, termsBody, termsToForm } from "./office-meals";
import { decisionBody, orderProblemSchema } from "./order-problems";
import { offerBody, offerToForm, partnerOfferSchema } from "./partner-offers";
import { partyOrderRule, reportDaysRule } from "./rules";

const id = "6212c931-b8ac-4cc7-8cf6-3a9672046b11";
const error = (text: string) => ({ ok: false, error: expect.stringContaining(text) });

describe("order problems", () => {
  const problem = orderProblemSchema.parse({ customerId: id, dispute: {
    id, orderId: id, kitchenId: id, category: "MISSING_ITEMS", description: "No rice", claimedPaise: null, orderValuePaise: 45050, refundablePaise: 45050,
    chefStatement: null, chefRespondedAt: null, status: "OPEN", refundPaise: null, decisionNote: null, decidedAt: null, version: 3, createdAt: "2026-12-20T10:00:00Z" } });
  const accept = { outcome: "RESOLVED", refund: "", note: " Sorry about the rice. " } as const;

  it("turns the typed refund into paise exactly and sends the version", () => {
    expect(decisionBody({ ...accept, refund: "120.10" }, problem)).toEqual({ ok: true, body: { outcome: "RESOLVED", refundPaise: 12010, note: "Sorry about the rice.", expectedVersion: 3 } });
    expect(decisionBody({ ...accept, refund: "450.50" }, problem)).toMatchObject({ ok: true, body: { refundPaise: 45050 } });
    expect(decisionBody(accept, problem)).toMatchObject({ ok: true, body: { refundPaise: null } });
    expect(decisionBody({ outcome: "REJECTED", refund: "120", note: "No" }, problem)).toMatchObject({ ok: true, body: { outcome: "REJECTED", refundPaise: null } });
  });
  it("refuses a decision that can't be sent", () => {
    expect(decisionBody({ ...accept, outcome: "" }, problem)).toEqual(error("Accept or Reject"));
    expect(decisionBody({ ...accept, refund: "450.51" }, problem)).toEqual(error("₹450.50"));
    for (const refund of ["0", "-5", "1e2", "12.345", "abc"]) expect(decisionBody({ ...accept, refund }, problem)).toEqual(error("in rupees"));
    expect(decisionBody({ ...accept, note: "  " }, problem)).toEqual(error("Write a note"));
  });
  it("words the refusals", () => {
    expect(problemText("OWN_CASE")).toContain("another staff member");
    expect(problemText("SOMETHING_NEW")).toContain("SOMETHING_NEW");
  });
});

describe("rules", () => {
  it("counts the report time in days and sends hours", () => {
    expect(reportDaysRule.toBody({ days: "3" })).toEqual({ ok: true, body: { windowHours: 72 } });
    expect(reportDaysRule.schema.parse({ version: 1, windowHours: 72, updatedAt: "x" })).toEqual({ days: "3" });
    for (const days of ["", "0", "91", "1.5", "three"]) expect(reportDaysRule.toBody({ days })).toEqual(error("1 to 90"));
  });

  const party = { minPortions: "10", minLeadHours: "24", maxDaysAhead: "30", depositPercent: "100" };
  it("sends the four party order rules, limits included", () => {
    expect(partyOrderRule.toBody(party)).toEqual({ ok: true, body: { minPortions: 10, minLeadHours: 24, maxDaysAhead: 30, depositPercent: 100 } });
    expect(partyOrderRule.toBody({ minPortions: "10000", minLeadHours: "720", maxDaysAhead: "365", depositPercent: "0" }).ok).toBe(true);
    expect(partyOrderRule.toBody({ minPortions: "1", minLeadHours: "0", maxDaysAhead: "1", depositPercent: "0" }).ok).toBe(true);
    expect(partyOrderRule.schema.parse({ version: 2, minPortions: 10, minLeadHours: 24, maxDaysAhead: 30, depositPercent: 100, updatedAt: "x" })).toEqual(party);
  });
  it("refuses party order rules outside the limits, empty or impossible", () => {
    expect(partyOrderRule.toBody({})).toEqual(error("smallest party order"));
    expect(partyOrderRule.toBody({ ...party, minPortions: "10001" })).toEqual(error("1 to 10000"));
    expect(partyOrderRule.toBody({ ...party, minLeadHours: "721" })).toEqual(error("0 to 720"));
    expect(partyOrderRule.toBody({ ...party, maxDaysAhead: "0" })).toEqual(error("1 to 365"));
    expect(partyOrderRule.toBody({ ...party, depositPercent: "101" })).toEqual(error("0 to 100"));
    expect(partyOrderRule.toBody({ ...party, minLeadHours: "49", maxDaysAhead: "2" })).toEqual(error("longer than how far ahead"));
  });
});

describe("partner offers", () => {
  const now = Date.parse("2026-12-23T00:00:00Z");
  const form = { partnerName: "Gym One", title: "One month free", description: "A free month", terms: "New members only", linkUrl: "https://gym.example/craves", code: "", claimLimit: "", startsAt: "2026-12-24T00:00", endsAt: "2027-01-31T23:59" };

  it("builds the draft with India times and empty choices as null", () => {
    expect(offerBody(form, null, now)).toEqual({ ok: true, body: { partnerName: "Gym One", title: "One month free", description: "A free month", terms: "New members only",
      linkUrl: "https://gym.example/craves", code: null, claimLimit: null, startsAt: "2026-12-23T18:30:00.000Z", endsAt: "2027-01-31T18:29:00.000Z", expectedVersion: null } });
  });
  it("round-trips a saved draft through the form with its version", () => {
    const offer = partnerOfferSchema.parse({ id, ...form, code: "GYM-1", claimLimit: 200, claimedCount: 0, status: "DRAFT", version: 4,
      startsAt: "2026-12-23T18:30:00Z", endsAt: "2027-01-31T18:29:00Z", createdAt: "x", updatedAt: "x" });
    expect(offerBody(offerToForm(offer), offer.version, now)).toMatchObject({ ok: true, body: { code: "GYM-1", claimLimit: 200, expectedVersion: 4, startsAt: "2026-12-23T18:30:00.000Z" } });
  });
  it("says what to fix", () => {
    expect(offerBody(offerToForm(null), null, now)).toEqual(error("partner's name"));
    for (const linkUrl of ["http://gym.example", "https://gym.example/a b", "https://craves.in@evil.example/", "https://"]) expect(offerBody({ ...form, linkUrl }, null, now)).toEqual(error("https://"));
    expect(offerBody({ ...form, code: "A B" }, null, now)).toEqual(error("3 to 40"));
    expect(offerBody({ ...form, claimLimit: "0" }, null, now)).toEqual(error("whole number"));
    expect(offerBody({ ...form, endsAt: form.startsAt }, null, now)).toEqual(error("after it starts"));
    expect(offerBody({ ...form, startsAt: "2026-01-01T00:00", endsAt: "2026-02-01T00:00" }, null, now)).toEqual(error("future"));
    expect(offerBody({ ...form, endsAt: "2028-01-01T00:00" }, null, now)).toEqual(error("366 days"));
  });
});

describe("office meals", () => {
  const form = { sharePercent: "50", maxPerMeal: "150.50", mealsPerDay: "1", mealDays: ["FRIDAY", "MONDAY"], windowStart: "11:00", windowEnd: "15:00", monthlyBudget: "1250000", memberCap: "", paymentDays: "15" };
  const terms = { sharePercent: 50, maxPerMealPaise: 15050, mealsPerDay: 1, mealDays: ["MONDAY", "FRIDAY"], windowStart: "11:00", windowEnd: "15:00", monthlyBudgetPaise: 125000000, memberMonthlyCapPaise: null, paymentTermsDays: 15 };

  it("sends the terms in whole paise, with budgets above ten lakh", () => {
    expect(termsBody(form)).toEqual({ ok: true, body: terms });
  });
  it("shows the server's terms, with its hh:mm:ss times, and sends the same back", () => {
    const company = companySchema.parse({ id, name: "Acme", seatLimit: 50, members: 2, status: "ACTIVE", version: 7, updatedAt: "x", month: "2026-12", monthCommittedPaise: 0,
      terms: { ...terms, windowStart: "11:00:00", windowEnd: "15:00:00", memberMonthlyCapPaise: 300000 } });
    expect(termsBody(termsToForm(company.terms))).toEqual({ ok: true, body: { ...terms, memberMonthlyCapPaise: 300000 } });
  });
  it("says what to fix in the terms", () => {
    expect(termsBody(termsToForm(null))).toEqual(error("1 to 100 percent"));
    expect(termsBody({ ...form, maxPerMeal: "100000.01" })).toEqual(error("one meal"));
    expect(termsBody({ ...form, mealDays: [] })).toEqual(error("at least one day"));
    expect(termsBody({ ...form, windowStart: "16:00" })).toEqual(error("before the end time"));
    expect(termsBody({ ...form, monthlyBudget: "0" })).toEqual(error("budget"));
    expect(termsBody({ ...form, memberCap: "lots" })).toEqual(error("one person"));
    expect(termsBody({ ...form, paymentDays: "121" })).toEqual(error("0 to 120"));
  });
  it("checks the company, ids and charges", () => {
    expect(companyBody(" Acme ", "50")).toEqual({ ok: true, body: { name: "Acme", seatLimit: 50 } });
    expect(companyBody("", "50")).toEqual(error("name"));
    expect(companyBody("Acme", "100001")).toEqual(error("1 to 100000"));
    expect(isUuid(` ${id} `)).toBe(true);
    expect(isUuid("6212c931")).toBe(false);
    expect(chargeSchema.safeParse({ id, companyId: id, companySharePaise: 7525, status: "PAID" }).success).toBe(false);
  });
});
