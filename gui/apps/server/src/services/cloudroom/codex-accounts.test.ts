import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { CodexAccounts } from "./codex-accounts.js";

const folders: string[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(
    folders
      .splice(0)
      .map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

async function setup() {
  const folder = await mkdtemp(join(tmpdir(), "codex-account-pool-"));
  folders.push(folder);
  const now = Date.now();
  const account = (id: string) => ({
    id,
    name: null,
    email: `${id}@example.test`,
    plan: "pro",
    accountId: id,
    error: null,
    accessToken: `synthetic-${id}`,
    expiresAt: now + 10 * 86400_000,
  });
  const state = {
    selected: "a",
    automatic: true,
    accounts: [account("a"), account("b")],
  };
  const usage = new Map<
    string,
    { primary: number; secondary: number; reset: number }
  >([
    ["a", { primary: 20, secondary: 80, reset: now + 60_000 }],
    ["b", { primary: 40, secondary: 50, reset: now + 3600_000 }],
  ]);
  const bonuses = new Map<
    string,
    {
      available_count: number;
      credits: {
        id: string;
        reset_type: string;
        status: string;
        granted_at: string;
        expires_at: string;
        is_supported_by_plan: boolean;
      }[];
    }
  >();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const id = (init.headers as Record<string, string>)["chatgpt-account-id"];
      if (url.endsWith("/rate-limit-reset-credits"))
        return Response.json(
          bonuses.get(id) ?? { available_count: 0, credits: [] },
        );
      const value = usage.get(id);
      if (!value) return new Response(null, { status: 503 });
      return Response.json({
        rate_limit: {
          primary_window: {
            used_percent: value.primary,
            reset_at: value.reset / 1000,
            limit_window_seconds: 18000,
          },
          secondary_window: {
            used_percent: value.secondary,
            reset_at: (now + 86400_000) / 1000,
            limit_window_seconds: 604800,
          },
        },
      });
    }),
  );
  const path = join(folder, "accounts.json");
  const create = () =>
    new CodexAccounts(
      async () => structuredClone(state),
      async () => "owner",
      path,
    );
  return { state, usage, bonuses, path, create };
}

it("prioritizes the limiting remaining allowance and preserves per-thread identity across mode changes and restart", async () => {
  const t = await setup();
  const accounts = t.create();
  const token = (env: Awaited<ReturnType<CodexAccounts["environment"]>>) =>
    env.find((entry) => entry.name === "CLOUDROOM_CODEX_ACCESS_TOKEN")?.value;
  expect(token(await accounts.environment("new-thread", true))).toBe(
    "synthetic-b",
  );
  expect(token(await accounts.environment("existing-thread", false))).toBe(
    "synthetic-a",
  );
  t.state.selected = "a";
  t.state.automatic = false;
  await accounts.request({ action: "automatic", enabled: false });
  expect(token(await accounts.environment("new-thread", true))).toBe(
    "synthetic-b",
  );
  expect(token(await t.create().environment("new-thread", false))).toBe(
    "synthetic-b",
  );
  expect(await readFile(`${t.path}.threads`, "utf8")).not.toContain(
    "synthetic-",
  );
  t.state.accounts = t.state.accounts.filter((account) => account.id !== "b");
  await accounts.request({ action: "remove", id: "b" });
  await expect(accounts.environment("new-thread", false)).rejects.toThrow(
    "was removed",
  );
});

it("skips exhausted accounts, uses unknown valid accounts as fallback, and rejects an entirely exhausted pool", async () => {
  const t = await setup();
  for (const value of t.usage.values()) value.primary = 100;
  await expect(t.create().environment("blocked", true)).rejects.toThrow(
    "No Codex account",
  );
  t.usage.delete("b");
  const env = await t.create().environment("unknown", true);
  expect(
    env.find((entry) => entry.name === "CLOUDROOM_CODEX_ACCOUNT_ID")?.value,
  ).toBe("b");
});

it("prefers the account whose supported bonus expires first without consuming it or exposing credit IDs", async () => {
  const t = await setup();
  const now = Date.now();
  for (const [id, days] of [
    ["a", 1],
    ["b", 2],
  ] as const)
    t.bonuses.set(id, {
      available_count: 1,
      credits: [
        {
          id: "private-credit-id",
          reset_type: "codex_rate_limits",
          status: "available",
          granted_at: new Date(now - 86400_000).toISOString(),
          expires_at: new Date(now + days * 86400_000).toISOString(),
          is_supported_by_plan: true,
        },
      ],
    });
  const accounts = t.create();
  expect(
    (await accounts.environment("bonus-thread", true)).find(
      (entry) => entry.name === "CLOUDROOM_CODEX_ACCOUNT_ID",
    )?.value,
  ).toBe("a");
  expect(
    JSON.stringify(await accounts.request({ action: "list" })),
  ).not.toContain("private-credit-id");
  expect(
    vi
      .mocked(fetch)
      .mock.calls.every(([, init]) => !init?.method || init.method === "GET"),
  ).toBe(true);
});

it("rechecks an unavailable failover after a fresh reset measurement while retaining its previous account", async () => {
  const t = await setup();
  const accounts = t.create();
  await accounts.environment("failed");
  t.usage.get("b")!.secondary = 100;
  expect((await accounts.failover("failed", "request"))?.to).toBeNull();
  const first = vi.mocked(fetch).mock.calls.length;
  await accounts.failover("failed", "request");
  expect(vi.mocked(fetch).mock.calls).toHaveLength(first);
  t.usage.get("b")!.secondary = 12;
  await new Promise((resolve) => setTimeout(resolve, 2));
  await accounts.request({ action: "automatic", enabled: false });
  expect((await accounts.failover("failed", "request"))?.to).toBe("b");
  expect(t.state.selected).toBe("a");
  await accounts.settleFailover("failed", "request");
  expect(await t.create().failover("failed", "request")).toBeNull();
});

it("loads models with the selected account without assigning or switching existing chats", async () => {
  const t = await setup();
  t.state.automatic = false;
  const accounts = t.create();
  await accounts.environment("existing", false);
  t.state.selected = "b";
  await accounts.request({ action: "use", id: "b" });
  const value = (
    env: Awaited<ReturnType<CodexAccounts["catalogEnvironment"]>>,
  ) => env.find((entry) => entry.name === "CLOUDROOM_CODEX_ACCOUNT_ID")?.value;
  expect(value(await accounts.catalogEnvironment())).toBe("b");
  expect(value(await accounts.environment("existing", false))).toBe("a");
  t.state.selected = null as unknown as string;
  await accounts.request({ action: "use", id: null });
  expect(await accounts.catalogEnvironment()).toEqual([]);
});

it("discovers models using the account automatic selection would assign to a new chat", async () => {
  const t = await setup();
  const accounts = t.create();
  const id = (env: Awaited<ReturnType<CodexAccounts["catalogEnvironment"]>>) => env.find(entry => entry.name === "CLOUDROOM_CODEX_ACCOUNT_ID")?.value;
  expect(id(await accounts.catalogEnvironment())).toBe("b");
  expect(id(await accounts.environment("automatic-chat", true))).toBe("b");
});
