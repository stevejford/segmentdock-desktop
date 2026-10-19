import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { cloudroomCommands, cloudroomThreads, createConnection, createThread, getThread, threadPluginMetadata, threads, type DbConnection } from "@cloudroom/db";
import { eq } from "drizzle-orm";
import { createThreadRequestSchema } from "@cloudroom/server-contract";
import { expect, it, vi } from "vitest";
import { cloudroom } from "../../src/services/cloudroom/commands.js";
import * as harnessVersions from "../../src/services/cloudroom/harness-versions.js";
import { binding, command, commands, saveBinding } from "../../src/services/cloudroom/store.js";
import { startupQuota } from "../../src/services/cloudroom/startup-quota.js";
import { createTestAppHarness } from "../helpers/test-app.js";
import { seedHostSession, seedProjectWithSource } from "../helpers/seed.js";

const owner = "11111111-1111-4111-8111-111111111111";
const model = "gpt-6.1-sol";
const pending = { state: "pending", issue: "No connected Codex account has fresh available capacity. Waiting before checking again." };
const restarted = { state: "restarted", issue: "The sandbox restarted with another connected Codex account." };
const cancelled = { state: "cancelled", issue: "Cancelled by a newer action." };
const catalog = { version: 1, repository: "/code", stop: true, resume: true, launch_settings: true, direct_workspaces: true, root_workspace: true, attachments: true, harnesses: [{ id: "codex", model, models: [{ model, reasoning_levels: ["medium"] }] }, { id: "pi", model: "p/model", provider: "p" }] };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

