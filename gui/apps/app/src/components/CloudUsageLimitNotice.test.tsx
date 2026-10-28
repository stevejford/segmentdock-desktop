// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CloudUsageLimitNotice } from "./CloudUsageLimitNotice";
import { openUrlInExternalBrowser } from "@/lib/url-open-routing";
vi.mock("@/lib/url-open-routing", () => ({ openUrlInExternalBrowser: vi.fn() }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
it.each([
  { issue: "setup", title: "Cloud access isn’t enabled", action: "View cloud access", path: "/billing" },
  { issue: "usage", title: "cloud usage limit", action: "Top up your usage", path: "/billing" },
  { issue: "capacity", title: "cloud sessions are in use", action: "Manage cloud sessions", path: "/agents" },
  { issue: "recovery", title: "cloud session needs attention", action: "Open cloud dashboard", path: "/agents" },
  { issue: "unavailable", title: "couldn’t be verified", action: "Check cloud connection", path: "/agents" },
] as const)("shows the correct recovery action for $issue", ({ issue, title, action, path }) => {
  render(<CloudUsageLimitNotice threadId="test-thread" issue={issue} />);
  expect(screen.getByLabelText("Cloud access").textContent).toContain(title);
  if (issue !== "usage") expect(screen.queryByText("Top up your usage")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: action }));
  expect(openUrlInExternalBrowser).toHaveBeenCalledWith("https://segmentdock.com" + path);
});
it("uses a neutral message when talking to an older server without a reason", () => {
  render(<CloudUsageLimitNotice threadId="test-thread" />);
  expect(screen.getByText("Cloud access couldn’t be verified.")).toBeDefined();
  expect(screen.queryByText("Top up your usage")).toBeNull();
});
