// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import AccountDeletionPage, { metadata } from "./page";
import PrivacyPage from "../privacy/page";

afterEach(cleanup);

describe("public account deletion explainer", () => {
  it("explains how to ask, with the sign-in page and support email linked", () => {
    render(createElement(AccountDeletionPage));
    expect(metadata.title).toBe("Delete your Craves account | Craves");
    expect(screen.getByRole("heading", { level: 1, name: "Delete your Craves account" })).toBeTruthy();
    for (const heading of ["How to ask", "What happens and when", "What is deleted", "What Craves keeps, and for how long", "Delivery partners (Craves Riders app)", "Questions"])
      expect(screen.getByRole("heading", { level: 2, name: heading }), heading).toBeTruthy();
    // Once for everyone, once in the delivery partners' steps.
    expect(screen.getAllByRole("link", { name: "craves.in/account/delete" }).map((link) => link.getAttribute("href"))).toEqual(["/account/delete", "/account/delete"]);
    expect(screen.getAllByRole("link", { name: "support@craves.in" }).map((link) => link.getAttribute("href")).filter((href) => href === "mailto:support@craves.in")).toHaveLength(5);
    expect(screen.getByText("Customer accounts are deleted 30 days after you ask.")).toBeTruthy();
    expect(document.body.textContent).toContain("or send the phone number on the account, and Craves will help.");
    // /account/delete is behind the launch gate while the website waits to open: the email route is said for that time.
    expect(document.body.textContent).toContain("If you can't sign in, or the website says Craves is opening soon, email support@craves.in");
    expect(document.body.textContent).not.toMatch(/\b(?:we|us)\b/i);
  });

  it("tells a delivery partner how to ask, what is deleted and what stays, and links their privacy notice", () => {
    const { container } = render(createElement(AccountDeletionPage));
    expect(container.textContent).toContain("In the Craves Riders app: delivery partners go to Profile → Your data → Delete my account (before app 1.4.4: Profile → Delete my account)");
    expect(container.textContent).toContain("choose My whole account and send the request");
    expect(container.textContent).toContain("Craves reviews the request, settles any pending payout and closes your delivery-partner account before deleting. Your account is deleted 30 days after approval.");
    expect(container.textContent).toContain("stay in Craves's delivery-partner records for as long as needed for payouts, tax and legal records.");
    expect(screen.getByRole("link", { name: "Read the delivery partner privacy notice" }).getAttribute("href")).toBe("/delivery-partners/privacy/en");
  });

  it("is linked from the privacy page, which says who is sent what", () => {
    const { container } = render(createElement(PrivacyPage));
    expect(screen.getByRole("link", { name: "Read more about account deletion" }).getAttribute("href")).toBe("/account-deletion");
    expect(container.textContent).toContain("Customers pay through Razorpay, in the app and on the website.");
    expect(container.textContent).toContain("Chefs are paid through Cashfree");
    for (const party of ["Firebase", "MSG91", "Razorpay", "Cashfree", "Ola Maps", "Borzo", "Pidge", "Microsoft Azure", "Anthropic"]) expect(container.textContent, party).toContain(party);
    expect(container.textContent).toContain("Effective 1 January 2027.");
  });
});
