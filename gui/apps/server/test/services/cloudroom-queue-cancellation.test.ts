import { createServer, type ServerResponse } from "node:http";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { getThread } from "@cloudroom/db";
import { cloudroom } from "../../src/services/cloudroom/commands.js";
import { command } from "../../src/services/cloudroom/store.js";
import { createTestAppHarness } from "../helpers/test-app.js";
import { seedHostSession, seedProjectWithSource } from "../helpers/seed.js";

it.each(["starting", "uploading", "refused-delete", "already-started"])(
  "keeps queue cancellation safe while %s and after reconnecting",
  async (phase) => {
    const harness = await createTestAppHarness();
    const { host } = seedHostSession(harness.deps);
    const { project } = seedProjectWithSource(harness.deps, {
      hostId: host.id,
    });
    const service = cloudroom(harness.deps);
    const sent: string[] = [];
    const records: object[] = [];
    const streams = new Set<ServerResponse>();
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let uploadStarted = false;
    let cancelReached = false;
    const record = (kind: string, data: object) => {
      const value = {
        sequence: records.length + 1,
        timestamp_ms: Date.now(),
        session_id: "cr_cancel",
        kind,
        data,
      };
      records.push(value);
      for (const stream of streams)
        stream.write(
          `id: ${value.sequence}\nevent: record\ndata: ${JSON.stringify(value)}\n\n`,
        );
    };
    const core = createServer(async (req, res) => {
      const json = (body: unknown, status = 200) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(body));
      };
      if (req.url === "/v1/health") return json({});
      if (req.url === "/v1/ready") return json({ ready: true });
      if (req.url === "/v1/capabilities")
        return json({
          version: 1,
          repository: "/code/test",
          stop: true,
          resume: true,
          launch_settings: true,
          direct_workspaces: true,
          command_guard: true,
          attachments: true,
          queue_cancel: true,
          harnesses: [{ id: "codex", model: "test-model" }],
        });
      if (req.url?.includes("/stream?")) {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        const after = Number(
          new URL(req.url, "http://fixture").searchParams.get("after"),
        );
        for (const [index, value] of records.entries())
          if (index + 1 > after)
            res.write(
              `id: ${index + 1}\nevent: record\ndata: ${JSON.stringify(value)}\n\n`,
            );
        res.flushHeaders();
        streams.add(res);
        res.on("close", () => streams.delete(res));
        return;
      }
      let text = "";
      for await (const chunk of req) text += chunk;
      if (req.url?.includes("/attachments?")) {
        uploadStarted = true;
        await held;
        const query = new URL(req.url, "http://fixture").searchParams;
        const id = query.get("request_id");
        return json(
          {
            session_id: "cr_cancel",
            receipt: {
              request_id: id,
              command: "attach",
              state: "completed",
              input: { id, path: `/code/test/${query.get("name")}` },
            },
            saving: {},
          },
          202,
        );
      }
      const body = text ? JSON.parse(text) : {};
      if (req.url === "/v1/sessions") {
        if (phase === "starting") await held;
        record("native_identity", { id: "native" });
        record("state", { state: "idle" });
        return json(
          {
            session_id: "cr_cancel",
            receipt: {
              request_id: body.request_id,
              command: "start",
              state: "completed",
              input: {},
            },
            saving: {},
          },
          202,
        );
      }
      const action = String(req.url).split("/").pop();
      if (action === "cancel") {
        cancelReached = true;
        if (phase === "refused-delete" || phase === "already-started")
          return json(
            {
              code: "request_rejected",
              error:
                phase === "already-started"
                  ? "queued message is already being sent"
                  : "queued message not found",
            },
            409,
          );
      }
      if (action === "prompts") {
        if (body.request_id === "deleted" && phase === "refused-delete")
          return json({ error: "waking" }, 503);
        sent.push(body.request_id);
      }
      const receipt = {
        request_id: body.request_id,
        command: action === "prompts" ? "prompt" : action,
        state: "accepted",
        input: body,
      };
      record("receipt", receipt);
      if (action === "prompts" && String(body.request_id).startsWith("first_"))
        record("state", { state: "running", request_id: body.request_id });
      return json({ session_id: "cr_cancel", receipt, saving: {} }, 202);
    });
    core.listen(0, "127.0.0.1");
    await once(core, "listening");
    const address = core.address();
    if (!address || typeof address === "string")
      throw new Error("fixture did not listen");
    const request = (path: string, body?: unknown, method = "POST") =>
      harness.app.request(`/api/v1${path}`, {
        method,
        headers: { "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    const input = (text: string) => [{ type: "text", text, mentions: [] }];
    try {
      await service.configure({
        url: `http://127.0.0.1:${address.port}`,
        token: "x".repeat(40),
        projectId: project.id,
      });
      const created = await request("/threads", {
        executionTarget: "cloud",
        requestId: "cancel-start",
        projectId: project.id,
        providerId: "codex",
        origin: "app",
        model: "test-model",
        reasoningLevel: "high",
        environment: { type: "project-default" },
        input: input("start"),
      });
      expect(created.status, await created.clone().text()).toBe(201);
      const thread = await created.json();
      if (phase !== "starting")
        await expect
          .poll(() => getThread(harness.db, thread.id)?.status)
          .toBe("active");
      const attachmentRoot = join(
        harness.config.dataDir,
        "attachments",
        project.id,
      );
      await mkdir(attachmentRoot, { recursive: true });
      await writeFile(join(attachmentRoot, "note.txt"), "saved attachment");
      expect(
        (
          await request(`/threads/${thread.id}/send`, {
            requestId: "deleted",
            mode: "auto",
            input: [
              ...input("delete me"),
              ...(phase === "uploading"
                ? [{ type: "localFile", path: "note.txt" }]
                : []),
            ],
          })
        ).status,
      ).toBe(200);
      if (phase === "uploading")
        await expect.poll(() => uploadStarted).toBe(true);
      if (phase === "already-started")
        await expect
          .poll(() => command(harness.db, "deleted")?.state)
          .toBe("accepted");
      const deleting = Promise.resolve(
        request(
          `/threads/${thread.id}/queued-messages/deleted`,
          undefined,
          "DELETE",
        ),
      );
      if (phase === "uploading") {
        const quick = await Promise.race([
          deleting.then((r) => r.status),
          new Promise((resolve) => setTimeout(() => resolve("blocked"), 1500)),
        ]);
        expect(quick).toBe(200);
      }
      expect((await deleting).status).toBe(
        phase === "already-started" ? 409 : 200,
      );
      release();
      await expect
        .poll(() => command(harness.db, "deleted")?.state)
        .toBe(phase === "already-started" ? "accepted" : "cancelled");
      if (phase !== "starting")
        await expect.poll(() => cancelReached).toBe(true);
      expect(
        (
          await request(`/threads/${thread.id}/send`, {
            requestId: "kept",
            mode: "auto",
            input: input("keep working"),
          })
        ).status,
      ).toBe(200);
      await expect.poll(() => sent.includes("kept")).toBe(true);
      await service.configure({
        url: `http://127.0.0.1:${address.port}`,
        token: "x".repeat(40),
        projectId: project.id,
      });
      expect(
        (
          await request(`/threads/${thread.id}/send`, {
            requestId: "after-reconnect",
            mode: "auto",
            input: input("continue"),
          })
        ).status,
      ).toBe(200);
      await expect.poll(() => sent.includes("after-reconnect")).toBe(true);
      expect(sent.filter((id) => id === "deleted")).toHaveLength(
        phase === "already-started" ? 1 : 0,
      );
      expect(
        (
          await request(
            `/threads/${thread.id}/queued-messages/first_${thread.id}`,
            undefined,
            "DELETE",
          )
        ).status,
      ).toBe(404);
    } finally {
      release();
      service.stop();
      core.closeAllConnections();
      await new Promise<void>((resolve) => core.close(() => resolve()));
      await harness.cleanup();
    }
  },
  30_000,
);
