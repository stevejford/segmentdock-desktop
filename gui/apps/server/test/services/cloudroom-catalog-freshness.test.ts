import { access, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { cloudroomCommands, cloudroomThreads } from "@cloudroom/db";
import { createThreadRequestSchema } from "@cloudroom/server-contract";
import { expect, it, vi } from "vitest";
import { cloudroom } from "../../src/services/cloudroom/commands.js";
import { createTestAppHarness } from "../helpers/test-app.js";
import { seedHostSession, seedProjectWithSource } from "../helpers/seed.js";

const catalog = (model = "older-model") => ({
  version: 1, repository: "/code", stop: true, resume: true, launch_settings: true,
  workspaces: true, direct_workspaces: true,
  harnesses: [{ id: "codex", model, models: [{ model, reasoning_levels: ["medium"] }] }],
});
const connection = {
  account: { id: "11111111-1111-4111-8111-111111111111", email: "catalog@example.invalid" },
  websiteUrl: "http://127.0.0.1:9", sandboxToken: "a".repeat(64),
};

async function fixture() {
  const harness = await createTestAppHarness();
  const { host } = seedHostSession(harness.deps);
  const { project } = seedProjectWithSource(harness.deps, { hostId: host.id });
  const service = cloudroom(harness.deps);
  service.stop();
  vi.spyOn(service, "start").mockImplementation(() => {});
  vi.spyOn(service, "newThreadsInSandboxes").mockResolvedValue(true);
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("External network disabled in catalog fixture"); }));
  const path = join(harness.config.dataDir, "cloudroom-capability-cache.json");
  const login = join(harness.config.dataDir, "cloudroom.json");
  await writeFile(login, JSON.stringify(connection), { mode: 0o600 });
  await writeFile(path, JSON.stringify(catalog()), { mode: 0o600 });
  const request = () => createThreadRequestSchema.parse({
    executionTarget: "cloud", projectId: project.id, providerId: "codex", origin: "app",
    model: "gpt-6.1-sol", reasoningLevel: "medium", environment: { type: "project-default" },
    input: [{ type: "text", text: "Preserve this exact selected model and prompt", mentions: [] }],
  });
  return { harness, service, path, login, request, cleanup: async () => {
    service.stop(); vi.restoreAllMocks(); vi.unstubAllGlobals(); await harness.cleanup();
  } };
}

it("does not let a disk-only catalog veto GPT-6.1 and invalidates it when discovery is pending", async () => {
  const f = await fixture();
  const capabilities = vi.spyOn(f.service.sandboxes, "capabilities").mockResolvedValue(null);
  try {
    const request = f.request();
    const snapshot = JSON.stringify(request);
    const created = await f.service.create(request, true);
    expect(JSON.stringify(request)).toBe(snapshot);
    expect(f.harness.db.select().from(cloudroomThreads).get()).toMatchObject({ threadId: created.id, model: "gpt-6.1-sol", reasoning: "medium" });
    expect(JSON.parse(f.harness.db.select().from(cloudroomCommands).all().find(row => row.id === `first_${created.id}`)!.input))
      .toMatchObject({ text: "Preserve this exact selected model and prompt", awaiting_core: true });
    expect(await f.service.status()).toMatchObject({ ready: true, harnesses: null });
    await expect.poll(() => access(f.path).then(() => true, () => false)).toBe(false);
    await f.service.status();
    expect(capabilities).toHaveBeenCalledTimes(1);
    expect(await readFile(f.login, "utf8")).toBe(JSON.stringify(connection));
  } finally { await f.cleanup(); }
});

it("rejects unsupported models only while the current connection catalog is fresh", async () => {
  const f = await fixture();
  let now = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => now);
  const capabilities = vi.spyOn(f.service.sandboxes, "capabilities").mockResolvedValue(catalog());
  try {
    await f.service.status();
    await expect.poll(async () => (await f.service.status()).harnesses).not.toBeNull();
    await expect(f.service.create(f.request(), true)).rejects.toMatchObject({ status: 400, body: { code: "invalid_model" } });
    expect(f.harness.db.select().from(cloudroomThreads).all()).toHaveLength(0);
    now += 60_001;
    capabilities.mockResolvedValue(null);
    expect(await f.service.status()).toMatchObject({ ready: true, harnesses: null });
    await expect.poll(() => access(f.path).then(() => true, () => false)).toBe(false);
    expect(await f.service.create(f.request(), true)).toMatchObject({ providerId: "codex" });
    expect(f.harness.db.select().from(cloudroomThreads).get()).toMatchObject({ model: "gpt-6.1-sol", reasoning: "medium" });
  } finally { await f.cleanup(); }
});

it("invalidates old connection authority and ignores a late response after an account change", async () => {
  const f = await fixture();
  let now = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => now);
  const capabilities = vi.spyOn(f.service.sandboxes, "capabilities").mockResolvedValue(catalog());
  let release!: (value: unknown) => void;
  try {
    await f.service.status();
    await expect.poll(async () => (await f.service.status()).harnesses).not.toBeNull();
    now += 60_001;
    capabilities.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    await f.service.status();
    await expect.poll(() => typeof release).toBe("function");
    const changed = { ...connection, sandboxToken: "b".repeat(64), account: { ...connection.account, id: "22222222-2222-4222-8222-222222222222" } };
    await writeFile(f.login, JSON.stringify(changed), { mode: 0o600 });
    capabilities.mockResolvedValue(catalog("gpt-6.1-sol"));
    await f.service.status();
    await expect.poll(async () => (await f.service.status()).harnesses?.[0]?.model).toBe("gpt-6.1-sol");
    release(catalog());
    await new Promise(resolve => setImmediate(resolve));
    expect(await f.service.status()).toMatchObject({ harnesses: [{ model: "gpt-6.1-sol" }] });
    expect(await f.service.create(f.request(), true)).toMatchObject({ providerId: "codex" });
    expect(f.harness.db.select().from(cloudroomThreads).get()).toMatchObject({ model: "gpt-6.1-sol", reasoning: "medium" });
    expect(await readFile(f.login, "utf8")).toBe(JSON.stringify(changed));
  } finally { await f.cleanup(); }
});
