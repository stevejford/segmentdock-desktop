import { afterEach, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import {
  archiveThread,
  cloudroomCommands,
  cloudroomThreads,
  createPendingInteraction,
  createThread,
  environments,
  events,
  getEnvironment,
  getThread,
  queuedThreadMessages,
  threads,
  updateThread,
} from "@cloudroom/db";
import { threadScope, turnScope, type ThreadStatus } from "@cloudroom/domain";
import type { HostDaemonCommand } from "@cloudroom/host-daemon-contract";
import { cloudroom } from "../../src/services/cloudroom/commands.js";
import {
  CloudroomClient,
  type TeleportManifest,
  type TeleportStatus,
} from "../../src/services/cloudroom/client.js";
import {
  binding,
  teleportBlocked,
  teleportProgress,
} from "../../src/services/cloudroom/store.js";
import { teleports } from "../../src/services/cloudroom/teleport.js";
import * as copy from "../../src/services/cloudroom/project-copy.js";
import * as runtime from "../../src/services/threads/thread-runtime-config.js";
import * as threadCommands from "../../src/services/threads/thread-commands.js";
import { createQueuedMessageForThread } from "../../src/services/threads/queued-messages.js";
import { sendThreadMessage } from "../../src/services/threads/thread-send.js";
import { createTestAppHarness } from "../helpers/test-app.js";
import { registerHostRpcResponder } from "../helpers/host-rpc.js";
import {
  seedEnvironment,
  seedHostSession,
  seedProjectWithSource,
  seedQueuedMessage,
  seedStoredEvent,
  seedThread,
  seedThreadRuntimeState,
} from "../helpers/seed.js";

afterEach(() => vi.restoreAllMocks());

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function fixture() {
  const harness = await createTestAppHarness();
  const { host, session } = seedHostSession(harness.deps);
  const { project } = seedProjectWithSource(harness.deps, { hostId: host.id });
  const environment = seedEnvironment(harness.deps, {
    hostId: host.id,
    projectId: project.id,
    path: "/tmp/teleport-parent",
  });
  const parent = seedThread(harness.deps, {
    projectId: project.id,
    environmentId: environment.id,
  });
  seedThreadRuntimeState(harness.deps, {
    threadId: parent.id,
    environmentId: environment.id,
    providerThreadId: "native-parent",
    model: "test-model",
  });
  const service = cloudroom(harness.deps);
  service.teleportUrl = "http://127.0.0.1:9";
  const client = new CloudroomClient({
    url: service.teleportUrl,
    token: "x".repeat(40),
  });
  vi.spyOn(service, "teleportClient").mockResolvedValue(client);
  vi.spyOn(service, "followTeleport").mockImplementation(() => {});
  vi.spyOn(client, "capabilities").mockResolvedValue({ teleport: true });
  const check = vi
    .spyOn(client, "checkTeleport")
    .mockResolvedValue({ ok: true });
  vi.spyOn(copy, "planProjectCopy").mockResolvedValue(null);
  vi.spyOn(runtime, "resolveThreadRuntimeCommandConfig").mockResolvedValue({
    contributedEnv: [],
    dynamicTools: [],
    injectedSkillSources: [],
    instructionMode: "append",
    instructions: "Saved instructions",
    projectId: project.id,
    providerId: "codex",
    threadStoragePath: "/tmp/thread",
    workspacePath: environment.path!,
  });
  let manifest: TeleportManifest | undefined;
  let activated = false;
  const status = (id: string, active: boolean): TeleportStatus => ({
    request_id: id,
    session_id: active ? `cr_teleport_${id}` : null,
    phase: active ? "complete" : "uploading",
    output_started: active,
    error: null,
    workspace: `bb_${project.id}`,
    files: (manifest?.files ?? []).map((file, index) => ({
      index,
      offset: file.size,
      complete: true,
      path: file.path,
    })),
  });
  vi.spyOn(client, "prepareTeleport").mockImplementation(async (value) => {
    manifest = value;
    return status(value.request_id, false);
  });
  vi.spyOn(client, "activateTeleport").mockImplementation(async (id) => {
    activated = true;
    return status(id, true);
  });
  vi.spyOn(client, "teleportStatus").mockImplementation(async (id) =>
    status(id, activated),
  );
  vi.spyOn(client, "cancelTeleport").mockImplementation(async (id) => ({
    ...status(id, false),
    phase: "cancelled",
  }));
  const captures: Extract<HostDaemonCommand, { type: "thread.teleport" }>[] =
    [];
  const stops: string[] = [];
  let captureWait = Promise.resolve();
  const responder = registerHostRpcResponder(harness, {
    hostId: host.id,
    sessionId: session.id,
    handle: async ({ command }) => {
      if (command.type === "thread.stop") {
        stops.push(command.threadId);
        return { ok: true, result: { providerCheckpointId: null } };
      }
      if (command.type === "thread.teleport" && command.action === "capture") {
        captures.push(command);
        await captureWait;
        return {
          ok: true,
          result: {
            nativeId: "native-parent",
            files: [
              {
                path: "parent.jsonl",
                kind: "native",
                size: 1,
                sha256: "a".repeat(64),
                executable: false,
              },
              {
                path: "gui-history.json",
                kind: "context",
                size: 1,
                sha256: "b".repeat(64),
                executable: false,
              },
            ],
            omitted: [],
          },
        };
      }
      throw new Error(`Unexpected test command ${command.type}`);
    },
  });
  function child(
    providerId = "acp-omp",
    parentThreadId = parent.id,
    shared = false,
  ) {
    const workspace = shared
      ? environment
      : seedEnvironment(harness.deps, {
          hostId: host.id,
          projectId: project.id,
          path: `/tmp/teleport-child-${captures.length}-${Date.now()}-${Math.random()}`,
        });
    if (!shared)
      harness.db
        .update(environments)
        .set({ isWorktree: true })
        .where(eq(environments.id, workspace.id))
        .run();
    const thread = seedThread(harness.deps, {
      projectId: project.id,
      environmentId: workspace.id,
      providerId,
      parentThreadId,
    });
    seedThreadRuntimeState(harness.deps, {
      threadId: thread.id,
      environmentId: workspace.id,
      providerThreadId: `native-${thread.id}`,
      model: providerId === "codex" ? "test-model" : "qwen-model",
      inputText: `Finished work for ${thread.id}`,
    });
    return thread;
  }
  return {
    harness,
    parent,
    environment,
    child,
    client,
    check,
    captures,
    stops,
    setStatus: (threadId: string, status: ThreadStatus) =>
      harness.db
        .update(threads)
        .set({ status })
        .where(eq(threads.id, threadId))
        .run(),
    manifest: () => manifest,
    waitCapture: (promise: Promise<void>) => {
      captureWait = promise;
    },
    begin: () => teleports(harness.deps).begin(parent.id),
    complete: () =>
      vi.waitFor(() =>
        expect(teleportProgress(harness.db, parent.id)?.phase).toBe("complete"),
      ),
    cleanup: async () => {
      responder.unregister();
      service.stop();
      await harness.cleanup();
    },
  };
}

it("teleports the same parent with linked Local worktree history, including archived and pruned children", async () => {
  const f = await fixture();
  try {
    const omp = f.child();
    const codex = f.child("codex");
    archiveThread(f.harness.db, f.harness.hub, codex.id);
    const pruned = f.child("acp-omp", omp.id);
    archiveThread(f.harness.db, f.harness.hub, pruned.id);
    updateThread(f.harness.db, f.harness.hub, pruned.id, {
      environmentId: null,
    });
    const before = [omp, codex, pruned].map((child) =>
      getThread(f.harness.db, child.id),
    );
    const history = f.harness.db
      .select()
      .from(events)
      .all()
      .filter((event) => event.threadId !== f.parent.id);
    await f.begin();
    await f.complete();
    expect(getThread(f.harness.db, f.parent.id)).toMatchObject({
      id: f.parent.id,
      executionTarget: "cloud",
      environmentId: null,
    });
    expect(f.stops).toEqual([f.parent.id]);
    expect(f.captures[0]!.sessions?.map((source) => source.threadId)).toEqual([
      f.parent.id,
    ]);
    const saved = JSON.parse(f.captures[0]!.extraText!);
    expect(
      saved.threads
        .filter((source: { referenceOnly: boolean }) => source.referenceOnly)
        .map((source: { threadId: string }) => source.threadId)
        .sort(),
    ).toEqual([omp.id, codex.id, pruned.id].sort());
    expect(
      saved.threads.find(
        (source: { threadId: string }) => source.threadId === omp.id,
      ),
    ).toMatchObject({
      parentThreadId: f.parent.id,
      providerId: "acp-omp",
      harness: null,
      executionTarget: "local",
      referenceOnly: true,
      environment: { id: omp.environmentId, isWorktree: true },
      events: expect.arrayContaining([
        expect.objectContaining({
          type: "client/turn/requested",
          data: expect.objectContaining({
            input: [
              expect.objectContaining({ text: `Finished work for ${omp.id}` }),
            ],
          }),
        }),
      ]),
    });
    expect(
      saved.threads.find(
        (source: { threadId: string }) => source.threadId === pruned.id,
      ),
    ).toMatchObject({ referenceOnly: true, environment: null });
    expect(f.manifest()!.handoff).toContain("referenceOnly stay Local");
    for (const [index, child] of [omp, codex, pruned].entries()) {
      expect(getThread(f.harness.db, child.id)).toEqual(before[index]);
      expect(binding(f.harness.db, child.id)).toBeNull();
      expect(teleportProgress(f.harness.db, child.id)).toBeNull();
      expect(teleportBlocked(f.harness.db, child.id)).toBe(false);
      const response = await f.harness.app.request(
        `/api/v1/threads/${child.id}`,
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        parentThreadId: child.parentThreadId,
        environmentId: before[index]!.environmentId,
      });
    }
    expect(
      f.harness.db
        .select()
        .from(events)
        .all()
        .filter((event) => event.threadId !== f.parent.id),
    ).toEqual(history);
  } finally {
    await f.cleanup();
  }
});

