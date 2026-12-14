import { describe, expect, it } from "vitest";
import {
  couponTarget, couponToForm, emptyCouponForm, formToPromotion, instantToIstInput, istInputToInstant, problemText, statusLabel, type AdminCoupon,
} from "./coupon-contract";

const id = "6212c931-b8ac-4cc7-8cf6-3a9672046b11";
const q = (text = "") => new URLSearchParams(text);
const filled = () => ({ ...emptyCouponForm(new Date("2026-12-01T00:00:00Z")), title: "₹50 off your first order", code: "welcome50", amountOff: "50", minOrder: "299", budget: "10000" });

describe("couponTarget", () => {
  it("allows only the coupon calls the page makes", () => {
    expect(couponTarget("GET", [], q())).toBe("/advanced/promotions/admin/promotions");
    expect(couponTarget("POST", [], q())).toBe("/advanced/promotions/admin/promotions");
    expect(couponTarget("PUT", [id], q())).toBe(`/advanced/promotions/admin/promotions/${id}`);
    expect(couponTarget("GET", [id, "redemptions"], q("cursor=abc"))).toBe(`/advanced/promotions/admin/promotions/${id}/redemptions?limit=100&cursor=abc`);
    expect(couponTarget("POST", [id, "codes"], q())).toBe(`/advanced/promotions/admin/promotions/${id}/codes`);
    expect(couponTarget("POST", ["redemptions", id, "void"], q())).toBe(`/advanced/promotions/admin/redemptions/${id}/void`);
    expect(couponTarget("GET", ["kitchens", id, "dishes"], q())).toBe(`/catalog/kitchens/${id}/menu-items`);
    expect(couponTarget("DELETE", [id], q())).toBeNull();
    expect(couponTarget("PUT", ["..", "x"], q())).toBeNull();
    expect(couponTarget("GET", [id, "redemptions"], q("cursor=a b"))).toBeNull();
    expect(couponTarget("GET", ["kitchens", "x", "dishes"], q())).toBeNull();
  });
});

describe("India time", () => {
  it("reads and writes the form's times as India time", () => {
    expect(istInputToInstant("2026-12-01T00:00")).toBe("2026-11-30T18:30:00.000Z");
    expect(instantToIstInput("2026-11-30T18:30:00Z")).toBe("2026-12-01T00:00");
    expect(istInputToInstant("tomorrow")).toBeNull();
  });
});

describe("formToPromotion", () => {
  it("builds a ₹ off coupon in paise with the code in capitals", () => {
    const result = formToPromotion(filled());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.promotion).toMatchObject({ code: "WELCOME50", discountKind: "FLAT", flatPaise: 5000, minOrderPaise: 29900, totalBudgetPaise: 1000000,
      percentOff: null, maxDiscountPaise: null, fundedBy: "CRAVES", kitchenIds: [], name: "₹50 off your first order" });
    expect(result.promotion.payment).toEqual({ methods: [], upiApps: [], cardNetworks: [], cardBinPrefixes: [] });
  });

  it("says what to fix in plain words", () => {
    expect(formToPromotion({ ...filled(), title: "" })).toEqual({ ok: false, error: "Write the title customers see." });
    expect(formToPromotion({ ...filled(), code: "AB" })).toMatchObject({ ok: false });
    expect(formToPromotion({ ...filled(), kind: "BUY_X_GET_Y", buyQuantity: "2", freeQuantity: "1" })).toEqual({ ok: false, error: "Pick the dishes for Buy X get Y free in section 3." });
    expect(formToPromotion({ ...filled(), kind: "FREE_DELIVERY" })).toMatchObject({ ok: false });
    expect(formToPromotion({ ...filled(), anyPayment: false, upiApps: "phonepe" })).toEqual({ ok: false, error: "Pick the payment methods, or choose Any payment." });
    expect(formToPromotion({ ...filled(), fromTime: "15:00" })).toMatchObject({ ok: false });
    expect(formToPromotion({ ...filled(), endsAt: filled().startsAt })).toEqual({ ok: false, error: "The coupon must end after it starts." });
  });

  it("drops the shared code for single-use codes and keeps payment limits", () => {
    const result = formToPromotion({ ...filled(), singleUse: true, anyPayment: false, methods: ["UPI"], upiApps: "phonepe, gpay" });
    expect(result.ok && result.promotion.code).toBeNull();
    expect(result.ok && result.promotion.payment?.upiApps).toEqual(["PHONEPE", "GPAY"]);
  });

  it("round-trips through the edit form", () => {
    const result = formToPromotion({ ...filled(), kind: "PERCENT", percentOff: "20", maxDiscount: "40", days: ["MONDAY"], fromTime: "15:00", untilTime: "18:00" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const again = formToPromotion(couponToForm(result.promotion));
    expect(again).toEqual(result);
  });
});

describe("words", () => {
  it("names the status by dates, not only the server status", () => {
    const coupon = (status: AdminCoupon["status"], startsAt: string, endsAt: string) => ({ status, promotion: { startsAt, endsAt } }) as AdminCoupon;
    const now = Date.parse("2026-12-14T00:00:00Z");
    expect(statusLabel(coupon("ACTIVE", "2026-12-01T00:00:00Z", "2027-01-01T00:00:00Z"), now).label).toBe("Live");
    expect(statusLabel(coupon("ACTIVE", "2026-12-20T00:00:00Z", "2027-01-01T00:00:00Z"), now).label).toBe("Starts later");
    expect(statusLabel(coupon("ACTIVE", "2026-11-01T00:00:00Z", "2026-12-01T00:00:00Z"), now).label).toBe("Over");
  });
  it("turns server refusals into plain words", () => {
    expect(problemText({ code: "INVALID_PROMOTION", details: ["ENDS_BEFORE_START"] }, "x")).toBe("The coupon must end after it starts.");
    expect(problemText({ code: "CODE_IN_USE", message: "Another promotion already uses this code" }, "x")).toContain("Pick a different code");
    expect(problemText({ message: "Other" }, "x")).toBe("Other");
    expect(problemText(null, "fallback")).toBe("fallback");
  });
});
