import { once } from "node:events";
import { createServer } from "node:http";
import { cloudroomThreads, getThread } from "@cloudroom/db";
import { expect, it } from "vitest";
import { cloudroom } from "../../src/services/cloudroom/commands.js";
import { command } from "../../src/services/cloudroom/store.js";
import { createTestAppHarness } from "../helpers/test-app.js";
import { seedHostSession, seedProjectWithSource } from "../helpers/seed.js";

const cloudCatalogCases = ["omp", "antigravity"].flatMap(harness =>
  ["available", "missing", "unavailable", "empty"].map(state => ({ harness, state })),
);

it.each(cloudCatalogCases)("uses only the actual $harness Cloud harness and catalog: $state", async ({ harness, state }) => {
  const app = await createTestAppHarness();
  const { host } = seedHostSession(app.deps);
  const { project } = seedProjectWithSource(app.deps, { hostId: host.id });
  const service = cloudroom(app.deps);
  const model = harness === "omp" ? "test-provider/cloud-only" : "gemini-4-neon";
  const providerId = `acp-${harness}`;
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  const core = createServer(async (req, res) => {
    const json = (value: unknown, status = 200) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(value)); };
    if (req.url === "/v1/health") return json({});
    if (req.url === "/v1/ready") return json({ ready: true });
    if (req.url === "/v1/capabilities") return json({ version: 1, repository: "/code", stop: true, resume: true, launch_settings: true, direct_workspaces: true, harnesses: state === "missing" ? [] : [{ id: harness, model, reasoning_levels: ["high"], models: state === "unavailable" ? null : state === "empty" ? [] : [{ model, reasoning_levels: ["high"] }] }] });
    if (req.url?.includes("/stream?")) { res.writeHead(200, { "Content-Type": "text/event-stream" }); res.end(); return; }
    let text = ""; for await (const chunk of req) text += chunk;
    const body = JSON.parse(text || "{}");
    calls.push({ path: req.url!, body });
    json({ session_id: "cr_omp-start", receipt: { request_id: body.request_id, command: req.url === "/v1/sessions" ? "start" : "prompt", state: "accepted", input: {} }, saving: {} }, 202);
  });
  core.listen(0, "127.0.0.1"); await once(core, "listening");
  const address = core.address(); if (!address || typeof address === "string") throw new Error("No fixture address");
  try {
    await service.configure({ url: `http://127.0.0.1:${address.port}`, token: "x".repeat(40), projectId: project.id });
    const response = await app.app.request("/api/v1/threads", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ executionTarget: "cloud", requestId: "omp-start", projectId: project.id, providerId, origin: "app", model, reasoningLevel: "high", environment: { type: "project-default" }, input: [{ type: "text", text: "One synthetic prompt", mentions: [] }] }) });
    if (state !== "available") {
      expect(response.status).toBe(state === "empty" ? 400 : 503);
      expect(calls).toEqual([]);
      expect(app.db.select().from(cloudroomThreads).all()).toHaveLength(0);
      return;
    }
    expect(response.status, await response.clone().text()).toBe(201);
    const thread = await response.json();
    await expect.poll(() => calls.filter(call => call.path.endsWith("/prompts")).length).toBe(1);
    expect(calls.find(call => call.path === "/v1/sessions")?.body).toMatchObject({ request_id: "omp-start", harness, model, reasoning: "high" });
    expect(calls.filter(call => call.path === "/v1/sessions")).toHaveLength(1);
    expect(getThread(app.db, thread.id)?.providerId).toBe(providerId);
    expect(command(app.db, `first_${thread.id}`)?.state).toBe("accepted");
  } finally { service.stop(); core.closeAllConnections(); await new Promise<void>(resolve => core.close(() => resolve())); await app.cleanup(); }
}, 15000);
