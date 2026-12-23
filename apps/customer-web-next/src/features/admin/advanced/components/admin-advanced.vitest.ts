// @vitest-environment jsdom
// Synthetic records; nothing reaches the advanced service.
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

type Answer = { status?: number; body: unknown };
const server = vi.hoisted(() => ({ answers: {} as Record<string, unknown>, sent: [] as { call: string; body: unknown }[] }));
vi.mock("@/features/admin/shell/lib/admin-renewal", () => ({
  adminFetch: async (url: string, init?: RequestInit) => {
    const call = `${init?.method ?? "GET"} ${url.replace("/api/admin/advanced/", "")}`;
    if (init?.body) server.sent.push({ call, body: JSON.parse(String(init.body)) });
    const answer = (server.answers[call] ?? { status: 404, body: { code: "FEATURE_NOT_AVAILABLE" } }) as Answer;
    return Response.json(answer.body, { status: answer.status ?? 200 });
  },
}));
import { AdminOfficeMeals } from "./admin-office-meals";
import { AdminOrderProblems } from "./admin-order-problems";
import { AdminPartnerOffers } from "./admin-partner-offers";

const id = "7f3c21a9-0000-4000-8000-000000000001", other = "11111111-1111-4111-8111-111111111111";
const problem = (over: object = {}) => ({ customerId: other, dispute: {
  id: other, orderId: id, kitchenId: other, category: "MISSING_ITEMS", description: "The rice was missing", claimedPaise: 12000, orderValuePaise: 45000, refundablePaise: 45000,
  chefStatement: "We packed it", chefRespondedAt: "2026-12-20T11:00:00Z", status: "OPEN", refundPaise: null, decisionNote: null, decidedAt: null, version: 2, createdAt: "2026-12-20T10:00:00Z", ...over } });
const DECIDE = `POST trust/admin/disputes/${other}/decide`;
const type = (field: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(field), { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  server.sent = [];
  server.answers = {
    "GET rights": { body: { orderProblems: true, partnerOffers: true, officeMeals: true } },
    "GET trust/disputes/policy": { status: 404, body: { code: "DISPUTE_POLICY_NOT_SET" } },
    "GET bulk-orders/policy": { status: 404, body: { code: "BULK_POLICY_NOT_SET" } },
    "GET trust/admin/disputes?status=OPEN": { body: [problem()] },
    "GET corporate-meals/admin/companies": { body: [] },
    "GET partner-offers/admin/offers": { body: [] },
  };
});
afterEach(() => { cleanup(); });

