// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { billLine, billMoney, OrderBill } from "./OrderBill";

const bill = { currency: "INR", foodSubtotal: 200, deliveryFee: 40, platformFee: 8.47, taxAmount: 13.52, grandTotal: 261.99 };
afterEach(cleanup);

describe("OrderBill", () => {
  it("says the whole bill in one line whose parts add up to the total", () => {
    expect(billLine(bill)).toBe("Food ₹200 + delivery ₹40 + fees and taxes ₹21.99");
    const parts = [...billLine(bill).matchAll(/₹([\d,.]+)/g)].map((match) => Number(match[1].replace(/,/g, "")));
    expect(parts.reduce((sum, part) => sum + part, 0)).toBeCloseTo(bill.grandTotal, 2);
  });

  it("names only what was charged", () => {
    expect(billLine({ ...bill, platformFee: 0, taxAmount: 10, grandTotal: 250 })).toBe("Food ₹200 + delivery ₹40 + taxes ₹10");
    expect(billLine({ ...bill, deliveryFee: 0, platformFee: 0, taxAmount: 0, grandTotal: 200 })).toBe("Food ₹200");
  });

  it("keeps whole rupees whole and never rounds paise away", () => {
    expect([200, 261.99, 40.5, 1234].map((amount) => billMoney(amount))).toEqual(["₹200", "₹261.99", "₹40.50", "₹1,234"]);
  });

  it("starts closed, with every charged amount inside", () => {
    const { container } = render(createElement(OrderBill, { bill: { ...bill, platformFee: 0 }, label: "To pay" }));
    expect(container.querySelector("details")!.open).toBe(false);
    expect(screen.getByText("₹261.99")).toBeTruthy();
    expect([...container.querySelectorAll("dl > div")].map((row) => row.textContent)).toEqual(["Food₹200", "Delivery₹40", "GST₹13.52"]);
  });
});
