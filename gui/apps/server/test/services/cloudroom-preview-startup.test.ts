import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { cloudroom } from "../../src/services/cloudroom/commands.js";
import * as previews from "../../src/services/cloudroom/previews.js";
import * as sync from "../../src/services/cloudroom/sync.js";
import { createTestAppHarness } from "../helpers/test-app.js";

it("starts previews from a saved sandbox-only account and retries helper failure without changing its login", async () => {
  const harness = await createTestAppHarness();
  const service = cloudroom(harness.deps);
  service.stop();
  const connectionPath = join(harness.config.dataDir, "cloudroom.json");
  const connection = JSON.stringify({
    account: { id: "11111111-1111-4111-8111-111111111111", email: "preview@example.invalid" },
    websiteUrl: "http://127.0.0.1:9",
    sandboxToken: "a".repeat(64),
  });
  await writeFile(connectionPath, connection, { mode: 0o600 });
  await writeFile(join(harness.config.dataDir, "cloudroom-capability-cache.json"), JSON.stringify({
    version: 1,
    repository: "/code",
    stop: true,
    resume: true,
    launch_settings: true,
    previews: true,
    sync: true,
    harnesses: [{ id: "codex", model: "test-model" }],
  }), { mode: 0o600 });
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("Network disabled in preview startup fixture"); }));
  const setupSync = vi.spyOn(sync, "setupSync").mockResolvedValue(undefined);
  const setup = vi.spyOn(previews, "setupPreviews")
    .mockRejectedValueOnce(new Error("Preview helper temporarily unavailable"))
    .mockImplementation(async (deps) => {
      const folder = join(deps.config.dataDir, "cloudroom-preview");
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, "status.json"), JSON.stringify({ state: "connected", count: 0, checkedAt: Date.now() }));
    });
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  try {
    service.start();
    await expect.poll(() => setup.mock.calls.length).toBe(1);
    expect(await previews.previewStatus(harness.deps)).toMatchObject({ state: "offline" });
    await vi.advanceTimersByTimeAsync(28_500);
    expect(setup).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3_000);
    await expect.poll(() => setup.mock.calls.length).toBe(2);
    await expect.poll(() => previews.previewStatus(harness.deps)).toMatchObject({ state: "connected", count: 0 });
    expect(setupSync).not.toHaveBeenCalled();
    expect(await readFile(connectionPath, "utf8")).toBe(connection);
  } finally {
    service.stop();
    vi.useRealTimers();
    setup.mockRestore();
    setupSync.mockRestore();
    vi.unstubAllGlobals();
    await harness.cleanup();
  }
});