it("keeps supported children in the parent's workspace in the existing native transfer", async () => {
  const f = await fixture();
  try {
    const shared = f.child("codex", f.parent.id, true);
    f.setStatus(shared.id, "active");
    await f.begin();
    await f.complete();
    expect(f.stops.sort()).toEqual([f.parent.id, shared.id].sort());
    expect(
      f.captures[0]!.sessions?.map((source) => source.threadId).sort(),
    ).toEqual([f.parent.id, shared.id].sort());
    expect(teleportProgress(f.harness.db, shared.id)).toMatchObject({
      owner: f.parent.id,
      phase: "complete",
    });
  } finally {
    await f.cleanup();
  }
});

it.each([
  "pending",
  "starting",
  "active",
  "stopping",
  "queued",
  "claimed",
  "interaction",
  "goal",
  "background",
] as const)(
  "rejects a %s isolated child before checking Cloud or stopping any thread",
  async (work) => {
    const f = await fixture();
    try {
      const child = f.child();
      if (["pending", "starting", "active", "stopping"].includes(work))
        f.setStatus(
          child.id,
          work as "pending" | "starting" | "active" | "stopping",
        );
      if (work === "queued" || work === "claimed") {
        const queued = seedQueuedMessage(f.harness.deps, {
          threadId: child.id,
          content: [{ type: "text", text: "Still needed", mentions: [] }],
          model: "qwen-model",
        });
        if (work === "claimed")
          f.harness.db
            .update(queuedThreadMessages)
            .set({ claimedAt: Date.now(), claimToken: "claim" })
            .where(eq(queuedThreadMessages.id, queued.id))
            .run();
      }
      if (work === "interaction")
        createPendingInteraction(f.harness.db, {
          threadId: child.id,
          originKind: "plugin",
          pluginId: "test",
          rendererId: "question",
          turnId: null,
          payload: "{}",
        });
      if (work === "goal")
        seedStoredEvent(f.harness.deps, {
          threadId: child.id,
          sequence: 3,
          scope: threadScope(),
          type: "thread/goal/updated",
          data: { status: "active", objective: "Unfinished goal" },
        });
      if (work === "background")
        seedStoredEvent(f.harness.deps, {
          threadId: child.id,
          sequence: 3,
          scope: turnScope("background-turn"),
          type: "item/started",
          itemId: "background",
          itemKind: "backgroundTask",
          data: {
            item: {
              id: "background",
              type: "backgroundTask",
              taskType: "local_bash",
              description: "Still running",
              status: "pending",
              taskStatus: "running",
            },
          },
        });
      await expect(f.begin()).rejects.toMatchObject({
        body: { code: "teleport_child_busy" },
      });
      expect(f.check).not.toHaveBeenCalled();
      expect(f.stops).toEqual([]);
      expect(f.harness.db.select().from(cloudroomThreads).all()).toEqual([]);
      expect(f.harness.db.select().from(cloudroomCommands).all()).toEqual([]);
      expect(teleportProgress(f.harness.db, f.parent.id)).toBeNull();
      expect(getThread(f.harness.db, child.id)).toMatchObject({
        parentThreadId: f.parent.id,
        executionTarget: "local",
        environmentId: child.environmentId,
      });
      if (work === "queued" || work === "claimed")
        expect(
          f.harness.db.select().from(queuedThreadMessages).all(),
        ).toHaveLength(1);
    } finally {
      await f.cleanup();
    }
  },
);

