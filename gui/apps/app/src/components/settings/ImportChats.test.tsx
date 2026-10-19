// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ImportChats } from "./ImportChats";

const state = vi.hoisted(() => ({ sessions: [] as object[], mutate: vi.fn() }));
vi.mock("@/hooks/queries/cloudroom-queries", () => ({
  useNativeSessions: () => ({ isPending: false, error: null, data: { sessions: state.sessions } }),
  useImportSessions: () => ({ isPending: false, mutate: state.mutate }),
}));
vi.mock("@/hooks/queries/system-queries", () => ({ useSystemProviders: () => ({ data: [] }) }));
vi.mock("@/hooks/useHostDaemon", () => ({ useHostDaemon: () => ({ localHostId: "local-test-host" }) }));
vi.mock("@/components/ui/app-toast", () => ({ appToast: { success: vi.fn(), error: vi.fn() } }));
afterEach(() => { cleanup(); state.sessions = []; state.mutate.mockReset(); });

it("uses computer wording for an empty Linux-compatible import view", () => {
  render(<ImportChats />);
  expect(screen.getByText("No new agent chats on this computer.")).toBeDefined();
  expect(state.mutate).not.toHaveBeenCalled();
});

it("shows both recorded source accounts and imports native IDs only after an explicit click", () => {
  state.sessions = ["steve", "dream"].map((accountId, index) => ({ harness: "codex", id: `native-${index}`, title: `Synthetic ${index}`, cwd: "/project", updatedAt: Date.now(), cwdAvailable: index !== 0, source: { home: `/synthetic/${accountId}/.codex`, accountId } }));
  render(<ImportChats />);
  expect(screen.getByText(/2 recorded accounts/)).toBeDefined();
  expect(screen.getByText("/synthetic/steve/.codex · Account steve")).toBeDefined();
  expect(screen.getByText("/synthetic/dream/.codex · Account dream")).toBeDefined();
  expect(screen.getByText(/Chats with missing folders will open in Imported Codex chats/)).toBeDefined();
  expect(state.mutate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Import 2 chats" }));
  expect(state.mutate).toHaveBeenCalledExactlyOnceWith({ hostId: "local-test-host", sessions: [{ harness: "codex", id: "native-0" }, { harness: "codex", id: "native-1" }] }, expect.any(Object));
});
