import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { cloudroomThreads, createThread } from "@cloudroom/db";
import { expect, it, vi } from "vitest";
import { cloudroom } from "../../src/services/cloudroom/commands.js";
import * as harnessVersions from "../../src/services/cloudroom/harness-versions.js";
import { createTestAppHarness } from "../helpers/test-app.js";
import { seedHostSession, seedProjectWithSource } from "../helpers/seed.js";

it("does not prewarm for app startup or activity, while explicit cloud setup and view or typing still allocate", async () => {
  const harness = await createTestAppHarness();
  const { host } = seedHostSession(harness.deps);
  const { project } = seedProjectWithSource(harness.deps, { hostId: host.id });
  const service = cloudroom(harness.deps);
  service.stop();
  const thread = createThread(harness.db, harness.hub, { projectId: project.id, executionTarget: "cloud", providerId: "codex", title: "Sleeping cloud thread", status: "idle" });
  harness.db.insert(cloudroomThreads).values({ threadId: thread.id, coreUrl: `sandbox:${thread.id}`, sessionId: "cr_existing", startRequestId: "existing", model: "test-model", reasoning: "medium" }).run();
  await writeFile(join(harness.config.dataDir, "cloudroom.json"), JSON.stringify({
    account: { id: "11111111-1111-4111-8111-111111111111", email: "idle@example.invalid" },
    websiteUrl: "http://127.0.0.1:9", sandboxToken: "a".repeat(64),
  }), { mode: 0o600 });
  const syncLogins = vi.fn(async () => {});
  const uploadMacConfig = vi.fn(async () => {});
  Object.assign(service, { syncLogins, uploadMacConfig, reportOnboarding: async () => {} });
  vi.spyOn(harnessVersions, "macHarnessVersions").mockResolvedValue({});
  const calls: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    expect(String(input)).toBe("http://127.0.0.1:9/api/desktop/sandboxes");
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    calls.push(body);
    if (body.action === "awake") return Response.json({ sandboxes: [], recheck_ms: 60_000 });
    if (body.action === "mode") return Response.json({ sandboxes: true });
    if (body.action === "warm") return Response.json({});
    if (body.action === "wake") return Response.json({ thread: thread.id, state: "awake", generation: 1, issue: null, origin: "https://core.example.test", token: "t".repeat(64) });
    throw new Error(`Unexpected fixture action: ${body.action}`);
  }));
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  const activity = () => harness.app.request("/api/v1/cloudroom/account/activity", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
  });
  try {
    expect(await (await activity()).json()).toEqual({ ok: true });
    expect(calls).toEqual([]);
    expect(syncLogins).not.toHaveBeenCalled();
    expect(uploadMacConfig).not.toHaveBeenCalled();
    service.start();
    await vi.advanceTimersByTimeAsync(1500);
    await expect.poll(() => calls.some(call => call.action === "awake")).toBe(true);
    await vi.advanceTimersByTimeAsync(31_000);
    expect(await (await activity()).json()).toEqual({ ok: true });
    await new Promise(resolve => setImmediate(resolve));
    expect(calls.every(call => call.action === "awake")).toBe(true);
    service.stop();

    await service.wakeAhead(thread.id, "thread_view");
    service.sandboxes.forget(thread.id);
    await service.wakeAhead(thread.id, "thread_typing");
    expect(calls.filter(call => call.action === "wake")).toMatchObject([
      { thread: thread.id, project: project.id, trigger: "thread_view" },
      { thread: thread.id, project: project.id, trigger: "thread_typing" },
    ]);
    await service.warmSandbox(project.id);
    expect(calls.filter(call => call.action === "warm")).toEqual([
      { action: "warm", project: project.id, trigger: "composer", harnesses: {} },
    ]);
  } finally {
    service.stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    await harness.cleanup();
  }
});