async function fixture(options: { session?: string; provider?: string; codeFrom?: string; shared?: boolean; directory?: boolean; usage?: boolean } = {}) {
  const harness = await createTestAppHarness();
  const { host } = seedHostSession(harness.deps);
  const { project } = seedProjectWithSource(harness.deps, { hostId: host.id });
  const thread = createThread(harness.db, harness.hub, { projectId: project.id, executionTarget: "cloud", providerId: options.provider ?? "codex", title: "Synthetic quota start", status: "pending" });
  const login = { account: { id: owner, email: "quota@example.invalid" }, websiteUrl: "http://127.0.0.1:9", sandboxToken: "a".repeat(64) };
  await writeFile(join(harness.config.dataDir, "cloudroom.json"), JSON.stringify(login), { mode: 0o600 });
  harness.db.insert(cloudroomThreads).values({ threadId: thread.id, coreUrl: `sandbox:${options.shared ? "parent" : thread.id}`, sessionId: options.session ?? null, startRequestId: "first-start", model: options.provider === "pi" ? "p/model" : model, reasoning: "medium" }).run();
  harness.db.insert(cloudroomCommands).values({ id: `first_${thread.id}`, threadId: thread.id, command: "prompt", state: "sending", input: JSON.stringify({ text: "Read the marker and reply once", content: [{ type: "text", text: "Read the marker and reply once" }], ...(options.codeFrom ? { code_from: options.codeFrom } : {}) }), createdAt: Date.now() }).run();
  let now = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => now);
  const calls: { url: string; body: Record<string, unknown> | null }[] = [];
  let recovery: () => Promise<Response> = async () => Response.json(pending);
  let start: () => Promise<Response> = async () => Response.json({ code: "codex_usage_limit", error: "SECRET-CANARY" }, { status: 409 });
  let prompt: () => Promise<Response> = async () => Response.json({ session_id: "cr_first-start", receipt: { request_id: `first_${thread.id}`, command: "prompt", state: "accepted", input: {} }, saving: {} }, { status: 202 });
  let cancel: () => Promise<Response> = async () => Response.json(cancelled);
  const accountState = { selected: "a", automatic: false, accounts: options.usage ? ["a", "b"].map(id => ({ id, name: null, email: `${id}@example.test`, plan: "pro", accountId: id, error: null, accessToken: `synthetic-${id}`, expiresAt: now + 10 * 86400_000 })) : [] };
  let accountList: () => Promise<Response> = async () => Response.json(accountState);
  let usage: () => Promise<Response> = async () => Response.json({ rate_limit: { primary_window: { used_percent: 18, reset_at: (now + 3600_000) / 1000, limit_window_seconds: 18000 } } });
  let publish: () => Promise<Response> = async () => Response.json({});
  let coreToken = "x".repeat(40);
  if (options.directory) vi.spyOn(harnessVersions, "macHarnessVersions").mockResolvedValue({});
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null;
    calls.push({ url, body });
    if (url === `${login.websiteUrl}/api/desktop/codex-accounts`) {
      expect(new Headers(init?.headers).get("Authorization")).toBe(`Basic ${Buffer.from(`${owner}:${login.sandboxToken}`).toString("base64")}`);
      if (body?.action === "list") return accountList();
      if (body?.action === "usage") return publish();
      throw new Error(`Unexpected account mutation: ${body?.action}`);
    }
    if (url === "https://chatgpt.com/backend-api/wham/usage") return usage();
    if (url === "https://chatgpt.com/backend-api/wham/rate-limit-reset-credits") return Response.json({ available_count: 0, credits: [] });
    if (url === `${login.websiteUrl}/api/desktop/sandboxes`) {
      expect(new Headers(init?.headers).get("Authorization")).toBe(`Basic ${Buffer.from(`${owner}:${login.sandboxToken}`).toString("base64")}`);
      if (body?.action === "startup-quota") return recovery();
      if (body?.action === "startup-quota-cancel") return cancel();
      if (body?.action === "awake") return Response.json({ sandboxes: [], recheck_ms: 60_000 });
      if (body?.action === "mode") return Response.json({ enabled: true });
      if (body?.action === "archive") return Response.json({});
      if (body?.action === "label") return Response.json({});
      if (body?.action === "wake") return Response.json({ thread: body.thread, state: "awake", generation: 2, issue: null, origin: "https://core.example.test", token: coreToken });
      throw new Error(`Unexpected website action: ${body?.action}`);
    }
    if (options.directory && url.startsWith("https://core.example.test/") && new Headers(init?.headers).get("Authorization") !== `Bearer ${coreToken}`) return Response.json({ error: "Core routing is unavailable", code: "core_unavailable" }, { status: 503 });
    if (url === "https://core.example.test/v1/sessions") return start();
    if (url === "https://core.example.test/v1/sessions/cr_first-start/prompts") return prompt();
    if (url === "https://core.example.test/v1/capabilities") return Response.json(catalog);
    if (url.includes("/stream?")) return new Response("", { headers: { "content-type": "text/event-stream" } });
    if (url === "https://core.example.test/v1/ready") return Response.json({ ready: true });
    if (url === "https://core.example.test/v1/health") return Response.json({});
    if (url === "https://core.example.test/v1/sessions/cr_first-start/stop" || url.endsWith("/resume")) return Response.json({ session_id: "cr_first-start", receipt: { request_id: body?.request_id, command: url.endsWith("/stop") ? "stop" : "resume", state: "accepted", input: {} }, saving: {} }, { status: 202 });
    throw new Error(`Unexpected fixture request: ${url}`);
  }));
  const services: ReturnType<typeof cloudroom>[] = [];
  const reopened: DbConnection[] = [];
  function service() {
    const result = cloudroom({ ...harness.deps });
    Object.assign(result, { stopped: false, syncLogins: async () => {}, uploadMacConfig: async () => {}, ensureBranch: async () => {} });
    vi.spyOn(result, "start").mockImplementation(() => {});
    if (!options.directory) vi.spyOn(result.sandboxes, "connection").mockResolvedValue({ url: "https://core.example.test", token: "x".repeat(40) });
    vi.spyOn(result.sandboxes, "capabilities").mockResolvedValue(catalog);
    services.push(result);
    return result;
  }
  let current = service();
  return {
    harness, thread, calls, login, project, accountState,
    service: () => current,
    deliver: () => (current as unknown as { deliver(id: string): Promise<void> }).deliver(thread.id),
    advance: (ms: number) => { now += ms; },
    restart: () => {
      current.stop();
      const db = createConnection(harness.db.$client.serialize());
      reopened.push(db);
      harness.db = db;
      harness.deps.db = db;
      current = service();
    },
    respond: (fn: typeof recovery) => { recovery = fn; },
    rejectStart: (fn: typeof start) => { start = fn; },
    rejectPrompt: (fn: typeof prompt) => { prompt = fn; },
    cancel: (fn: typeof cancel) => { cancel = fn; },
    usage: (fn: typeof usage) => { usage = fn; },
    publish: (fn: typeof publish) => { publish = fn; },
    accountList: (fn: typeof accountList) => { accountList = fn; },
    expireCore: () => { coreToken = "y".repeat(40); },
    accept: () => { start = async () => Response.json({ session_id: "cr_first-start", receipt: { request_id: "first-start", command: "start", state: "accepted", input: {} }, saving: {} }, { status: 202 }); },
    cleanup: async () => { services.forEach(item => item.stop()); vi.restoreAllMocks(); vi.unstubAllGlobals(); await harness.cleanup(); reopened.forEach(db => db.$client.close()); },
  };
}