it.each(["resumed", "queued", "new busy child"] as const)(
  "rechecks a %s during preflight and leaves the parent running Local",
  async (change) => {
    const f = await fixture();
    const gate = deferred<{ ok: true }>();
    try {
      const child = f.child();
      f.check.mockReturnValue(gate.promise);
      const started = f.begin();
      const failure = expect(started).rejects.toMatchObject({
        body: { code: "teleport_child_busy" },
      });
      await vi.waitFor(() => expect(f.check).toHaveBeenCalledOnce());
      if (change === "resumed") f.setStatus(child.id, "active");
      else if (change === "queued")
        seedQueuedMessage(f.harness.deps, {
          threadId: child.id,
          content: [{ type: "text", text: "Follow up", mentions: [] }],
        });
      else f.setStatus(f.child().id, "active");
      gate.resolve({ ok: true });
      await failure;
      expect(f.stops).toEqual([]);
      expect(teleportProgress(f.harness.db, f.parent.id)?.phase).toBe(
        "cancelled",
      );
      expect(binding(f.harness.db, f.parent.id)).toBeNull();
      expect(getThread(f.harness.db, f.parent.id)?.executionTarget).toBe(
        "local",
      );
    } finally {
      gate.resolve({ ok: true });
      await f.cleanup();
    }
  },
);

