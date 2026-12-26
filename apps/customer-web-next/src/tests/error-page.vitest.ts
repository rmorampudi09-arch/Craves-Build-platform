// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import ErrorPage from "@/app/error";
import { POST as reportPageError } from "@/app/api/page-errors/route";

const fetched = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => new Response(null, { status: 204 }));

beforeEach(() => {
  fetched.mockClear();
  vi.stubGlobal("fetch", fetched);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("reports the crash once, and the log line carries no record id or phone number", async () => {
  const error = Object.assign(new TypeError("Order 9876543210 not found"), { digest: "4129870345" });
  render(createElement(ErrorPage, { error, reset: vi.fn() }));
  await waitFor(() => expect(fetched).toHaveBeenCalledTimes(1));
  expect(fetched.mock.calls[0][0]).toBe("/api/page-errors");
  const sent = JSON.parse(String(fetched.mock.calls[0][1].body));
  expect(sent).toEqual({ path: "/", name: "TypeError", message: "Order 9876543210 not found", digest: "4129870345" });

  const post = (body: unknown, origin = "https://craves.in") => reportPageError(new NextRequest("https://craves.in/api/page-errors", {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(body),
  }));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  expect((await post({ ...sent, path: "/orders/3f1c2b7e-9a1d-4c3b-8e2f-1a2b3c4d5e6f", message: "Order 9876543210 for a@b.in not found" })).status).toBe(204);
  expect(JSON.parse(String(warn.mock.calls[0][0]))).toEqual({
    event: "PAGE_ERROR_SHOWN", path: "/orders/:id", name: "TypeError", message: "Order :id for :id not found", digest: "4129870345",
  });
  expect((await post({ ...sent, path: "https://evil.example/x" })).status).toBe(400);
  expect((await post({ ...sent, name: "<script>" })).status).toBe(400);
  expect((await post(sent, "https://evil.example")).status).toBe(403);
  expect(warn).toHaveBeenCalledTimes(1);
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