const recoveries = (f: Awaited<ReturnType<typeof fixture>>) => f.calls.filter(call => call.body?.action === "startup-quota");
const starts = (f: Awaited<ReturnType<typeof fixture>>) => f.calls.filter(call => call.url === "https://core.example.test/v1/sessions");
const prompts = (f: Awaited<ReturnType<typeof fixture>>) => f.calls.filter(call => call.url.endsWith("/prompts"));
const reports = (f: Awaited<ReturnType<typeof fixture>>) => f.calls.filter(call => call.url.endsWith("/codex-accounts") && call.body?.action === "usage");

it("awaits cached usage publication before pending recovery and retries a failed report without changing account policy", async () => {
  const f = await fixture({ usage: true });
  const gate = deferred<Response>();
  try {
    await f.service().codexAccounts.request({ action: "list" });
    await vi.waitFor(() => expect(reports(f)).toHaveLength(2));
    const reads = f.calls.filter(call => call.url === "https://chatgpt.com/backend-api/wham/usage").length;
    f.publish(() => gate.promise);
    const delivery = f.deliver();
    await vi.waitFor(() => expect(reports(f)).toHaveLength(4));
    expect(recoveries(f)).toHaveLength(0);
    gate.resolve(Response.json({ error: "Report reply lost" }, { status: 503 }));
    await delivery;
    expect(recoveries(f)).toHaveLength(1);
    f.publish(async () => Response.json({}));
    f.advance(30_001);
    await f.deliver();
    expect(reports(f)).toHaveLength(6);
    expect(recoveries(f)).toHaveLength(2);
    expect(f.calls.filter(call => call.url === "https://chatgpt.com/backend-api/wham/usage")).toHaveLength(reads);
    expect(f.accountState).toMatchObject({ selected: "a", automatic: false });
    expect(f.calls.filter(call => call.url.endsWith("/codex-accounts")).every(call => ["list", "usage"].includes(String(call.body?.action)))).toBe(true);
    expect(starts(f)).toHaveLength(1);
    expect(prompts(f)).toHaveLength(0);
  } finally { gate.resolve(Response.json({})); await f.cleanup(); }
});

it("rechecks cached provider usage failures during pending startup without an Accounts visit", async () => {
  const f = await fixture({ usage: true });
  try {
    f.usage(async () => new Response(null, { status: 503 }));
    await f.service().codexAccounts.request({ action: "list" });
    expect(reports(f)).toHaveLength(0);
    f.usage(async () => Response.json({ rate_limit: { primary_window: { used_percent: 18, reset_at: (Date.now() + 3600_000) / 1000 } } }));
    await f.deliver();
    expect(reports(f)).toHaveLength(2);
    expect(recoveries(f)).toHaveLength(1);
    expect(f.calls.filter(call => call.url === "https://chatgpt.com/backend-api/wham/usage")).toHaveLength(4);
    expect(reports(f).every(call => JSON.stringify(call.body).includes('"usedPercent":18'))).toBe(true);
  } finally { await f.cleanup(); }
});