it("rejects an internal queue request that crosses the transfer freeze before committing", async () => {
  const f = await fixture();
  const queueGate = deferred<void>();
  const queueStarted = deferred<void>();
  const captureGate = deferred<void>();
  try {
    const child = f.child("codex");
    const buildExecutionOptions = threadCommands.buildExecutionOptions;
    vi.spyOn(threadCommands, "buildExecutionOptions").mockImplementationOnce(
      async (...args) => {
        const execution = await buildExecutionOptions(...args);
        queueStarted.resolve();
        await queueGate.promise;
        return execution;
      },
    );
    const queued = createQueuedMessageForThread(f.harness.deps, {
      thread: child,
      payload: {
        input: [{ type: "text", text: "Resume later", mentions: [] }],
        model: "test-model",
        reasoningLevel: "medium",
        permissionMode: "full",
        serviceTier: "default",
      },
    });
    const failure = expect(queued).rejects.toMatchObject({
      body: { code: "teleport_in_progress" },
    });
    await queueStarted.promise;
    f.waitCapture(captureGate.promise);
    await f.begin();
    await vi.waitFor(() => expect(f.captures).toHaveLength(1));
    queueGate.resolve();
    await failure;
    expect(f.harness.db.select().from(queuedThreadMessages).all()).toEqual([]);
    captureGate.resolve();
    await f.complete();
  } finally {
    queueGate.resolve();
    captureGate.resolve();
    await f.cleanup();
  }
});

