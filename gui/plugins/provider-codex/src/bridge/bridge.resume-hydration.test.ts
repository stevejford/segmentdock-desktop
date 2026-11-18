import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { experimental_createBridgeJsonRpcTestHarness as createBridgeJsonRpcTestHarness } from "@get-bb/plugin-sdk/provider-bridge/testing";
import { handleLine, resolveAppServerLaunch } from "./bridge.js";
import {
  FULL_ACCESS_SESSION_OPTIONS,
  stubFakeCodexAppServer,
} from "./fake-codex-app-server-harness.js";

const THREAD_ID = "thr_resume_hydration";
const PROVIDER_THREAD_ID = "codex-resume-hydration";

let harness: ReturnType<typeof createBridgeJsonRpcTestHarness>;
let workspaceDir: string;
let requestLogPath: string;

beforeEach(() => {
  workspaceDir = mkdtempSync(join(tmpdir(), "bb-codex-resume-hydration-"));
  requestLogPath = join(workspaceDir, "requests.jsonl");
  const scriptPath = join(workspaceDir, "script.json");
  writeFileSync(scriptPath, JSON.stringify({ requestLogPath }), "utf8");
  stubFakeCodexAppServer(scriptPath);
  harness = createBridgeJsonRpcTestHarness(handleLine);
});

afterEach(async () => {
  const cleanupId = 993_001;
  harness.sendRequest(cleanupId, "thread/stop", {
    threadId: THREAD_ID,
    providerThreadId: PROVIDER_THREAD_ID,
    intent: "release",
    activeTurnId: null,
  });
  await harness.waitForResponse(cleanupId).catch(() => undefined);
  harness.restore();
  vi.unstubAllEnvs();
  rmSync(workspaceDir, { recursive: true, force: true });
});

it("excludes turn history when it resumes a Codex thread", async () => {
  harness.sendRequest(1, "thread/resume", {
    threadId: THREAD_ID,
    providerThreadId: PROVIDER_THREAD_ID,
    cwd: workspaceDir,
    instructionMode: "append",
    options: { ...FULL_ACCESS_SESSION_OPTIONS },
  });
  expect((await harness.waitForResponse(1)).error).toBeUndefined();

  const requests = readFileSync(requestLogPath, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(requests).toContainEqual({
    method: "thread/resume",
    params: expect.objectContaining({ excludeTurns: true }),
  });
});

it.each(["segmentdock_https", "openai"])("resumes using saved provider %s instead of the current default", async (modelProvider) => {
  const scriptPath = join(workspaceDir, "script.json");
  writeFileSync(scriptPath, JSON.stringify({ requestLogPath, storedModelProvider: modelProvider }));
  stubFakeCodexAppServer(scriptPath);
  harness.sendRequest(1, "thread/resume", {
    threadId: THREAD_ID,
    providerThreadId: PROVIDER_THREAD_ID,
    cwd: workspaceDir,
    instructionMode: "append",
    options: { ...FULL_ACCESS_SESSION_OPTIONS },
  });
  expect((await harness.waitForResponse(1)).error).toBeUndefined();
  const requests = readFileSync(requestLogPath, "utf8").trim().split("\n").map(line => JSON.parse(line));
  expect(requests).toContainEqual({ method: "thread/read", params: { threadId: PROVIDER_THREAD_ID, includeTurns: false } });
  expect(requests).toContainEqual({ method: "thread/resume", params: expect.objectContaining({ modelProvider, excludeTurns: true }) });
});

it("selects the saved provider when launching the real Codex process", () => {
  expect(resolveAppServerLaunch({}, "codex", "segmentdock_https")).toEqual({ command: "codex", args: ["app-server", "-c", 'model_provider="segmentdock_https"'] });
  expect(resolveAppServerLaunch({}, "codex")).toEqual({ command: "codex", args: ["app-server"] });
});

it("resumes before a slow optional usage read and publishes its late result", async () => {
  const scriptPath = join(workspaceDir, "script.json");
  writeFileSync(scriptPath, JSON.stringify({
    requestLogPath,
    storedModelProvider: "segmentdock_https",
    rateLimitsDelayMs: 12_000,
    rateLimitsResponse: { rateLimits: { limitId: "codex", primary: { usedPercent: 35, windowDurationMins: 300, resetsAt: 1_900_000_000 } } },
  }));
  stubFakeCodexAppServer(scriptPath);
  const started = Date.now();
  harness.sendRequest(1, "thread/resume", {
    threadId: THREAD_ID,
    providerThreadId: PROVIDER_THREAD_ID,
    cwd: workspaceDir,
    instructionMode: "append",
    options: { ...FULL_ACCESS_SESSION_OPTIONS },
  });
  expect((await harness.waitForResponse(1)).error).toBeUndefined();
  expect(Date.now() - started).toBeLessThan(10_000);
  await expect.poll(() => harness.messages.some(message => message.method === "thread/delta" &&
    (message.params as { deltas?: { kind: string }[] })?.deltas?.some(delta => delta.kind === "provider.rateLimits")), { timeout: 15_000 }).toBe(true);
  const requests = readFileSync(requestLogPath, "utf8").trim().split("\n").map(line => JSON.parse(line));
  expect(requests).toContainEqual({ method: "thread/resume", params: expect.objectContaining({ modelProvider: "segmentdock_https" }) });
}, 30_000);