it.each(["stop", "epoch", "owner", "website"])("does not publish usage or enroll after %s changes during the refresh", async kind => {
  const f = await fixture({ usage: true });
  const gate = deferred<Response>();
  try {
    if (kind === "website") f.accountList(() => gate.promise);
    else f.usage(() => gate.promise.then(response => response.clone()));
    const delivery = f.deliver();
    await vi.waitFor(() => expect(f.calls.filter(call => kind === "website" ? call.url.endsWith("/codex-accounts") : call.url === "https://chatgpt.com/backend-api/wham/usage")).toHaveLength(kind === "website" ? 1 : 2));
    const accountCalls = f.calls.filter(call => call.url.endsWith("/codex-accounts")).length;
    if (kind === "stop") await f.service().control(f.thread.id, "stop");
    if (kind === "epoch") f.service().stop();
    if (kind === "owner") await writeFile(join(f.harness.config.dataDir, "cloudroom.json"), JSON.stringify({ ...f.login, account: { ...f.login.account, id: "22222222-2222-4222-8222-222222222222" } }), { mode: 0o600 });
    if (kind === "website") await writeFile(join(f.harness.config.dataDir, "cloudroom.json"), JSON.stringify({ ...f.login, websiteUrl: "http://127.0.0.1:8" }), { mode: 0o600 });
    gate.resolve(Response.json(kind === "website" ? f.accountState : { rate_limit: { primary_window: { used_percent: 18 } } }));
    await delivery;
    expect(reports(f)).toHaveLength(0);
    expect(recoveries(f)).toHaveLength(0);
    expect(f.calls.filter(call => call.url.endsWith("/codex-accounts"))).toHaveLength(accountCalls);
    expect(f.calls.some(call => call.url.startsWith("http://127.0.0.1:8/"))).toBe(false);
    if (kind === "website") expect(f.calls.some(call => call.url.startsWith("https://chatgpt.com/"))).toBe(false);
    expect(starts(f)).toHaveLength(1);
    expect(prompts(f)).toHaveLength(0);
  } finally { gate.resolve(Response.json({})); await f.cleanup(); }
});

it("keeps the exact first prompt/model/request pending across restart and polls before one resumed Core start", async () => {
  const f = await fixture();
  try {
    const input = command(f.harness.db, `first_${f.thread.id}`)!.input;
    await f.deliver();
    expect(recoveries(f).map(call => call.body)).toEqual([{ action: "startup-quota", thread: f.thread.id, session: "cr_first-start", request: "first-start", model, intent: expect.any(String) }]);
    expect(f.service().threadStatus(f.thread.id)).toMatchObject({ failedStart: false, sessionId: null, starting: true, error: pending.issue });
    expect(command(f.harness.db, `first_${f.thread.id}`)).toMatchObject({ state: "sending", input });
    f.restart();
    f.accept();
    f.respond(async () => Response.json(restarted));
    await f.deliver();
    expect(starts(f)).toHaveLength(1);
    f.advance(30_001);
    await f.deliver();
    await f.deliver();
    expect(starts(f).map(call => call.body)).toEqual([expect.objectContaining({ request_id: "first-start", model, reasoning: "medium" }), expect.objectContaining({ request_id: "first-start", model, reasoning: "medium" })]);
    expect(prompts(f)).toHaveLength(1);
    expect(prompts(f)[0]!.body).toMatchObject({ request_id: `first_${f.thread.id}`, text: "Read the marker and reply once" });
    expect(binding(f.harness.db, f.thread.id)).toMatchObject({ sessionId: "cr_first-start", accountId: owner, model, reasoning: "medium", error: null });
    expect(f.calls.findIndex(call => call.body?.action === "startup-quota" && f.calls.indexOf(call) > f.calls.indexOf(recoveries(f)[0]!))).toBeLessThan(f.calls.lastIndexOf(starts(f)[1]!));
  } finally { await f.cleanup(); }
});

it("retries an uncertain website reply with the same identity and completion-based backoff without another Core POST", async () => {
  const f = await fixture();
  try {
    f.respond(async () => { f.advance(60_000); throw new Error("Lost website reply"); });
    await f.deliver();
    f.restart();
    await f.deliver();
    f.advance(29_999);
    await f.deliver();
    expect(recoveries(f)).toHaveLength(1);
    f.advance(2);
    f.respond(async () => Response.json(pending));
    await f.deliver();
    expect(recoveries(f)).toHaveLength(2);
    expect(recoveries(f)[0]!.body).toEqual(recoveries(f)[1]!.body);
    expect(starts(f)).toHaveLength(1);
    expect(prompts(f)).toHaveLength(0);
  } finally { await f.cleanup(); }
});

it.each(["unknown", "auth", "shared", "codeFrom", "pi", "afterAcceptance"])("does not recover %s as a first-start quota refusal", async kind => {
  const f = await fixture({ ...(kind === "shared" ? { shared: true } : {}), ...(kind === "codeFrom" ? { codeFrom: "source" } : {}), ...(kind === "pi" ? { provider: "pi" } : {}), ...(kind === "afterAcceptance" ? { session: "cr_first-start" } : {}) });
  try {
    if (kind === "unknown") f.rejectStart(async () => Response.json({ error: "codex_usage_limit" }, { status: 409 }));
    if (kind === "auth") f.rejectStart(async () => Response.json({ code: "codex_auth_required" }, { status: 409 }));
    if (kind === "afterAcceptance") f.rejectPrompt(async () => Response.json({ code: "codex_usage_limit" }, { status: 409 }));
    await f.deliver().catch(() => {});
    expect(recoveries(f)).toEqual([]);
    expect(startupQuota(f.harness.db, f.thread.id)?.phase).not.toBe("pending");
    expect(f.service().threadStatus(f.thread.id)?.error).not.toContain("SECRET-CANARY");
  } finally { await f.cleanup(); }
});

