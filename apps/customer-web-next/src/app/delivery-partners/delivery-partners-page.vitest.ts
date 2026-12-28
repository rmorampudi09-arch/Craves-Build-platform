// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import DeliveryPartnersPage from "./page";

afterEach(cleanup);

describe("rider recruitment page", () => {
  it("offers the rider app from craves.in/rider as a plain link and states the pay", () => {
    render(createElement(DeliveryPartnersPage));
    expect(screen.getByRole("link", { name: "Download the Craves Riders app" }).getAttribute("href")).toBe("https://craves.in/rider");
    expect(screen.getByText("₹40 for every delivery up to 3 km from the kitchen.")).toBeTruthy();
  });
});