it("rejects an already-preparing Local send before appending a phantom turn or changing status", async () => {
  const f = await fixture();
  const sendGate = deferred<void>();
  const sendStarted = deferred<void>();
  const captureGate = deferred<void>();
  try {
    const child = f.child("codex");
    const before = f.harness.db
      .select()
      .from(events)
      .where(eq(events.threadId, child.id))
      .all();
    const resolve = vi
      .mocked(runtime.resolveThreadRuntimeCommandConfig)
      .getMockImplementation()!;
    vi.mocked(runtime.resolveThreadRuntimeCommandConfig).mockImplementationOnce(
      async (...args) => {
        sendStarted.resolve();
        await sendGate.promise;
        return resolve(...args);
      },
    );
    const sending = sendThreadMessage(f.harness.deps, {
      thread: child,
      environment: getEnvironment(f.harness.db, child.environmentId!)!,
      trigger: "user",
      payload: {
        mode: "start",
        input: [{ type: "text", text: "Resume local worker", mentions: [] }],
        model: "test-model",
        reasoningLevel: "medium",
        permissionMode: "full",
        serviceTier: "default",
      },
    });
    const failure = expect(sending).rejects.toMatchObject({
      body: { code: "teleport_in_progress" },
    });
    await sendStarted.promise;
    f.waitCapture(captureGate.promise);
    await f.begin();
    await vi.waitFor(() => expect(f.captures).toHaveLength(1));
    sendGate.resolve();
    await failure;
    expect(getThread(f.harness.db, child.id)).toMatchObject({
      status: "idle",
      executionTarget: "local",
      parentThreadId: f.parent.id,
    });
    expect(
      f.harness.db
        .select()
        .from(events)
        .where(eq(events.threadId, child.id))
        .all(),
    ).toEqual(before);
    expect(f.stops).toEqual([f.parent.id]);
    captureGate.resolve();
    await f.complete();
  } finally {
    sendGate.resolve();
    captureGate.resolve();
    await f.cleanup();
  }
});

it("rejects a scheduled Local send that reaches its queue wait after the transfer freeze", async () => {
  const f = await fixture();
  const sendGate = deferred<void>();
  const sendStarted = deferred<void>();
  const captureGate = deferred<void>();
  try {
    const child = f.child("codex");
    const build = threadCommands.buildExecutionOptions;
    vi.spyOn(threadCommands, "buildExecutionOptions").mockImplementationOnce(
      async (...args) => {
        const execution = await build(...args);
        sendStarted.resolve();
        await sendGate.promise;
        return execution;
      },
    );
    const sending = f.harness.app.request(`/api/v1/threads/${child.id}/send`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        mode: "start",
        input: [{ type: "text", text: "Run later", mentions: [] }],
        model: "test-model",
        sendAt: Date.now() + 60_000,
      }),
    });
    await sendStarted.promise;
    f.waitCapture(captureGate.promise);
    await f.begin();
    await vi.waitFor(() => expect(f.captures).toHaveLength(1));
    sendGate.resolve();
    const response = await sending;
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: "teleport_in_progress",
    });
    expect(f.harness.db.select().from(queuedThreadMessages).all()).toEqual([]);
    expect(getThread(f.harness.db, child.id)?.status).toBe("idle");
    captureGate.resolve();
    await f.complete();
  } finally {
    sendGate.resolve();
    captureGate.resolve();
    await f.cleanup();
  }
});