it("persists Stop before a rejected start returns and never enrolls its cancelled request", async () => {
  const f = await fixture();
  const gate = deferred<Response>();
  try {
    f.rejectStart(() => gate.promise);
    const delivery = f.deliver();
    await vi.waitFor(() => expect(starts(f)).toHaveLength(1));
    await f.service().control(f.thread.id, "stop");
    expect(f.calls.filter(call => call.body?.action === "startup-quota-cancel").map(call => call.body)).toEqual([{ action: "startup-quota-cancel", thread: f.thread.id, session: "cr_first-start", request: "first-start", model, intent: expect.any(String) }]);
    gate.resolve(Response.json({ code: "codex_usage_limit" }, { status: 409 }));
    await delivery;
    f.advance(300_001);
    f.restart();
    await f.deliver();
    expect(recoveries(f)).toHaveLength(0);
    expect(prompts(f)).toHaveLength(0);
    expect(f.service().threadStatus(f.thread.id)).toMatchObject({ paused: true, failedStart: true });
  } finally { gate.resolve(Response.json({ code: "codex_usage_limit" }, { status: 409 })); await f.cleanup(); }
});

it("ignores a late restarted response after Stop and recovers a lost cancellation reply", async () => {
  const f = await fixture();
  const gate = deferred<Response>();
  try {
    f.respond(() => gate.promise);
    const delivery = f.deliver();
    await vi.waitFor(() => expect(recoveries(f)).toHaveLength(1));
    f.cancel(async () => { throw new Error("Lost cancel reply"); });
    await f.service().control(f.thread.id, "stop");
    gate.resolve(Response.json(restarted));
    await delivery;
    f.accept();
    f.restart();
    f.advance(60_001);
    f.cancel(async () => Response.json(cancelled));
    await f.deliver();
    expect(startupQuota(f.harness.db, f.thread.id)).toMatchObject({ phase: "cancelled", cancelPending: false });
    expect(starts(f)).toHaveLength(1);
    expect(prompts(f)).toHaveLength(0);
  } finally { gate.resolve(Response.json(restarted)); await f.cleanup(); }
});

it("cancels pending recovery on newer input without appending or changing the saved first prompt", async () => {
  const f = await fixture();
  try {
    await f.deliver();
    const original = commands(f.harness.db, f.thread.id);
    await expect(f.service().send(getThread(f.harness.db, f.thread.id)!, { mode: "auto", input: [{ type: "text", text: "New draft remains unsent", mentions: [] }] })).rejects.toMatchObject({ status: 409, body: { code: "cloudroom_start_failed" } });
    expect(commands(f.harness.db, f.thread.id).map(item => item.input)).toEqual(original.map(item => item.input));
    expect(startupQuota(f.harness.db, f.thread.id)?.phase).toBe("cancelled");
    expect(starts(f)).toHaveLength(1);
    expect(prompts(f)).toHaveLength(0);
  } finally { await f.cleanup(); }
});

it("uses a new intent only for explicit Retry after Stop, keeping both Core IDs and the saved prompt", async () => {
  const f = await fixture();
  try {
    await f.deliver();
    const previous = startupQuota(f.harness.db, f.thread.id)!;
    await f.service().control(f.thread.id, "stop");
    await f.service().retryStart(f.thread.id);
    const next = startupQuota(f.harness.db, f.thread.id)!;
    expect(next).toMatchObject({ phase: "pending", request: previous.request, session: previous.session, model: previous.model });
    expect(next.intent).not.toBe(previous.intent);
    expect(recoveries(f).map(call => call.body?.intent)).toEqual([previous.intent, next.intent]);
    expect(starts(f).map(call => call.body?.request_id)).toEqual(["first-start", "first-start"]);
    expect(prompts(f)).toHaveLength(0);
  } finally { await f.cleanup(); }
});

