import { cloudroomThreads, createThread } from "@cloudroom/db";
import { cloudroom } from "./commands.js";
import { seedProjectWithSource, seedHostSession } from "../../../test/helpers/seed.js";
import { withTestHarness } from "../../../test/helpers/test-app.js";
import { afterEach, expect, it, vi } from "vitest";
import { SandboxDirectory } from "./sandboxes.js";

afterEach(() => vi.unstubAllGlobals());

it.each([
  { usage: { admissionOpen: false, reason: "This workspace has no approved cloud allocation", reservedUsd: 0, remainingUsd: 3 }, expected: "setup" },
  { usage: { reason: "The approved runtime allocation has expired", remainingUsd: 3 }, expected: "setup" },
  { usage: { reason: null, quotaExempt: false, remainingUsd: 0 }, expected: "usage" },
  { usage: { reason: "A runtime shutdown is overdue", quotaExempt: true, remainingUsd: null }, expected: "recovery" },
  { usage: { agents: 2, agents_limit: 2, cpu_hours: 0, cpu_hours_limit: 10 }, expected: "capacity" },
  { usage: { quotaExempt: true, remainingUsd: 0 }, expected: "unavailable" },
  { usage: { remainingUsd: 3 }, expected: "unavailable" },
  { usage: {}, expected: "unavailable" },
] as const)("classifies a blocked account as $expected without assuming quota exhaustion", async ({ usage, expected }) => {
  const actions: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const { action } = JSON.parse(init.body as string);
    actions.push(action);
    return Response.json(action === "mode" ? { sandboxes: true, limited: true } : usage);
  }));
  const directory = new SandboxDirectory(async () => ({ website: "https://site.example.test", userId: "owner", token: "synthetic-grant" }));
  expect(await directory.forNewThreads()).toBe(true);
  expect(directory.usageLimited()).toBe(true);
  expect(directory.cloudAccessIssue()).toBe(expected);
  await directory.forNewThreads();
  expect(actions).toEqual(["mode", "usage"]);
  directory.reset();
  expect(directory.cloudAccessIssue()).toBeNull();
});

it("does not turn a failed usage read into a billing claim", async () => {
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => JSON.parse(init.body as string).action === "mode"
    ? Response.json({ sandboxes: true, limited: true })
    : Response.json({ error: "Service unavailable" }, { status: 503 })));
  const directory = new SandboxDirectory(async () => ({ website: "https://site.example.test", userId: "owner", token: "synthetic-grant" }));
  await directory.forNewThreads();
  expect(directory.cloudAccessIssue()).toBe("unavailable");
});

it("clears a previous block when access opens and avoids usage reads for unblocked accounts", async () => {
  let limited = true;
  const actions: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const { action } = JSON.parse(init.body as string); actions.push(action);
    return Response.json(action === "mode" ? { sandboxes: true, limited } : { remainingUsd: 0 });
  }));
  const directory = new SandboxDirectory(async () => ({ website: "https://site.example.test", userId: "owner", token: "synthetic-grant" }));
  await directory.forNewThreads(); expect(directory.cloudAccessIssue()).toBe("usage");
  directory.reset(); limited = false;
  await directory.forNewThreads();
  expect(directory.cloudAccessIssue()).toBeNull(); expect(directory.usageLimited()).toBe(false);
  expect(actions).toEqual(["mode", "usage", "mode"]);
});

it("returns the non-quota reason through the real desktop thread API", async () => {
  await withTestHarness(async (harness) => {
    const { host } = seedHostSession(harness.deps);
    const { project } = seedProjectWithSource(harness.deps, { hostId: host.id });
    const thread = createThread(harness.db, harness.hub, { projectId: project.id, executionTarget: "cloud", providerId: "codex", status: "idle" });
    harness.db.insert(cloudroomThreads).values({ threadId: thread.id, coreUrl: `sandbox:${thread.id}`, sessionId: "cr_existing", startRequestId: "start", model: "gpt-6.1-sol", reasoning: "medium", queuePaused: true }).run();
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      const { action } = JSON.parse(init.body as string);
      return Response.json(action === "mode" ? { sandboxes: true, limited: true }
        : action === "awake" ? { sandboxes: [], recheck_ms: 60_000 }
        : { reason: "This workspace has no approved cloud allocation", remainingUsd: 3 });
    }));
    const directory = new SandboxDirectory(async () => ({ website: "https://site.example.test", userId: "owner", token: "synthetic-grant" }));
    await directory.forNewThreads();
    Object.assign(cloudroom(harness.deps), { sandboxes: directory });
    const response = await harness.app.request(`/api/v1/cloudroom/threads/${thread.id}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ usageLimit: true, cloudAccessIssue: "setup", sessionId: "cr_existing", paused: true });
  });
});

it("ignores an old account’s delayed usage result after account reset", async () => {
  let release: ((response: Response) => void) | undefined;
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => JSON.parse(init.body as string).action === "mode"
    ? Response.json({ sandboxes: true, limited: true })
    : new Promise<Response>((resolve) => { release = resolve; })));
  const directory = new SandboxDirectory(async () => ({ website: "https://site.example.test", userId: "owner", token: "synthetic-grant" }));
  const check = directory.forNewThreads();
  await vi.waitFor(() => expect(release).toBeDefined());
  directory.reset();
  release!(Response.json({ remainingUsd: 0 }));
  await check;
  expect(directory.cloudAccessIssue()).toBeNull();
});
