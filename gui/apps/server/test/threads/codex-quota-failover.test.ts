import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { groupHostDaemonEvents } from "@cloudroom/host-daemon-contract";
import { turnScope } from "@cloudroom/domain";
import {
  events,
  deleteQueuedThreadMessage,
  threads,
  getThread,
  listEvents,
  listQueuedThreadMessages,
} from "@cloudroom/db";
import {
  internalAuthHeaders,
  listQueuedThreadCommands,
} from "../helpers/commands.js";
import { afterEach, expect, it, vi } from "vitest";
import { cloudroom } from "../../src/services/cloudroom/commands.js";
import { CodexAccounts } from "../../src/services/cloudroom/codex-accounts.js";
import {
  recoverCodexQuotaFailure,
  recoverPendingCodexQuotaFailovers,
} from "../../src/services/threads/codex-quota-failover.js";
import { retryFailedTurn } from "../../src/services/threads/turn-retry.js";
import { loadFailedTurn } from "../../src/services/threads/turn-failed.js";
import {
  seedEnvironment,
  seedEvent,
  seedHostSession,
  seedProjectWithSource,
  seedThread,
  seedThreadRuntimeState,
} from "../helpers/seed.js";
import { withTestHarness, type TestAppHarness } from "../helpers/test-app.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function fixture(
  harness: TestAppHarness,
  options: {
    accepted?: boolean;
    child?: boolean;
    code?: string;
    exhausted?: boolean;
    interrupted?: boolean;
  } = {},
) {
  const { host, session } = seedHostSession(harness.deps);
  const { project } = seedProjectWithSource(harness.deps, { hostId: host.id });
  const environment = seedEnvironment(harness.deps, {
    hostId: host.id,
    projectId: project.id,
  });
  const parent = options.child
    ? seedThread(harness.deps, {
        projectId: project.id,
        environmentId: environment.id,
      })
    : null;
  const thread = seedThread(harness.deps, {
    projectId: project.id,
    environmentId: environment.id,
    status: "error",
    parentThreadId: parent?.id,
  });
  seedThreadRuntimeState(harness.deps, {
    threadId: thread.id,
    environmentId: environment.id,
    providerThreadId: "same-rollout",
    inputText: "Implement feature and run tests",
    model: "gpt-6.1-sol",
  });
  const requestId = loadFailedTurn(harness.db, thread.id)!.request.requestId;
  let sequence = 3;
  const event = (type: string, data: Record<string, unknown>) =>
    seedEvent(harness.deps, {
      threadId: thread.id,
      environmentId: environment.id,
      providerThreadId: "same-rollout",
      sequence: sequence++,
      scope:
        type === "system/thread/interrupted"
          ? { kind: "thread" }
          : { kind: "turn", turnId: "failed-turn" },
      type,
      data,
    } as Parameters<typeof seedEvent>[1]);
  event("turn/started", { providerThreadId: "same-rollout" });
  if (options.accepted !== false)
    event("turn/input/accepted", {
      providerThreadId: "same-rollout",
      clientRequestId: requestId,
    });
  event("provider/error", {
    providerThreadId: "same-rollout",
    message: "Usage limit reached",
    errorInfo: {
      category: "rate-limit",
      providerCode: options.code ?? "usageLimitExceeded",
      httpStatusCode: 429,
    },
  });
  event("turn/completed", {
    providerThreadId: "same-rollout",
    status: "failed",
  });
  if (options.interrupted)
    event("system/thread/interrupted", { reason: "manual-stop" });
  const state = {
    selected: "steve",
    automatic: false,
    accounts: ["steve", "dream"].map((id) => ({
      id,
      name: null,
      email: `${id}@example.test`,
      plan: "pro",
      accountId: id,
      error: null,
      accessToken: `synthetic-${id}`,
      expiresAt: Date.now() + 86400_000,
    })),
  };
  const measured: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const id = (init.headers as Record<string, string>)["chatgpt-account-id"];
      if (url.endsWith("/rate-limit-reset-credits"))
        return Response.json({
          available_count: id === "dream" ? 1 : 0,
          credits: [],
        });
      measured.push(id);
      return Response.json({
        rate_limit: {
          primary_window: {
            used_percent: 10,
            reset_at: (Date.now() + 3600_000) / 1000,
            limit_window_seconds: 18000,
          },
          secondary_window: {
            used_percent: id === "steve" || options.exhausted ? 100 : 12,
            reset_at: (Date.now() + 86400_000) / 1000,
            limit_window_seconds: 604800,
          },
        },
      });
    }),
  );
  const path = join(harness.deps.config.dataDir, "synthetic-codex-pool.json");
  const create = () =>
    new CodexAccounts(
      async () => structuredClone(state),
      async () => "owner",
      path,
    );
  const accounts = create();
  await accounts.environment(thread.id);
  Object.assign(cloudroom(harness.deps), { codexAccounts: accounts });
  const requests = () =>
    listEvents(harness.db, { threadId: thread.id })
      .filter((row) => row.type === "client/turn/requested")
      .map((row) => JSON.parse(row.data));
  const binding = async () =>
    JSON.parse(await readFile(`${path}.threads`, "utf8"));
  return {
    accounts,
    host,
    session,
    binding,
    create,
    environment,
    event,
    measured,
    parent,
    requestId,
    requests,
    state,
    thread,
  };
}

