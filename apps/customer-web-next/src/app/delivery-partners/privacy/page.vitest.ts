// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const navigation = vi.hoisted(() => ({
  redirect: vi.fn((to: string) => { throw new Error(`REDIRECT ${to}`); }),
  notFound: vi.fn(() => { throw new Error("NOT_FOUND"); }),
}));
vi.mock("next/navigation", () => navigation);

import DeliveryPartnerPrivacyPage, { generateStaticParams, metadata } from "./[lang]/page";
import DeliveryPartnerPrivacyIndex from "./page";

afterEach(cleanup);
const page = (lang: string) => DeliveryPartnerPrivacyPage({ params: Promise.resolve({ lang }) });

describe("delivery partner privacy notice", () => {
  it("has one h1, a heading per part, and links to deletion and support", async () => {
    const { container } = render(await page("en"));
    expect(metadata.title).toBe("Delivery partner privacy notice | Craves");
    expect(generateStaticParams()).toEqual([{ lang: "en" }]);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual([
      "What Craves collects, and why", "Who sees your information", "How long Craves keeps it", "Your choices",
      "Deleting your account", "Changes to this notice", "Questions or requests"]);
    expect(screen.getByRole("link", { name: "Read how account deletion works for delivery partners" }).getAttribute("href")).toBe("/account-deletion");
    expect(screen.getAllByRole("link", { name: "support@craves.in" }).every((link) => link.getAttribute("href") === "mailto:support@craves.in")).toBe(true);
    for (const link of container.querySelectorAll("a")) expect(link.textContent?.trim(), link.outerHTML).toBeTruthy();
    expect(container.textContent).not.toMatch(/\b(?:we|us)\b/i);
  });

  it("says what the app really does with location, and who is sent what", async () => {
    const { container } = render(await page("en"));
    const text = container.textContent ?? "";
    expect(text).toContain("only while you are online");
    expect(text).toContain("never asks for background location");
    for (const party of ["MSG91", "Firebase Cloud Messaging", "Google Maps", "Ola Maps", "Razorpay", "Microsoft Azure"]) expect(text, party).toContain(party);
    expect(text).toContain("your first name and the first letter of your last name, and your phone number");
    // Only the periods the fleet backend enforces today are stated as numbers; photo deletion is switched off, so it has none.
    expect(text).toContain("removed 15 minutes after the last position");
    expect(text).toContain("The path of each trip: 90 days.");
    expect(text).not.toMatch(/30 days|8 years|TO CONFIRM/);
  });

  it("sends the bare address and the languages not written yet to English, and anything else to not found", async () => {
    expect(() => DeliveryPartnerPrivacyIndex()).toThrow("REDIRECT /delivery-partners/privacy/en");
    await expect(page("te")).rejects.toThrow("REDIRECT /delivery-partners/privacy/en");
    await expect(page("hi")).rejects.toThrow("REDIRECT /delivery-partners/privacy/en");
    await expect(page("fr")).rejects.toThrow("NOT_FOUND");
  });
});
