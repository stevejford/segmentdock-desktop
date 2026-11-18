import { SandboxDirectory } from "../../src/services/cloudroom/sandboxes.js";
import { once } from "node:events";
import { createServer } from "node:http";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setCopyMacGithub } from "../../src/services/cloudroom/sync.js";
import { cloudroomCommands } from "@cloudroom/db";
import { cloudroomThreads, createThread } from "@cloudroom/db";
import { expect, it, vi } from "vitest";
import { cloudroom } from "../../src/services/cloudroom/commands.js";
import { createTestAppHarness } from "../helpers/test-app.js";
import { seedHostSession, seedProjectWithSource } from "../helpers/seed.js";

it("does not stack delivery retries while the current attempt is still pending", async () => {
  const harness = await createTestAppHarness();
  const { host } = seedHostSession(harness.deps);
  const { project } = seedProjectWithSource(harness.deps, { hostId: host.id });
  const service = cloudroom(harness.deps);
  await service.stop();
  const thread = createThread(harness.db, harness.hub, { projectId: project.id, executionTarget: "cloud", providerId: "codex", status: "active" });
  harness.db.insert(cloudroomThreads).values({ threadId: thread.id, coreUrl: `sandbox:${thread.id}`, sessionId: "cr_busy", startRequestId: "busy", model: "test-model", reasoning: "medium" }).run();
  let release: (() => void) | undefined;
  const held = new Promise<void>(resolve => { release = resolve; });
  const deliveries = vi.spyOn(service as unknown as { deliverPending: (id: string) => Promise<void> }, "deliverPending").mockImplementation(() => held);
  Object.assign(service, { syncLogins: async () => {}, uploadMacConfig: async () => {}, reportOnboarding: async () => {}, reportMacAccess: async () => {} });
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  try {
    service.start();
    await vi.advanceTimersByTimeAsync(6000);
    expect(deliveries).toHaveBeenCalledTimes(1);
    release?.();
    await new Promise(resolve => setImmediate(resolve));
    expect(deliveries).toHaveBeenCalledTimes(1);
  } finally {
    release?.();
    await service.stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
    await harness.cleanup();
  }
}, 20_000);