it.each(["reply", "cancelAcknowledgment"])("forgets a cached sandbox when startup recovery is cancelled by %s", async kind => {
  const f = await fixture({ directory: true });
  try {
    if (kind === "reply") f.respond(async () => Response.json(cancelled));
    await f.deliver();
    if (kind === "cancelAcknowledgment") await f.service().control(f.thread.id, "stop");
    expect(startupQuota(f.harness.db, f.thread.id)).toMatchObject({ phase: "cancelled", cancelPending: false });
    expect(await f.service().sandboxes.connection(f.thread.id, { id: f.project.id, repository: null, folder: "/code" }, false)).toBeNull();
    expect(starts(f)).toHaveLength(1);
    expect(prompts(f)).toHaveLength(0);
  } finally { await f.cleanup(); }
});

it.each(["cancelled", "restarted", "legacy"])("refreshes an owned %s rejected start before explicit Retry readiness", async phase => {
  const f = await fixture({ directory: true });
  try {
    f.respond(async () => Response.json(phase === "restarted" ? restarted : cancelled));
    await f.deliver();
    if (phase === "restarted") await f.deliver().catch(() => {});
    const previous = startupQuota(f.harness.db, f.thread.id)!;
    if (phase === "legacy") f.harness.db.delete(threadPluginMetadata).where(eq(threadPluginMetadata.threadId, f.thread.id)).run();
    const project = { id: f.project.id, repository: null, folder: "/code" };
    await f.service().sandboxes.connection(f.thread.id, project, true);
    await f.service().sandboxes.connection("other-sandbox", project, true);
    const before = f.calls.length;
    const input = command(f.harness.db, `first_${f.thread.id}`)!.input;
    f.expireCore();
    f.accept();
    await f.service().retryStart(f.thread.id);
    expect(f.calls.slice(before).filter(call => call.body?.action === "wake").map(call => call.body?.thread)).toEqual([f.thread.id]);
    expect(f.calls[before]?.body).toMatchObject({ action: "wake", thread: f.thread.id });
    expect(binding(f.harness.db, f.thread.id)).toMatchObject({ sessionId: "cr_first-start", model, reasoning: "medium" });
    expect(starts(f).at(-1)!.body).toMatchObject({ request_id: previous.request, model, reasoning: "medium" });
    expect(prompts(f)).toHaveLength(1);
    expect(prompts(f)[0]!.body).toMatchObject({ request_id: `first_${f.thread.id}`, text: "Read the marker and reply once" });
    expect(JSON.parse(command(f.harness.db, `first_${f.thread.id}`)!.input)).toMatchObject(JSON.parse(input));
    expect(startupQuota(f.harness.db, f.thread.id)?.intent).not.toBe(previous.intent);
    expect(await f.service().sandboxes.connection("other-sandbox", project, false)).toEqual({ url: "https://core.example.test", token: "x".repeat(40) });
  } finally { await f.cleanup(); }
});

it("does not spin if the restarted account also refuses the exact first start", async () => {
  const f = await fixture();
  try {
    f.respond(async () => Response.json(restarted));
    await f.deliver();
    await f.deliver().catch(() => {});
    f.advance(300_001);
    await f.deliver();
    expect(recoveries(f)).toHaveLength(1);
    expect(starts(f)).toHaveLength(2);
    expect(f.service().threadStatus(f.thread.id)).toMatchObject({ failedStart: true, sessionId: null });
    expect(prompts(f)).toHaveLength(0);
    const intent = startupQuota(f.harness.db, f.thread.id)!.intent;
    vi.spyOn(f.service(), "newThreadsInSandboxes").mockResolvedValue(true);
    await f.service().create(createThreadRequestSchema.parse({
      requestId: "first-start", executionTarget: "cloud", projectId: f.thread.projectId,
      providerId: "codex", origin: "app", model, reasoningLevel: "medium", environment: { type: "project-default" },
      input: [{ type: "text", text: "Read the marker and reply once", mentions: [] }],
    }));
    expect(startupQuota(f.harness.db, f.thread.id)?.intent).toBe(intent);
    expect(recoveries(f)).toHaveLength(1);
    expect(starts(f)).toHaveLength(2);
  } finally { await f.cleanup(); }
});

