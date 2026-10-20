// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { AccountView } from "../../../../../plugins/accounts/src/contract";
import { AccountsSection } from "../../../../../plugins/accounts/app";

const state = vi.hoisted(() => ({
  accounts: [] as AccountView[],
  call: vi.fn(),
  openUrl: vi.fn(),
}));
vi.mock("@get-bb/plugin-sdk/app", () => {
  const rpc = { call: state.call };
  return {
    definePluginApp: vi.fn(),
    useRpc: () => rpc,
    useRealtime: vi.fn(),
    useBbNavigate: () => ({ openUrl: state.openUrl }),
  };
});

function account(id: string, inUse = false): AccountView {
  return {
    id,
    name: null,
    email: `${id}@example.com`,
    plan: "Pro",
    inUse,
    connectionState: "connected",
    automatic: false,
    limitedUntil: null,
    error: null,
    windows: [{ label: "Weekly limit", usedPercent: 25, resetsAt: null }],
    needsSignIn: false,
  };
}
beforeEach(() => {
  state.accounts = [account("local", true), account("work")];
  state.call.mockImplementation(
    async (method: string, input: Record<string, unknown>) => {
      if (method === "accounts.list") return state.accounts;
      if (method === "accounts.use")
        state.accounts = state.accounts.map((a) => ({
          ...a,
          inUse: a.id === input.id,
          automatic: false,
        }));
      if (method === "accounts.rename")
        state.accounts = state.accounts.map((a) =>
          a.id === input.id ? { ...a, name: String(input.name) } : a,
        );
      if (method === "codex.automatic")
        state.accounts = state.accounts.map((a) => ({
          ...a,
          automatic: Boolean(input.enabled),
        }));
      if (method === "claude.start")
        return {
          sessionId: "fixture",
          authorizeUrl: "https://claude.ai/oauth/authorize",
        };
      return null;
    },
  );
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("shows both accounts and changes the default without starting another login", async () => {
  render(<AccountsSection provider="codex" />);
  const work = await screen.findByRole("group", {
    name: "work@example.com account",
  });
  expect(screen.getAllByRole("progressbar")).toHaveLength(2);
  fireEvent.click(within(work).getByRole("button", { name: "Set default" }));
  await waitFor(() => expect(within(work).getByText("Default")).toBeTruthy());
  expect(state.call).toHaveBeenCalledWith("accounts.use", {
    provider: "codex",
    id: "work",
  });
  expect(
    state.call.mock.calls.some(([method]) => /\.start$/.test(method)),
  ).toBe(false);
  expect(
    screen.getByRole("group", { name: "local@example.com account" }),
  ).toBeTruthy();
});

it("keeps automatic selection and rename/remove controls available", async () => {
  render(<AccountsSection provider="codex" />);
  await screen.findByRole("group", { name: "work@example.com account" });
  fireEvent.click(
    screen.getByRole("switch", { name: "Choose accounts automatically" }),
  );
  await waitFor(() =>
    expect(state.call).toHaveBeenCalledWith("codex.automatic", {
      enabled: true,
    }),
  );
  await waitFor(() =>
    expect(
      screen
        .getByRole("button", { name: "Actions for work@example.com" })
        .hasAttribute("disabled"),
    ).toBe(false),
  );
  fireEvent.keyDown(
    screen.getByRole("button", { name: "Actions for work@example.com" }),
    { key: "ArrowDown" },
  );
  fireEvent.click(await screen.findByRole("menuitem", { name: /Rename/ }));
  const name = screen.getByRole("textbox", { name: "Account name" });
  fireEvent.change(name, { target: { value: "Work subscription" } });
  fireEvent.blur(name);
  await waitFor(() =>
    expect(state.call).toHaveBeenCalledWith("accounts.rename", {
      provider: "codex",
      id: "work",
      name: "Work subscription",
    }),
  );
  fireEvent.keyDown(
    await screen.findByRole("button", {
      name: "Actions for Work subscription",
    }),
    { key: "ArrowDown" },
  );
  expect(await screen.findByRole("menuitem", { name: /Remove/ })).toBeTruthy();
});

it("starts a fresh sign-in after Connect without reusing a remembered identity", async () => {
  state.accounts = [
    { ...account("local"), connectionState: "missing", needsSignIn: true },
  ];
  render(<AccountsSection provider="claude-code" />);
  const connect = await screen.findByRole("button", {
    name: "Connect Claude Code account local@example.com",
  });
  expect(screen.queryByText("Default")).toBeNull();
  expect(state.openUrl).not.toHaveBeenCalled();
  fireEvent.click(connect);
  await waitFor(() =>
    expect(state.call).toHaveBeenCalledWith("claude.start", null),
  );
  expect(state.openUrl).toHaveBeenCalledWith(
    "https://claude.ai/oauth/authorize",
  );
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await screen.findByRole("button", {
    name: "Connect Claude Code account local@example.com",
  });
});

it("marks a legacy account with omitted connection state as unverified", async () => {
  state.accounts = [{ ...account("local", true), connectionState: undefined }];
  render(<AccountsSection provider="claude-code" />);
  const local = await screen.findByRole("group", {
    name: "local@example.com account",
  });
  expect(
    within(local).getByText("Connection could not be checked"),
  ).toBeTruthy();
  expect(state.openUrl).not.toHaveBeenCalled();
});

it("keeps mutation errors visible and offers an explicit retry", async () => {
  render(<AccountsSection provider="codex" />);
  const work = await screen.findByRole("group", {
    name: "work@example.com account",
  });
  state.call.mockRejectedValueOnce(new Error("Account could not be changed"));
  fireEvent.click(within(work).getByRole("button", { name: "Set default" }));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Account could not be changed",
  );
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});
