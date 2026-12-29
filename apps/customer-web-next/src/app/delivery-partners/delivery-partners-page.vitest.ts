// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import DeliveryPartnersPage from "./page";

afterEach(cleanup);

describe("rider recruitment page", () => {
  it("offers the rider app on Google Play and states the pay", () => {
    render(createElement(DeliveryPartnersPage));
    expect(screen.getByRole("link", { name: "Get the Craves Riders app on Google Play" }).getAttribute("href")).toBe("https://play.google.com/store/apps/details?id=com.cravesapp.rider");
    expect(screen.getByText("₹40 for every delivery up to 3 km from the kitchen.")).toBeTruthy();
  });
});