it("keeps a late accepted empty session paused after Stop and sends the original prompt only after explicit Resume", async () => {
  const f = await fixture();
  const gate = deferred<Response>();
  try {
    f.rejectStart(() => gate.promise);
    const delivery = f.deliver();
    await vi.waitFor(() => expect(starts(f)).toHaveLength(1));
    await f.service().control(f.thread.id, "stop");
    gate.resolve(Response.json({ session_id: "cr_first-start", receipt: { request_id: "first-start", command: "start", state: "accepted", input: {} }, saving: {} }, { status: 202 }));
    await delivery;
    await f.deliver();
    expect(prompts(f)).toHaveLength(0);
    expect(binding(f.harness.db, f.thread.id)).toMatchObject({ sessionId: "cr_first-start", queuePaused: true });
    await f.service().control(f.thread.id, "resume");
    expect(prompts(f)).toHaveLength(1);
    expect(prompts(f)[0]!.body).toMatchObject({ request_id: `first_${f.thread.id}`, text: "Read the marker and reply once" });
    expect(recoveries(f)).toHaveLength(0);
  } finally { gate.resolve(Response.json({ code: "codex_usage_limit" }, { status: 409 })); await f.cleanup(); }
});

it.each(["archive", "model", "account", "epoch"])("does not start after %s changes while recovery is in flight", async kind => {
  const f = await fixture();
  const gate = deferred<Response>();
  try {
    f.respond(() => gate.promise);
    const delivery = f.deliver();
    await vi.waitFor(() => expect(recoveries(f)).toHaveLength(1));
    if (kind === "archive") f.harness.db.update(threads).set({ archivedAt: Date.now() }).where(eq(threads.id, f.thread.id)).run();
    if (kind === "model") saveBinding(f.harness.db, f.thread.id, { model: "gpt-6-sol" });
    if (kind === "account") await writeFile(join(f.harness.config.dataDir, "cloudroom.json"), JSON.stringify({ ...f.login, account: { ...f.login.account, id: "22222222-2222-4222-8222-222222222222" } }), { mode: 0o600 });
    if (kind === "epoch") f.service().stop();
    gate.resolve(Response.json(restarted));
    await delivery;
    await f.deliver().catch(() => {});
    expect(starts(f)).toHaveLength(1);
    expect(prompts(f)).toHaveLength(0);
  } finally { gate.resolve(Response.json(restarted)); await f.cleanup(); }
});

it("does not send the first prompt when Stop arrives after acceptance during attachment preparation", async () => {
  const f = await fixture();
  const gate = deferred<never[]>();
  try {
    f.accept();
    const upload = vi.fn(() => gate.promise);
    Object.assign(f.service(), { uploadAttachments: upload });
    const delivery = f.deliver();
    await vi.waitFor(() => expect(upload).toHaveBeenCalledOnce());
    const stopping = f.service().control(f.thread.id, "stop");
    await vi.waitFor(() => expect(binding(f.harness.db, f.thread.id)?.queuePaused).toBe(true));
    gate.resolve([]);
    await delivery;
    await stopping;
    expect(prompts(f)).toHaveLength(0);
    expect(command(f.harness.db, `first_${f.thread.id}`)?.state).toBe("sending");
    expect(f.calls.filter(call => call.url.endsWith("/stop"))).toHaveLength(1);
  } finally { gate.resolve([]); await f.cleanup(); }
});

it("does not let an in-flight explicit Retry override a newer Stop on a legacy rejected start", async () => {
  const f = await fixture();
  const gate = deferred<typeof catalog>();
  try {
    f.rejectStart(async () => Response.json({ code: "codex_auth_required" }, { status: 409 }));
    await f.deliver().catch(() => {});
    f.harness.db.delete(threadPluginMetadata).where(eq(threadPluginMetadata.threadId, f.thread.id)).run();
    await f.service().control(f.thread.id, "stop");
    const capabilities = vi.fn(() => gate.promise);
    Object.assign(f.service(), { capabilities });
    const retry = f.service().retryStart(f.thread.id);
    await vi.waitFor(() => expect(capabilities).toHaveBeenCalledOnce());
    await f.service().control(f.thread.id, "stop");
    gate.resolve(catalog);
    await retry;
    expect(starts(f)).toHaveLength(1);
    expect(prompts(f)).toHaveLength(0);
    expect(f.service().threadStatus(f.thread.id)).toMatchObject({ paused: true, failedStart: true });
  } finally { gate.resolve(catalog); await f.cleanup(); }
});