it("shows a problem and refunds only after the amount is confirmed", async () => {
  server.answers[DECIDE] = { body: problem({ status: "RESOLVED", version: 3 }) };
  render(createElement(AdminOrderProblems));
  expect(await screen.findByText("The rice was missing")).toBeTruthy();
  expect(screen.getByText("#7F3C21A9")).toBeTruthy();
  expect(screen.getByText("₹120.00")).toBeTruthy();
  expect(screen.getByText("We packed it")).toBeTruthy();
  fireEvent.click(await screen.findByRole("button", { name: "Decide" }));
  fireEvent.click(screen.getByLabelText("Accept"));
  type(/^Refund ₹/, "120.5");
  type(/^Note/, "Sorry, your money is on its way.");
  press("Continue");
  expect(within(screen.getByRole("alertdialog")).getByText(/Accept with a refund of ₹120.50 for order #7F3C21A9.*payments team must send it/)).toBeTruthy();
  expect(server.sent).toHaveLength(0);
  press("Record refund of ₹120.50");
  expect(await screen.findByText("Order #7F3C21A9: accepted, refund of ₹120.50 recorded. The payments team must now send the money.")).toBeTruthy();
  expect(server.sent).toEqual([{ call: DECIDE, body: { outcome: "RESOLVED", refundPaise: 12050, note: "Sorry, your money is on its way.", expectedVersion: 2 } }]);
  expect(screen.queryByText("The rice was missing")).toBeNull();
});

it("reads the problem again when it changed, keeps the note and sends the new version", async () => {
  server.answers[DECIDE] = { status: 503, body: { code: "VERSION_MISMATCH" } };
  render(createElement(AdminOrderProblems));
  fireEvent.click(await screen.findByRole("button", { name: "Decide" }));
  fireEvent.click(screen.getByLabelText("Reject"));
  type(/^Note/, "The photo shows the rice.");
  press("Continue");
  server.answers["GET trust/admin/disputes?status=OPEN"] = { body: [problem({ version: 3, chefStatement: "Here is the photo" })] };
  press("Reject");
  expect(await screen.findByText("Here is the photo")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain("changed since you opened it");
  server.answers[DECIDE] = { status: 403, body: { code: "OWN_CASE" } };
  press("Continue"); press("Reject");
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("another staff member"));
  expect(server.sent.map(item => (item.body as { expectedVersion: number }).expectedVersion)).toEqual([2, 3]);
});

it("shows people who may only look no decide or save buttons", async () => {
  server.answers["GET rights"] = { body: { orderProblems: false, partnerOffers: false, officeMeals: false } };
  render(createElement(AdminOrderProblems));
  expect(await screen.findByText(/can look here but not change/)).toBeTruthy();
  expect(await screen.findByText("The rice was missing")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Decide" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});

it("says problems are closed until the days are saved, without filling in the suggestion", async () => {
  server.answers["PUT trust/admin/disputes/policy"] = { body: { version: 1, windowHours: 72, updatedAt: "2026-12-23T00:00:00Z" } };
  render(createElement(AdminOrderProblems));
  expect(await screen.findByText(/customers can't report order problems until this is saved/)).toBeTruthy();
  expect((screen.getByLabelText(/Days after the order finished/) as HTMLInputElement).value).toBe("");
  await screen.findByRole("button", { name: "Save" });
  press("Save");
  expect(screen.getByRole("alert").textContent).toBe("Days is a whole number from 1 to 90.");
  type(/Days after the order finished/, "3");
  press("Save");
  expect(await screen.findByText("Saved. This applies from now on.")).toBeTruthy();
  expect(server.sent).toEqual([{ call: "PUT trust/admin/disputes/policy", body: { windowHours: 72 } }]);
  expect(screen.queryByText(/until this is saved/)).toBeNull();
});

it("does not call a failed read an empty list", async () => {
  server.answers["GET trust/admin/disputes?status=OPEN"] = { status: 503, body: { code: "FEATURE_DISABLED" } };
  render(createElement(AdminOrderProblems));
  expect(await screen.findByText(/switched off on the server/)).toBeTruthy();
  expect(screen.queryByText("No problems here.")).toBeNull();
});

it("saves a partner offer as a draft, then makes it live with its version", async () => {
  const offer = { id, partnerName: "Gym One", title: "One month free", description: "A free month", terms: "New members only", linkUrl: "https://gym.example", code: null,
    startsAt: "2026-01-01T00:00:00Z", endsAt: "2999-01-01T00:00:00Z", claimLimit: null, claimedCount: 0, status: "DRAFT", version: 1 };
  server.answers["POST partner-offers/admin/offers"] = { status: 201, body: offer };
  server.answers[`POST partner-offers/admin/offers/${id}/activate`] = { body: { ...offer, status: "ACTIVE", version: 2 } };
  render(createElement(AdminPartnerOffers));
  fireEvent.click(await screen.findByRole("button", { name: /New offer/ }));
  type(/^Partner/, "Gym One"); type(/^Title/, "One month free"); type(/What the customer gets/, "A free month"); type(/partner's terms/, "New members only");
  type(/^Link/, "https://gym.example"); type(/^Starts/, "2998-12-24T00:00"); type(/^Ends/, "2999-01-31T00:00");
  press("Save draft");
  fireEvent.click(await screen.findByRole("button", { name: "Make live" }));
  expect(await screen.findByText("The offer is live from its start date.")).toBeTruthy();
  expect(server.sent[1]).toEqual({ call: `POST partner-offers/admin/offers/${id}/activate`, body: { expectedVersion: 1 } });
  press("End offer");
  expect(screen.getByRole("alertdialog")).toBeTruthy();
  expect(server.sent).toHaveLength(2);
});

it("adds a company, then sets its terms in paise and adds a manager", async () => {
  const company = { id, name: "Acme", seatLimit: 50, members: 0, status: "ACTIVE", terms: null, version: 1, updatedAt: "x", month: "2026-12", monthCommittedPaise: 0 };
  server.answers["POST corporate-meals/admin/companies"] = { status: 201, body: company };
  server.answers[`GET corporate-meals/admin/companies/${id}/statement?month=2026-12`] = { body: { companyId: id, companyName: "Acme", month: "2026-12", dueDate: null, meals: 1, teamMeals: 0,
    subtotalPaise: 20000, companySharePaise: 10000, people: [{ personId: other, displayName: "Asha", meals: 1, teamMeals: 0, companySharePaise: 10000 }] } };
  server.answers[`PUT corporate-meals/admin/companies/${id}/members/${other}`] = { body: { personId: other, displayName: "Asha", role: "MANAGER", joinedAt: "x" } };
  render(createElement(AdminOfficeMeals));
  expect(await screen.findByText("Party orders are closed until these rules are saved.")).toBeTruthy();
  fireEvent.click(await screen.findByRole("button", { name: /New company/ }));
  type(/^Name/, "Acme"); type(/^Seats/, "50");
  press("Add company");
  expect(await screen.findByText("Asha")).toBeTruthy();
  type(/Company pays %/, "50"); type(/At most for one meal/, "150.50"); type(/Meals a day/, "1"); type(/budget for a month/, "50000"); type(/Days to pay/, "15");
  fireEvent.click(screen.getByLabelText("Mon")); type(/^From/, "11:00"); type(/^Until/, "15:00");
  server.answers[`PUT corporate-meals/admin/companies/${id}/terms`] = { body: { ...company, version: 2 } };
  press("Save terms");
  await waitFor(() => expect(server.sent).toHaveLength(2));
  expect(server.sent[1].body).toMatchObject({ expectedVersion: 1, terms: { maxPerMealPaise: 15050, monthlyBudgetPaise: 5000000, mealDays: ["MONDAY"], memberMonthlyCapPaise: null } });
  server.answers["GET corporate-meals/admin/companies"] = { body: [{ ...company, version: 2, members: 1 }] };
  type(/^Account id/, other); type(/^Name on the company/, "Asha"); fireEvent.click(screen.getByLabelText(/^Manager/));
  press("Save person");
  expect(await screen.findByText("Asha is now a manager of Acme.")).toBeTruthy();
  expect(screen.getByText(/1 of 50 seats used/)).toBeTruthy();
});

it("cancels a company payment only after a second press", async () => {
  server.answers[`POST corporate-meals/admin/charges/${other}/void`] = { body: { id: other, companyId: id, companySharePaise: 7525, status: "VOIDED" } };
  render(createElement(AdminOfficeMeals));
  await screen.findByLabelText(/^Company payment id/);
  type(/^Company payment id/, other); type(/^Why/, "No real order");
  press("Cancel payment");
  expect(server.sent).toHaveLength(0);
  press("Cancel the payment");
  expect(await screen.findByText("Cancelled. ₹75.25 is back in the budget of the company.")).toBeTruthy();
  expect(server.sent).toEqual([{ call: `POST corporate-meals/admin/charges/${other}/void`, body: { reason: "No real order" } }]);
});
