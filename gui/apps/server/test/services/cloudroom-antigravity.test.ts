import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFile, mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { events } from "@cloudroom/db";
import { PERSONAL_PROJECT_ID } from "@cloudroom/domain";
import { expect, it } from "vitest";

import { cloudroom } from "../../src/services/cloudroom/commands.js";
import { createTestAppHarness } from "../helpers/test-app.js";

const binary = process.env.SEGMENTDOCK_TEST_CORE_BINARY;
const googleCloud = process.env.SEGMENTDOCK_TEST_CORE_GOOGLE_CLOUD === "1";
const structuredQuota = process.env.SEGMENTDOCK_TEST_CORE_STRUCTURED_QUOTA === "1";

it.skipIf(!binary)("projects live Antigravity context, native compaction, and quota from a real Core", async () => {
  const app = await createTestAppHarness();
  const service = cloudroom(app.deps);
  const root = await mkdtemp(join(tmpdir(), "segmentdock-cloud-antigravity-"));
  const home = join(root, "home");
  const agentHome = join(home, ".gemini", "antigravity-cli");
  const token = "test-only".repeat(8);
  const bin = join(home, ".local", "bin");
  await mkdir(agentHome, { recursive: true });
  await mkdir(bin, { recursive: true });
  await mkdir(join(root, "repo"));
  await mkdir(join(root, "state"));
  await copyFile(fileURLToPath(new URL("../fixtures/antigravity-acp-fixture.py", import.meta.url)), join(bin, "agy"));
  if (googleCloud) {
    await writeFile(join(agentHome, "segmentdock-google-cloud.json"), JSON.stringify({
      type: "service_account", project_id: "fixture-project", token_uri: "https://oauth2.googleapis.com/token",
    }), { mode: 0o600 });
    await writeFile(join(root, "state", "environment"),
      "SEGMENTDOCK_EXPECT_GOOGLE_ADC=1\nGEMINI_API_KEY=fixture-wrong-route\nGOOGLE_CLOUD_PROJECT=wrong-project\n");
  } else {
    await writeFile(join(agentHome, "cloudroom-models"), "gemini-4-neon\tGemini 4 Neon\thigh\n");
  }
  const core = spawn(binary!, [], {
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      PATH: "/usr/bin:/bin",
      HOME: home,
      CLOUDROOM_ACCOUNT_HOME: home,
      CLOUDROOM_REPOSITORY: join(root, "repo"),
      CLOUDROOM_STATE_DIR: join(root, "state"),
      CLOUDROOM_LISTEN: "127.0.0.1:0",
      CLOUDROOM_TOKEN: token,
      CLOUDROOM_STORE: "self-hosted",
      CLOUDROOM_LOCAL_HISTORY: "1",
      CLOUDROOM_UNPROTECTED_TEST_MODE: "1",
      ...(googleCloud ? { SEGMENTDOCK_HOSTED_ANTIGRAVITY: "1" } : {}),
    },
  });
  let output = "";
  for (const stream of [core.stdout, core.stderr]) {
    stream.on("data", (chunk: Buffer) => { output = (output + chunk.toString()).slice(-4000); });
  }
  try {
    const address = () => output.match(/Cloudroom listening on (127\.0\.0\.1:\d+)/)?.[1];
    await expect.poll(address, { timeout: 10000 }).toBeDefined();
    await service.configure({ url: `http://${address()}`, token, projectId: PERSONAL_PROJECT_ID });
    const response = await app.app.request("/api/v1/threads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        requestId: "cloud-neon-test",
        executionTarget: "cloud",
        projectId: PERSONAL_PROJECT_ID,
        providerId: "acp-antigravity",
        origin: "app",
        model: "gemini-4-neon",
        reasoningLevel: "high",
        environment: { type: "project-default" },
        input: [{ type: "text", text: "fixture prompt", mentions: [] }],
      }),
    });
    expect(response.status, await response.clone().text()).toBe(201);
    const thread = await response.json();
    const timeline = () => app.db.select().from(events).all()
      .filter(event => event.threadId === thread.id)
      .sort((left, right) => left.sequence - right.sequence)
      .map(event => JSON.parse(event.data));
    await expect.poll(() => timeline().some(event => event.type === "item/agentMessage/delta"), { timeout: 15000 }).toBe(true);
    await expect.poll(() => timeline().some(event => event.type === "turn/completed"), { timeout: 15000 }).toBe(true);
    const firstTurn = timeline();
    const contextIndex = firstTurn.findIndex(event => event.type === "thread/contextWindowUsage/updated");
    expect(contextIndex).toBeGreaterThanOrEqual(0);
    expect(contextIndex).toBeLessThan(firstTurn.findIndex(event => event.type === "turn/completed"));
    expect(firstTurn[contextIndex].contextWindowUsage).toEqual({ usedTokens: 2048, modelContextWindow: 524288, estimated: false });
    expect(firstTurn.some(event => event.delta === "fixture completed")).toBe(true);
    const compact = await app.app.request(`/api/v1/threads/${thread.id}/compact`, { method: "POST" });
    expect(compact.ok, await compact.clone().text()).toBe(true);
    await expect.poll(() => timeline().some(event => event.type === "thread/compacted"), { timeout: 15000 }).toBe(true);
    expect(timeline().filter(event => event.type === "thread/contextWindowUsage/updated").at(-1)?.contextWindowUsage)
      .toEqual({ usedTokens: 128, modelContextWindow: 524288, estimated: false });

    const limited = await app.app.request(`/api/v1/threads/${thread.id}/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestId: "cloud-neon-limit", mode: "auto",
        input: [{ type: "text", text: structuredQuota ? "structured quota fixture" : "quota fixture", mentions: [] }] }),
    });
    expect(limited.ok, await limited.clone().text()).toBe(true);
    await expect.poll(() => timeline().find(event => event.type === "system/error" && event.message === "Antigravity usage limit"), { timeout: 15000 })
      .toMatchObject({ detail: expect.stringContaining("Resets in 45m") });
  } finally {
    service.stop();
    if (core.exitCode === null && core.signalCode === null) {
      const closed = once(core, "close");
      core.kill();
      await closed;
    }
    await app.cleanup();
    await rm(root, { recursive: true, force: true });
  }
}, 45000);
