// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import ErrorPage from "@/app/error";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("gives the customer a reference to quote and a way to reach support", async () => {
  const writeText = vi.fn(async () => undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const error = Object.assign(new Error("boom"), { digest: "4129870345" });
  render(createElement(ErrorPage, { error, reset: vi.fn() }));

  expect(screen.getByText("4129870345").className).toContain("select-all");
  fireEvent.click(screen.getByRole("button", { name: "Copy" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy());
  expect(writeText).toHaveBeenCalledWith("4129870345");
  expect(screen.getByRole("link", { name: "Chat with support" }).getAttribute("href")).toBe("/support");
  expect(screen.getByRole("link", { name: "Go to home" }).getAttribute("href")).toBe("/home");
  expect(screen.getByText(/Nothing was repeated or charged again/)).toBeTruthy();
});

it("says when the device is offline and what to check", () => {
  vi.stubGlobal("navigator", { onLine: false });
  render(createElement(ErrorPage, { error: new Error("network"), reset: vi.fn() }));
  expect(screen.getByRole("heading", { name: "You’re offline" })).toBeTruthy();
  expect(screen.getByText(/Check your Wi‑Fi or mobile data/)).toBeTruthy();
  expect(screen.getByTestId("empty-illustration-offline")).toBeTruthy();
});

it("shows no reference chip when there is no digest", () => {
  render(createElement(ErrorPage, { error: new Error("client"), reset: vi.fn() }));
  expect(screen.queryByText(/Reference:/)).toBeNull();
});

it("reports the error to Craves's own log, but not when the device is offline", async () => {
  const sendBeacon = vi.fn<(url: string, body: Blob) => boolean>(() => true);
  vi.stubGlobal("navigator", { sendBeacon });
  render(createElement(ErrorPage, { error: Object.assign(new TypeError("boom"), { digest: "77" }), reset: vi.fn() }));
  expect(sendBeacon).toHaveBeenCalledTimes(1);
  expect(sendBeacon.mock.calls[0][0]).toBe("/api/client-errors");
  expect(JSON.parse(await sendBeacon.mock.calls[0][1].text())).toMatchObject({
    app: "web",
    name: "render_error",
    errorType: "TypeError",
    detail: "boom",
    attributes: { digest: "77" },
  });

  cleanup();
  sendBeacon.mockClear();
  vi.stubGlobal("navigator", { onLine: false, sendBeacon });
  render(createElement(ErrorPage, { error: new Error("network"), reset: vi.fn() }));
  expect(sendBeacon).not.toHaveBeenCalled();
});
