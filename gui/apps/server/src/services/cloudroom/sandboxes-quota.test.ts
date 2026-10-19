import { cloudroomThreads, createThread } from "@cloudroom/db";
import { afterEach, expect, it, vi } from "vitest";
import { cloudroom } from "./commands.js";
import { SandboxDirectory } from "./sandboxes.js";
import {
  seedProjectWithSource,
  seedHostSession,
} from "../../../test/helpers/seed.js";
import { withTestHarness } from "../../../test/helpers/test-app.js";

const project = { id: "project", repository: null, folder: "project" };
const connection = {
  thread: "awake-thread",
  origin: "https://core.example.test",
  token: "synthetic-sandbox-token",
};
const pending = {
  state: "pending" as const,
  issue: "Waiting for other work to become idle",
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function fixture() {
  let now = 100_000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  let response: unknown = {
    sandboxes: [connection],
    recheck_ms: 1000,
    quotaRecoveries: [
      { thread: connection.thread, ...pending },
      { thread: "asleep-thread", ...pending },
    ],
  };
  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    expect(JSON.parse(init.body as string)).toEqual({ action: "awake" });
    return Response.json(response);
  });
  vi.stubGlobal("fetch", fetch);
  const directory = new SandboxDirectory(async () => ({
    website: "https://site.example.test",
    userId: "owner",
    token: "synthetic-grant",
  }));
  return {
    directory,
    fetch,
    advance: () => {
      now += 1001;
    },
    respond: (value: unknown) => {
      response = value;
    },
  };
}

it("refreshes quota metadata for cached awake connections and asleep recovery through one shared read", async () => {
  const t = fixture();
  expect(
    await t.directory.connection(connection.thread, project, false),
  ).toEqual({ url: connection.origin, token: connection.token });
  const states = await Promise.all([
    t.directory.quotaRecovery(connection.thread),
    t.directory.quotaRecovery("asleep-thread"),
    t.directory.connection("asleep-thread", project, false),
  ]);
  expect(states).toEqual([pending, pending, null]);
  expect(t.fetch).toHaveBeenCalledTimes(1);
  t.respond({
    sandboxes: [connection],
    recheck_ms: 1000,
    quotaRecoveries: [
      {
        thread: connection.thread,
        state: "continued",
        issue: "Continued with another connected Codex account",
      },
    ],
  });
  t.advance();
  await vi.waitFor(async () =>
    expect(await t.directory.quotaRecovery(connection.thread)).toMatchObject({
      state: "continued",
    }),
  );
  expect(
    await t.directory.connection(connection.thread, project, false),
  ).toEqual({ url: connection.origin, token: connection.token });
  expect(t.fetch).toHaveBeenCalledTimes(2);
});

it("clears notices for old servers, malformed advisory metadata, and account resets without making a sandbox unusable", async () => {
  const t = fixture();
  await vi.waitFor(async () =>
    expect(await t.directory.quotaRecovery(connection.thread)).toEqual(pending),
  );
  for (const extra of [
    {},
    {
      quotaRecoveries: [
        { thread: connection.thread, state: "failed", issue: "unsupported" },
      ],
    },
  ]) {
    t.respond({ sandboxes: [connection], recheck_ms: 1000, ...extra });
    t.advance();
    await vi.waitFor(async () =>
      expect(await t.directory.quotaRecovery(connection.thread)).toBeNull(),
    );
    expect(
      await t.directory.connection(connection.thread, project, false),
    ).toEqual({ url: connection.origin, token: connection.token });
  }
  t.respond({ sandboxes: [], recheck_ms: 1000 });
  t.directory.reset();
  expect(await t.directory.quotaRecovery(connection.thread)).toBeNull();
  expect(
    await t.directory.connection(connection.thread, project, false),
  ).toBeNull();
});

it("returns recovery status through the real thread route alongside its existing error, pause and model fields", async () => {
  await withTestHarness(async (harness) => {
    const { host } = seedHostSession(harness.deps);
    const { project } = seedProjectWithSource(harness.deps, {
      hostId: host.id,
    });
    const thread = createThread(harness.db, harness.hub, {
      projectId: project.id,
      executionTarget: "cloud",
      providerId: "codex",
      status: "idle",
    });
    harness.db
      .insert(cloudroomThreads)
      .values({
        threadId: thread.id,
        coreUrl: `sandbox:${thread.id}`,
        sessionId: "cr_same_session",
        startRequestId: "start",
        model: "gpt-6.1-sol",
        reasoning: "medium",
        queuePaused: true,
        error: "Existing connection issue",
      })
      .run();
    const t = fixture();
    t.respond({
      sandboxes: [{ ...connection, thread: thread.id }],
      recheck_ms: 1000,
      quotaRecoveries: [
        {
          thread: thread.id,
          state: "cancelled",
          issue: "Cancelled by a newer action",
        },
      ],
    });
    await t.directory.connection(
      thread.id,
      { id: project.id, repository: null, folder: "test" },
      false,
    );
    const service = cloudroom(harness.deps);
    Object.assign(service, { sandboxes: t.directory });
    const response = await harness.app.request(
      `/api/v1/cloudroom/threads/${thread.id}`,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      sessionId: "cr_same_session",
      model: "gpt-6.1-sol",
      paused: true,
      failedStart: false,
      usageLimit: false,
      error: "Existing connection issue",
      quotaRecovery: {
        state: "cancelled",
        issue: "Cancelled by a newer action",
      },
    });
  });
});

it("returns cached recovery immediately while a shared advisory refresh is still waiting on the website", async () => {
  const t = fixture();
  await t.directory.connection(connection.thread, project, false);
  let respond!: (value: Response) => void;
  t.fetch.mockImplementationOnce(
    async () =>
      new Promise<Response>((resolve) => {
        respond = resolve;
      }),
  );
  t.advance();
  const statuses = await Promise.all([
    t.directory.quotaRecovery(connection.thread),
    t.directory.quotaRecovery("asleep-thread"),
  ]);
  expect(statuses).toEqual([pending, pending]);
  expect(t.fetch).toHaveBeenCalledTimes(2);
  expect(
    await t.directory.connection(connection.thread, project, false),
  ).toEqual({ url: connection.origin, token: connection.token });
  respond(Response.json({ sandboxes: [connection], recheck_ms: 1000 }));
  await vi.waitFor(async () =>
    expect(await t.directory.quotaRecovery(connection.thread)).toBeNull(),
  );
  expect(t.fetch).toHaveBeenCalledTimes(2);
});