it("includes a completed child added during preflight and blocks its resume until the transfer finishes", async () => {
  const f = await fixture();
  const checkGate = deferred<{ ok: true }>();
  const captureGate = deferred<void>();
  try {
    f.check.mockReturnValue(checkGate.promise);
    f.waitCapture(captureGate.promise);
    const started = f.begin();
    await vi.waitFor(() => expect(f.check).toHaveBeenCalledOnce());
    const child = f.child();
    const grandchild = f.child("codex", child.id);
    checkGate.resolve({ ok: true });
    await started;
    await vi.waitFor(() => expect(f.captures).toHaveLength(1));
    expect(teleportBlocked(f.harness.db, child.id)).toBe(true);
    expect(teleportBlocked(f.harness.db, grandchild.id)).toBe(true);
    expect(teleportProgress(f.harness.db, child.id)).toBeNull();
    const unrelated = seedThread(f.harness.deps, {
      projectId: f.parent.projectId,
      environmentId: f.environment.id,
    });
    expect(teleportBlocked(f.harness.db, unrelated.id)).toBe(false);
    for (const thread of [child, grandchild]) {
      const response = await f.harness.app.request(
        `/api/v1/threads/${thread.id}/send`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            input: [{ type: "text", text: "Resume", mentions: [] }],
          }),
        },
      );
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({
        code: "teleport_in_progress",
      });
      expect(
        (await f.harness.app.request(`/api/v1/threads/${thread.id}`)).status,
      ).toBe(200);
    }
    const saved = JSON.parse(f.captures[0]!.extraText!);
    expect(
      saved.threads.filter(
        (source: { referenceOnly: boolean }) => source.referenceOnly,
      ),
    ).toHaveLength(2);
    captureGate.resolve();
    await f.complete();
    expect(teleportBlocked(f.harness.db, child.id)).toBe(false);
    expect(getThread(f.harness.db, child.id)).toMatchObject({
      parentThreadId: f.parent.id,
      executionTarget: "local",
      status: "idle",
    });
  } finally {
    checkGate.resolve({ ok: true });
    captureGate.resolve();
    await f.cleanup();
  }
});

it("releases reference children when a transfer is cancelled or its preflight is rejected", async () => {
  const f = await fixture();
  const captureGate = deferred<void>();
  try {
    const child = f.child();
    f.check.mockResolvedValueOnce({
      ok: false,
      code: "model_unavailable",
      error: "Unavailable",
      models: null,
    });
    await expect(f.begin()).rejects.toMatchObject({
      body: { code: "teleport_model_unavailable" },
    });
    expect(teleportBlocked(f.harness.db, child.id)).toBe(false);
    expect(f.stops).toEqual([]);
    f.waitCapture(captureGate.promise);
    await f.begin();
    await vi.waitFor(() => expect(f.captures).toHaveLength(1));
    expect(teleportBlocked(f.harness.db, child.id)).toBe(true);
    await teleports(f.harness.deps).cancel(f.parent.id);
    captureGate.resolve();
    await vi.waitFor(() =>
      expect(teleportProgress(f.harness.db, f.parent.id)?.phase).toBe(
        "cancelled",
      ),
    );
    expect(teleportBlocked(f.harness.db, child.id)).toBe(false);
    expect(teleportProgress(f.harness.db, child.id)).toBeNull();
    expect(getThread(f.harness.db, child.id)).toMatchObject({
      parentThreadId: f.parent.id,
      executionTarget: "local",
      environmentId: child.environmentId,
    });
  } finally {
    captureGate.resolve();
    await f.cleanup();
  }
});

it("still blocks open Cloud children and ignores deleted Local children", async () => {
  const f = await fixture();
  try {
    const child = f.child();
    f.harness.db
      .update(threads)
      .set({ deletedAt: Date.now(), status: "active" })
      .where(eq(threads.id, child.id))
      .run();
    const cloud = createThread(f.harness.db, f.harness.hub, {
      projectId: f.parent.projectId,
      providerId: "codex",
      executionTarget: "cloud",
      parentThreadId: f.parent.id,
      status: "idle",
    });
    await expect(f.begin()).rejects.toThrow("open Cloud child");
    expect(f.stops).toEqual([]);
    archiveThread(f.harness.db, f.harness.hub, cloud.id);
    await f.begin();
    await f.complete();
    expect(
      JSON.parse(f.captures[0]!.extraText!).threads.map(
        (source: { threadId: string }) => source.threadId,
      ),
    ).toEqual([f.parent.id]);
  } finally {
    await f.cleanup();
  }
});
