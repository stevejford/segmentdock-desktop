// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { useIsBrowserDimmingModalOpen } from "@/hooks/useBrowserDimmingModal";

function BrowserVisibilityProbe() {
  return <span data-testid="native-browser">{useIsBrowserDimmingModalOpen() ? "hidden" : "visible"}</span>;
}

vi.mock("@/hooks/queries/cloudroom-queries", () => ({ useCloudroomAccount: () => ({ data: { account: { id: "user" } } }) }));
vi.mock("@/lib/app-surface", () => ({
  fetchWithAppSurface: async () => new Response(JSON.stringify({ codes: [], left: 3, created: null }), { status: 200 }),
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
});

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

it("waits for a typing pause, stays open while typing, and does not focus a button", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "Date"] });
  localStorage.setItem("cloudroom.invites.startedAt", JSON.stringify(Date.now() - 2 * 24 * 60 * 60 * 1000));
  const { InviteOffer } = await import("./InviteOffer");
  render(<QueryClientProvider client={new QueryClient()}><InviteOffer /><BrowserVisibilityProbe /></QueryClientProvider>);

  for (let i = 0; i < 10; i++) {
    fireEvent.keyDown(window, { key: "a" });
    await wait(2_000);
  }
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByTestId("native-browser").textContent).toBe("visible");

  await wait(12_000);
  const dialog = screen.getByRole("dialog");
  expect(screen.getByRole("button", { name: "Back to workspace" })).toBeDefined();
  expect(document.activeElement).toBe(dialog);
  expect(screen.getByTestId("native-browser").textContent).toBe("hidden");

  for (let i = 0; i < 10; i++) {
    fireEvent.keyDown(document.activeElement!, { key: " " });
    await wait(2_000);
  }
  expect(screen.getByRole("dialog")).toBe(dialog);
  fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
  fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
  expect(screen.getByTestId("native-browser").textContent).toBe("hidden");
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByTestId("native-browser").textContent).toBe("visible");
});
