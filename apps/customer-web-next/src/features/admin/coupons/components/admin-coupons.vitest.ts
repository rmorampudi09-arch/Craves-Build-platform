// @vitest-environment jsdom
// Synthetic coupons; nothing reaches the promotions service.
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ list: [] as unknown[], sent: [] as { url: string; method: string; body: unknown }[] }));
vi.mock("@/features/admin/shell/lib/admin-renewal", () => ({
  adminFetch: async (url: string, init?: RequestInit) => {
    if (init?.method) {
      const body = JSON.parse(String(init.body));
      calls.sent.push({ url, method: init.method, body });
      if (url === "/api/admin/coupons") return Response.json(coupon("22222222-2222-4222-8222-222222222222", "DRAFT", body, 0), { status: 201 });
      return Response.json(coupon(url.split("/").pop()!, body.status, body.promotion, 1));
    }
    if (url === "/api/admin/coupons") return Response.json(calls.list);
    if (url === "/api/admin/coupons/kitchens") return Response.json([]);
    return Response.json({ items: [], nextCursor: null });
  },
}));
import { AdminCoupons } from "./admin-coupons";

const terms = {
  name: "Welcome", title: "₹50 off your first order", description: null, code: "WELCOME50", discountKind: "FLAT", percentOff: null, flatPaise: 5000,
  maxDiscountPaise: null, minOrderPaise: 29900, kitchenIds: [], fundedBy: "CRAVES", perPersonLimit: 1, totalBudgetPaise: 1000000, maxRedemptions: null,
  startsAt: "2026-11-30T18:30:00Z", endsAt: "2030-01-31T18:29:00Z", listed: true,
  eligibility: { audience: "NEW_CUSTOMERS", pincodePrefixes: [], singleUseCodes: false, daysOfWeek: [], fromTimeIst: null, untilTimeIst: null, perPersonDailyLimit: null },
  dishes: { menuItemIds: [], buyQuantity: null, freeQuantity: null }, payment: { methods: [], upiApps: [], cardNetworks: [], cardBinPrefixes: [] },
};
function coupon(id: string, status: string, promotion: unknown, version: number) {
  return { id, promotion, status, activatedAt: status === "ACTIVE" ? "2026-12-01T00:00:00Z" : null, version, updatedAt: null, reserved: 2, confirmed: 86, committedPaise: 440000 };
}

beforeEach(() => { calls.list = [coupon("11111111-1111-4111-8111-111111111111", "ACTIVE", terms, 3)]; calls.sent = []; });
afterEach(() => { cleanup(); });

it("lists coupons with their discount, use and budget", async () => {
  render(createElement(AdminCoupons));
  expect(await screen.findByText("₹50 off your first order")).toBeTruthy();
  expect(screen.getByText("WELCOME50")).toBeTruthy();
  expect(screen.getByText("₹50 off · orders above ₹299")).toBeTruthy();
  expect(screen.getByText("₹4,400 of ₹10,000")).toBeTruthy();
});

it("saves a new coupon as a draft in paise and opens it", async () => {
  render(createElement(AdminCoupons));
  fireEvent.click(await screen.findByRole("button", { name: /New coupon/ }));
  fireEvent.change(screen.getByLabelText(/Title in the app/), { target: { value: "20% off tea time" } });
  fireEvent.change(screen.getByLabelText(/^Code/), { target: { value: "chai20" } });
  fireEvent.change(screen.getByLabelText(/Amount off/), { target: { value: "40" } });
  fireEvent.change(screen.getByLabelText(/Total budget/), { target: { value: "5000" } });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(calls.sent).toHaveLength(1));
  expect(calls.sent[0]).toMatchObject({ url: "/api/admin/coupons", method: "POST", body: { title: "20% off tea time", code: "CHAI20", flatPaise: 4000, totalBudgetPaise: 500000, fundedBy: "CRAVES" } });
  expect(await screen.findByText("Saved as a draft. Customers can't see it yet.")).toBeTruthy();
});

it("pauses a live coupon with its version and asks before ending one", async () => {
  render(createElement(AdminCoupons));
  fireEvent.click(await screen.findByRole("button", { name: "Open" }));
  fireEvent.click(screen.getByRole("button", { name: "Pause" }));
  await waitFor(() => expect(calls.sent).toHaveLength(1));
  expect(calls.sent[0]).toMatchObject({ url: "/api/admin/coupons/11111111-1111-4111-8111-111111111111", method: "PUT", body: { status: "PAUSED", expectedVersion: 3 } });
  fireEvent.click(await screen.findByRole("button", { name: "End coupon" }));
  expect(screen.getByRole("alertdialog")).toBeTruthy();
  expect(calls.sent).toHaveLength(1);
});