it("saves a paused follow-up before its stale sandbox reconnects, then delivers it once", async () => {
  const harness = await createTestAppHarness();
  await setCopyMacGithub(harness.deps, false);
  const { host } = seedHostSession(harness.deps);
  const { project } = seedProjectWithSource(harness.deps, { hostId: host.id });
  const service = cloudroom(harness.deps);
  let wakes = 0, gone = true, release: (() => void) | undefined;
  const held = new Promise<void>(resolve => { release = resolve; });
  const commands: string[] = [];
  let wakeAuth: string | undefined;
  const readBody = async (req: import("node:http").IncomingMessage) => { let text = ""; for await (const chunk of req) text += chunk; return text ? JSON.parse(text) : {}; };
  const core = createServer(async (req, res) => {
    const reply = (value: unknown, status = 200) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(value)); };
    if (req.url?.includes("/stream?")) { res.writeHead(200, { "Content-Type": "text/event-stream" }); res.end(); return; }
    const input = await readBody(req);
    if (gone) return reply({ error: "preview not found" }, 404);
    if (req.url === "/v1/health") return reply({});
    if (req.url === "/v1/capabilities") return reply({ version: 1, repository: "/code", stop: true, resume: true, launch_settings: true, workspaces: true, direct_workspaces: true, harnesses: [{ id: "codex", model: "test-model" }] });
    const command = req.url?.match(/^\/v1\/sessions\/cr_0\/(prompts|resume)/)?.[1];
    if (command) { commands.push(command); return reply({ session_id: "cr_0", receipt: { request_id: input.request_id, command: command === "prompts" ? "prompt" : command, input, state: "accepted" }, saving: {} }, 202); }
    reply({}, 404);
  });
  core.listen(0, "127.0.0.1"); await once(core, "listening");
  const coreAddress = core.address(); if (!coreAddress || typeof coreAddress === "string") throw new Error("missing fixture address");
  const website = createServer(async (req, res) => {
    const input = await readBody(req);
    const reply = (value: unknown) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(value)); };
    if (req.url === "/api/desktop/logins") return reply({ claude: false, codex: false, pi: false, github: false });
    if (input.action === "awake") return reply({ sandboxes: [], recheck_ms: 60_000 });
    if (input.action === "wake") { wakeAuth = req.headers.authorization; await held; if (++wakes > 2) gone = false; return reply({ thread: input.thread, state: "awake", generation: wakes, issue: null, origin: `http://127.0.0.1:${coreAddress.port}`, token: "t".repeat(64) }); }
    reply({ thread: input.thread, state: "asleep", generation: 1, issue: null });
  });
  website.listen(0, "127.0.0.1"); await once(website, "listening");
  const address = website.address(); if (!address || typeof address === "string") throw new Error("missing fixture address");
  try {
    await service.configure(null, { id: "11111111-1111-4111-8111-111111111111", email: "fixture@example.invalid" }, undefined, `http://127.0.0.1:${address.port}`, "a".repeat(64));
    await writeFile(join(harness.config.dataDir, "cloudroom-capability-cache.json"), JSON.stringify({ version: 1, repository: "/code", stop: true, resume: true, launch_settings: true, workspaces: true, direct_workspaces: true, harnesses: [{ id: "codex", model: "test-model" }] }));
    const thread = createThread(harness.db, harness.hub, { executionTarget: "cloud", projectId: project.id, providerId: "codex", status: "idle" });
    harness.db.insert(cloudroomThreads).values({ threadId: thread.id, coreUrl: `sandbox:${thread.id}`, sessionId: "cr_0", startRequestId: "start_0", model: "test-model", reasoning: "medium", queuePaused: true }).run();
    const response = await harness.app.request(`/api/v1/threads/${thread.id}/send`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestId: "saved-offline", mode: "auto", input: [{ type: "text", text: "Continue the app", mentions: [] }] }) });
    expect(response.status, await response.clone().text()).toBe(200);
    expect(wakes).toBe(0);
    expect(harness.db.select().from(cloudroomCommands).all().find(row => row.id === "saved-offline")).toMatchObject({ state: "sending" });
    release?.();
    await expect.poll(() => commands, { timeout: 15_000 }).toEqual(["prompts", "resume"]);
    expect(harness.db.select().from(cloudroomCommands).all().find(row => row.id === "saved-offline")).toMatchObject({ state: "accepted" });
    await expect.poll(() => harness.db.select().from(cloudroomCommands).all().find(row => row.command === "resume")?.state).toBe("accepted");
    await service.configure(null, { id: "11111111-1111-4111-8111-111111111111", email: "fixture@example.invalid" }, undefined, `http://127.0.0.1:${address.port}`, "b".repeat(64));
    await service.threadClient(thread.id);
    expect(wakes).toBe(4);
    expect(wakeAuth).toBe(`Basic ${Buffer.from(`11111111-1111-4111-8111-111111111111:${"b".repeat(64)}`).toString("base64")}`);
    expect(commands).toEqual(["prompts", "resume"]);

  } finally {
    release?.(); service.stop(); core.close(); website.close(); await harness.cleanup();
  }
}, 30_000);

it("drops a delayed account response even after switching away and back", async () => {
  let release: (() => void) | undefined;
  const held = new Promise<void>(resolve => { release = resolve; });
  let requests = 0;
  const server = createServer(async (_req, res) => {
    const first = ++requests === 1;
    if (first) await held;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ capabilities: { model: first ? "old" : "current" } }));
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); if (!address || typeof address === "string") throw new Error("missing fixture address");
  const owner = { website: `http://127.0.0.1:${address.port}`, userId: "11111111-1111-4111-8111-111111111111", token: "a".repeat(64) };
  let account = owner;
  const directory = new SandboxDirectory(async () => account);
  const old = directory.capabilities().then(value => ({ value, error: null }), error => ({ value: null, error }));
  try {
    await expect.poll(() => requests).toBe(1);
    account = { ...owner, userId: "22222222-2222-4222-8222-222222222222" }; directory.reset();
    account = owner; directory.reset();
    expect(await directory.capabilities()).toEqual({ model: "current" });
    release?.();
    expect((await old).error).toMatchObject({ message: expect.stringContaining("connection changed") });
    expect(await directory.capabilities()).toEqual({ model: "current" });
  } finally { release?.(); server.close(); }
});