it("switches only the exhausted chat in manual-default mode and continues the same accepted conversation and model once", async () => {
  await withTestHarness(async (harness) => {
    const t = await fixture(harness);
    expect(
      await recoverCodexQuotaFailure(harness.deps, t.thread.id, t.accounts),
    ).toBe(true);
    expect(t.requests()).toHaveLength(2);
    const commands = listQueuedThreadCommands(
      harness,
      "turn.submit",
      t.thread.id,
    );
    expect(commands).toHaveLength(1);
    expect(commands[0]).toMatchObject({
      options: { model: "gpt-6.1-sol" },
      resumeContext: {
        providerId: "codex",
        providerThreadId: "same-rollout",
        contributedEnv: expect.arrayContaining([
          expect.objectContaining({
            name: "CLOUDROOM_CODEX_ACCOUNT_ID",
            value: "dream",
          }),
        ]),
      },
    });
    expect(t.requests()[1]).toMatchObject({
      retryOfRequestId: t.requestId,
      retryAttempt: 2,
      execution: { model: "gpt-6.1-sol", reasoningLevel: "medium" },
      input: [{ text: "Please continue.", visibility: "agent-only" }],
    });
    expect((await t.binding()).threads[t.thread.id]).toBe("dream");
    expect(t.state.selected).toBe("steve");
    expect(t.state.automatic).toBe(false);
    expect(await t.accounts.environment("another-chat")).toContainEqual(
      expect.objectContaining({
        name: "CLOUDROOM_CODEX_ACCOUNT_ID",
        value: "steve",
      }),
    );
    expect(
      listEvents(harness.db, { threadId: t.thread.id }).some(
        (row) =>
          row.type === "provider/warning" &&
          row.data.includes("dream@example.test"),
      ),
    ).toBe(true);
    expect(
      await recoverCodexQuotaFailure(harness.deps, t.thread.id, t.accounts),
    ).toBe(false);
    expect(t.requests()).toHaveLength(2);
  });
});

it("recovers child chats and resends original input only when it was never accepted", async () => {
  await withTestHarness(async (harness) => {
    const t = await fixture(harness, { accepted: false, child: true });
    expect(
      await recoverCodexQuotaFailure(harness.deps, t.thread.id, t.accounts),
    ).toBe(true);
    expect(t.requests()[1]).toMatchObject({
      input: [
        { text: "Implement feature and run tests", visibility: "agent-only" },
      ],
    });
    expect(getThread(harness.db, t.thread.id)?.parentThreadId).toBe(
      t.parent!.id,
    );
  });
});

it.each([
  { code: "httpConnectionFailed" },
  { code: "serverOverloaded" },
  { interrupted: true },
])(
  "does not switch on transient errors or a user interruption: %j",
  async (options) => {
    await withTestHarness(async (harness) => {
      const t = await fixture(harness, options);
      expect(
        await recoverCodexQuotaFailure(harness.deps, t.thread.id, t.accounts),
      ).toBe(false);
      expect(t.requests()).toHaveLength(1);
      expect((await t.binding()).threads[t.thread.id]).toBe("steve");
      expect(t.measured).toEqual([]);
    });
  },
);

it("leaves a failed chat and its account intact when every alternative is exhausted", async () => {
  await withTestHarness(async (harness) => {
    const t = await fixture(harness, { exhausted: true });
    expect(
      await recoverCodexQuotaFailure(harness.deps, t.thread.id, t.accounts),
    ).toBe(false);
    expect(t.requests()).toHaveLength(1);
    expect((await t.binding()).threads[t.thread.id]).toBe("steve");
    expect(listQueuedThreadMessages(harness.db, t.thread.id)).toHaveLength(0);
  });
});

