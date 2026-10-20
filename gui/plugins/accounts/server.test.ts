import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import accountsPlugin from "./server.js";

vi.mock("./src/claude.js", async (original) => ({
  ...(await original<object>()),
  localClaudeEmail: async () => "remembered@example.com",
}));

it.each([
  ["unauthenticated", "missing", true, false],
  ["expired", "missing", true, false],
  ["ready", "connected", false, true],
  ["unknown", "unknown", false, true],
])(
  "distinguishes a remembered Claude email from %s credentials",
  async (status, connectionState, needsSignIn, inUse) => {
    const directory = await mkdtemp(
      path.join(tmpdir(), "segmentdock-accounts-test-"),
    );
    const host = createFakePluginHost({
      pluginId: "accounts",
      dataDir: directory,
      sdk: {
        system: {
          providerStates: async () => ({
            providers: [
              { providerId: "claude-code", status, accountEmail: null },
            ],
          }),
        },
      },
    });
    try {
      await accountsPlugin(host.bb);
      const result = await host.harness.behavior.callRpc("accounts.list", {
        provider: "claude-code",
      });
      expect(result).toEqual([
        expect.objectContaining({
          id: "local",
          email: "remembered@example.com",
          connectionState,
          needsSignIn,
          inUse,
        }),
      ]);
    } finally {
      await host.harness.lifecycle.dispose();
      await rm(directory, { recursive: true, force: true });
    }
  },
);