it("recovers the persisted binding-before-dispatch gap once after restart and excludes simultaneous retries", async () => {
  await withTestHarness(async (harness) => {
    const t = await fixture(harness);
    await t.accounts.failover(t.thread.id, t.requestId);
    const restarted = t.create();
    Object.assign(cloudroom(harness.deps), { codexAccounts: restarted });
    await Promise.all([
      recoverPendingCodexQuotaFailovers(harness.deps, restarted),
      recoverPendingCodexQuotaFailovers(harness.deps, restarted),
    ]);
    expect(t.requests()).toHaveLength(2);
    expect(await restarted.pendingFailovers()).toEqual([]);
    await recoverPendingCodexQuotaFailovers(harness.deps, t.create());
    expect(t.requests()).toHaveLength(2);
    expect(
      await readFile(
        `${harness.deps.config.dataDir}/synthetic-codex-pool.json.threads`,
        "utf8",
      ),
    ).not.toContain("synthetic-");
  });
});

it("does not resume work if Stop arrives while alternative usage is being measured", async () => {
  await withTestHarness(async (harness) => {
    const t = await fixture(harness);
    const fetchUsage = globalThis.fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init: RequestInit) => {
        if (input.endsWith("/usage"))
          t.event("system/thread/interrupted", { reason: "manual-stop" });
        return fetchUsage(input, init);
      }),
    );
    expect(
      await recoverCodexQuotaFailure(harness.deps, t.thread.id, t.accounts),
    ).toBe(false);
    expect(t.requests()).toHaveLength(1);
    expect((await t.binding()).threads[t.thread.id]).toBe("steve");
    expect(listQueuedThreadMessages(harness.db, t.thread.id)).toHaveLength(0);
  });
});

it("handles a settled child quota event before announcing failure or notifying its parent", async () => {
  await withTestHarness(async (harness) => {
    const t = await fixture(harness, { child: true });
    harness.db.delete(events).where(eq(events.type, "turn/completed")).run();
    harness.db
      .update(threads)
      .set({ status: "active" })
      .where(eq(threads.id, t.thread.id))
      .run();
    const response = await harness.app.request("/internal/session/events", {
      method: "POST",
      headers: internalAuthHeaders(harness, { hostId: t.host.id }),
      body: JSON.stringify({
        sessionId: t.session.id,
        eventGroups: groupHostDaemonEvents([
          {
            threadId: t.thread.id,
            event: {
              type: "turn/completed",
              threadId: t.thread.id,
              providerThreadId: "same-rollout",
              scope: turnScope("failed-turn"),
              status: "failed",
            },
          },
        ]),
      }),
    });
    expect(response.status).toBe(200);
    await vi.waitFor(() => expect(t.requests()).toHaveLength(2));
    expect(getThread(harness.db, t.thread.id)?.status).toBe("active");
    expect(listQueuedThreadMessages(harness.db, t.parent!.id)).toHaveLength(0);
    expect((await t.binding()).threads[t.thread.id]).toBe("dream");
  });
});

it("retires an intent after a durable queued retry and never recreates a cancelled continuation on restart", async () => {
  await withTestHarness(async (harness) => {
    const t = await fixture(harness);
    await t.accounts.failover(t.thread.id, t.requestId);
    await retryFailedTurn(harness.deps, {
      thread: getThread(harness.db, t.thread.id)!,
      automatic: true,
      request: {
        turnRequestId: t.requestId,
        sendAt: Date.now() + 60_000,
        reason: "Codex quota recovery",
      },
    });
    expect(t.requests()).toHaveLength(1);
    const queued = listQueuedThreadMessages(harness.db, t.thread.id);
    expect(queued).toHaveLength(1);
    const restarted = t.create();
    await recoverPendingCodexQuotaFailovers(harness.deps, restarted);
    expect(await restarted.pendingFailovers()).toEqual([]);
    deleteQueuedThreadMessage(harness.db, harness.hub, queued[0]!.id);
    await recoverPendingCodexQuotaFailovers(harness.deps, t.create());
    expect(listQueuedThreadMessages(harness.db, t.thread.id)).toHaveLength(0);
    expect(t.requests()).toHaveLength(1);
  });
});
