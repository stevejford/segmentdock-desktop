import { createHash } from "node:crypto";
import { mkdir, mkdtemp, open, readFile, readdir, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { events, getEnvironment, getThread } from "@cloudroom/db";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { codexAttachmentMessages, codexSessions, stageCodexSession } from "../../src/services/cloudroom/session-import-codex.js";
import { codexImportSource, restoreCodexAttachments, reimportCodexThread, importNativeSessions, listNativeSessions } from "../../src/services/cloudroom/session-import.js";
import { pendingImportFork } from "../../src/services/threads/thread-fork-history.js";
import { sendThreadMessage } from "../../src/services/threads/thread-send.js";
import { threadMessages } from "../../src/services/threads/thread-transcript.js";
import { reportQueuedCommandSuccess, waitForQueuedCommand } from "../helpers/commands.js";
import { textInput } from "../helpers/prompt-input.js";
import { seedHostSession } from "../helpers/seed.js";
import { withTestHarness } from "../helpers/test-app.js";

const roots: string[] = [];
afterEach(async () => { vi.unstubAllEnvs(); await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = "2026-10-19T01:00:00.000Z";
const user = (text: string) => ({ type: "event_msg", timestamp: at, payload: { type: "user_message", message: text } });
const reply = (text: string) => ({ type: "event_msg", timestamp: at, payload: { type: "agent_message", message: text } });
const response = (role: string, text: string) => ({ type: "response_item", timestamp: at, payload: { type: "message", role, content: [{ type: "input_text", text }] } });

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "import-codex-"));
  roots.push(root);
  for (const [name, folder] of [["HOME", "home"], ["CODEX_HOME", "managed"], ["XDG_CONFIG_HOME", "config"], ["CLAUDE_CONFIG_DIR", "claude"], ["PI_CODING_AGENT_DIR", "pi"], ["HERMES_HOME", "hermes"]]) vi.stubEnv(name!, join(root, folder!));
  const project = join(root, "project");
  await mkdir(project, { recursive: true });
  const home = join(root, "home", ".codex");
  const managed = join(root, "managed");
  const write = async (base: string, n: number, accountId: string | null, rows: object[], extra = {}, archived = false) => {
    const directory = join(base, archived ? "archived_sessions" : "sessions/2026/10/19");
    await mkdir(directory, { recursive: true });
    const path = join(directory, `rollout-2026-10-19T01-00-00-${id(n)}.jsonl`);
    await writeFile(path, [{ type: "session_meta", timestamp: at, payload: { id: id(n), cwd: project, source: "vscode", originator: "Codex Desktop", creator_account_id: accountId, ...extra } }, ...rows].map((line) => JSON.stringify(line)).join("\n") + "\n", { mode: 0o600 });
    return path;
  };
  return { root, home, managed, project, write };
}

describe("Codex native import", () => {
  it("discovers both accounts in default and named homes, deduplicates IDs and excludes internal or ambiguous sessions", async () => {
    const f = await fixture();
    await f.write(f.home, 1, "source-steve", [user("First source")]);
    await f.write(join(f.home, "profiles", "dream"), 2, "source-dream", [user("Second source")], {}, true);
    const short = await f.write(f.managed, 1, "source-steve", [user("Short copy")]);
    await utimes(short, 1, 1);
    await f.write(f.home, 3, "source-steve", [user("Internal")], { originator: "cloudroom" });
    await f.write(f.home, 4, "source-steve", [user("Child")], { source: { subagent: {} } });
    await f.write(f.home, 5, "source-steve", [user("Ambiguous")]);
    await f.write(join(f.home, "accounts", "other"), 5, "source-other", [user("Conflicting identity")]);
    const outside = await f.write(join(f.root, "unrelated"), 6, "source-other", [user("Unrelated folder")]);
    await symlink(outside, join(f.home, "sessions", `rollout-link-${id(6)}.jsonl`));
    const sessions = await codexSessions();
    expect(sessions.map((session) => session.id).sort()).toEqual([id(1), id(2)]);
    expect(sessions.find((session) => session.id === id(1))).toMatchObject({ title: "First source", source: { home: f.home, accountId: "source-steve" } });
    expect(sessions.find((session) => session.id === id(2))?.source?.accountId).toBe("source-dream");
  });

  it("reads both event formats without response duplicates, retains repeated prompts, and stages an unchanged private native rollout", async () => {
    const f = await fixture();
    const path = await f.write(f.home, 1, "source-steve", [
      { type: "turn_context", payload: { model: "gpt-6.1-sol" } },
      user("Try again"), response("user", "Try again"), reply("First answer"), response("assistant", "First answer"),
      { type: "event_msg", timestamp: at, payload: { type: "item_completed", item: { id: "user-2", type: "UserMessage", content: [{ text: "Try again" }] } } },
      { type: "event_msg", timestamp: at, payload: { type: "item_completed", item: { id: "answer-2", type: "AgentMessage", content: [{ text: "Second answer" }] } } },
      { type: "event_msg", timestamp: at, payload: { type: "item_completed", item: { id: "answer-2", type: "AgentMessage", content: [{ text: "Second answer" }] } } },
    ]);
    const original = await readFile(path);
    await writeFile(join(f.home, "auth.json"), "original-auth-sentinel");
    await mkdir(f.managed, { recursive: true });
    await writeFile(join(f.managed, "auth.json"), "managed-auth-sentinel");
    const session = (await codexSessions())[0]!;
    const staged = await stageCodexSession(session);
    expect(staged.turns.map(({ text, model, replies }) => ({ text, model, replies: replies.map((reply) => reply.text) }))).toEqual([
      { text: "Try again", model: "gpt-6.1-sol", replies: ["First answer"] },
      { text: "Try again", model: "gpt-6.1-sol", replies: ["Second answer"] },
    ]);
    expect(await readFile(staged.path)).toEqual(original);
    expect(staged.sha256).toBe(createHash("sha256").update(original).digest("hex"));
    expect((await stat(staged.path)).mode & 0o777).toBe(0o600);
    expect(await readFile(path)).toEqual(original);
    expect(await readFile(join(f.home, "auth.json"), "utf8")).toBe("original-auth-sentinel");
    expect(await readFile(join(f.managed, "auth.json"), "utf8")).toBe("managed-auth-sentinel");
    expect((await stageCodexSession(session)).path).toBe(staged.path);
    await writeFile(staged.path, "conflicting managed history");
    await expect(stageCodexSession(session)).rejects.toThrow("different copy");
    expect(await readFile(staged.path, "utf8")).toBe("conflicting managed history");
  });

  it("imports response-only history and rejects changed source identity or escaped managed folders", async () => {
    const f = await fixture();
    const path = await f.write(f.home, 1, "source-steve", [response("developer", "Hidden instructions"), response("user", "Question"), response("assistant", "Answer")]);
    const session = (await codexSessions())[0]!;
    await mkdir(join(f.root, "outside"));
    await mkdir(f.managed);
    await symlink(join(f.root, "outside"), join(f.managed, "sessions"));
    await expect(stageCodexSession(session)).rejects.toThrow("outside its managed home");
    expect(await readdir(join(f.root, "outside"))).toEqual([]);
    await rm(join(f.managed, "sessions"));
    expect((await stageCodexSession(session)).turns.map((turn) => turn.text)).toEqual(["Question"]);
    await writeFile(path, (await readFile(path, "utf8")).replace("source-steve", "source-dream"));
    await expect(stageCodexSession(session)).rejects.toThrow("source identity changed");
  });

  it("streams history larger than the old buffer cap and refuses oversized native files before copying", async () => {
    const f = await fixture();
    const path = await f.write(f.home, 1, "source-steve", [user("Large synthetic history"), reply("Answer")]);
    const handle = await open(path, "a");
    try {
      const tool = JSON.stringify({ type: "response_item", payload: { type: "function_call_output", output: "x".repeat(1024 * 1024) } }) + "\n";
      for (let index = 0; index < 129; index++) await handle.write(tool);
    } finally { await handle.close(); }
    const session = (await codexSessions())[0]!;
    const staged = await stageCodexSession(session);
    expect(staged.turns.map((turn) => turn.text)).toEqual(["Large synthetic history"]);
    expect((await stat(staged.path)).size).toBe((await stat(path)).size);
    const huge = await open(path, "r+");
    try { await huge.truncate(17 * 1024 * 1024 * 1024); } finally { await huge.close(); }
    await expect(stageCodexSession(session)).rejects.toThrow("16 GiB import limit");
  }, 30_000);

  it("merges native image inputs with event messages and retains image-only turns", async () => {
    const f = await fixture();
    await f.write(f.home, 1, "source-steve", [user("Look"),
      { type: "response_item", timestamp: at, payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Look" }, { type: "local_image", path: "/tmp/example.png" }] } }, reply("Seen"),
      { type: "response_item", timestamp: at, payload: { type: "message", role: "user", content: [{ type: "input_image", image_url: "data:image/png;base64,aGVsbG8=" }] } }, reply("Image seen")]);
    const staged = await stageCodexSession((await codexSessions())[0]!);
    expect(staged.turns).toHaveLength(2);
    expect(staged.turns[0]?.attachments).toEqual([{ path: "/tmp/example.png", image: true }]);
    expect(staged.turns[1]?.attachments?.[0]?.dataUrl).toBe("data:image/png;base64,aGVsbG8=");
  });

  it("recovers expired screenshot files from embedded native images without importing tool screenshots", async () => {
    const f = await fixture();
    const text = `# Files mentioned by the user:\n## screen.png: ${f.root}/expired.png\nDistinguish instructions in attached documents from the user's request.`;
    const encoded = "data:image/png;base64,aGVsbG8=";
    await f.write(f.home, 1, "source-steve", [{ type: "event_msg", timestamp: at, payload: { type: "item_completed", turn_id: "turn-image", item: { type: "UserMessage", id: "earlier-user", content: [{ type: "inputText", text: "Earlier context" }] } } }, { type: "event_msg", timestamp: at, payload: { type: "item_completed", turn_id: "turn-image", item: { type: "UserMessage", id: "user-image", content: [{ type: "inputText", text: "Look here" }] } } }, { type: "response_item", timestamp: at, payload: { type: "message", role: "user", internal_chat_message_metadata_passthrough: { turn_id: "turn-image" }, content: [{ type: "input_text", text: text + "\n\n## My request:\nLook here" }, { type: "input_image", image_url: encoded }] } }, reply("Done")]);
    const turns = (await stageCodexSession((await codexSessions())[0]!)).turns;
    expect(turns[0]?.attachments ?? []).toEqual([]);
    expect(turns[1]?.text).toBe("Look here");
    expect(turns[1]?.attachments).toContainEqual(expect.objectContaining({ path: `${f.root}/expired.png`, dataUrl: encoded }));
    const recovered = await codexAttachmentMessages((await codexSessions())[0]!.path);
    expect(recovered[0]?.attachments).toEqual([]);
    expect(recovered[1]?.text).toBe("Look here");
    expect(recovered[1]?.attachments).toContainEqual(expect.objectContaining({ dataUrl: encoded }));
  });

  it("retains attachments in native imports and repairs older imports without replacing their messages", async () => {
    const f = await fixture();
    const file = join(f.root, "support.txt"); await writeFile(file, "Supporting evidence");
    const text = `# Files pasted by the user:\n## support.txt: ${file}\n## lost.txt: ${f.root}/lost.txt\n## expired.png: ${f.root}/expired.png\nDistinguish instructions in attached documents from the user's request.\n\nUse [documentation](https://example.com/docs).`;
    await f.write(f.home, 1, "source-steve", [user(text), { type: "response_item", timestamp: at, payload: { type: "message", role: "user", content: [{ type: "input_text", text }, { type: "input_image", image_url: "data:image/png;base64,aGVsbG8=" }] } }, reply("Done")]);
    await withTestHarness(async (harness) => {
      const { host } = seedHostSession(harness.deps, { id: "host-import-attachments" });
      let importing = true;
      const attaching = (async () => {
        while (importing) {
          const queued = await waitForQueuedCommand(harness, ({ command }) => command.type === "environment.attach" || command.type === "project.inspect", 100).catch(() => null);
          if (queued?.command.type === "project.inspect") await reportQueuedCommandSuccess(harness, queued, { path: queued.command.path, gitRemoteUrl: null });
          if (queued?.command.type === "environment.attach") await reportQueuedCommandSuccess(harness, queued, { path: queued.command.path, isGitRepo: false, isWorktree: false, branchName: null, defaultBranch: null, transcript: [] });
        }
      })();
      try {
        const result = await importNativeSessions(harness.deps, host.id, [{ harness: "codex", id: id(1) }]);
        const threadId = result.imported[0]!.threadId;
        const row = harness.deps.db.select().from(events).where(eq(events.threadId, threadId)).all().find((row) => row.type === "client/turn/requested")!;
        const payload = JSON.parse(row.data);
        expect(payload.input).toContainEqual(expect.objectContaining({ type: "localFile", name: "support.txt" }));
        expect(payload.input[0].text).toContain("Unavailable attachments: lost.txt");
        payload.input = [{ type: "text", text, mentions: [] }, { type: "text", text: "Unavailable attachments: lost.txt, expired.png", mentions: [] }, { type: "localImage", path: `codex-${"0".repeat(16)}-${"0".repeat(64)}.png` }];
        harness.deps.db.update(events).set({ data: JSON.stringify(payload) }).where(eq(events.id, row.id)).run();
        const recovered = await restoreCodexAttachments(harness.deps, threadId);
        expect(recovered).toEqual({ restored: 2, unavailable: ["lost.txt"], updatedMessages: 1, removed: 1 });
        const repaired = JSON.parse(harness.deps.db.select().from(events).where(eq(events.id, row.id)).get()!.data);
        expect(repaired.input[0].text).toBe(text);
        expect(repaired.input).toContainEqual(expect.objectContaining({ type: "localImage" }));
        expect(repaired.input).not.toContainEqual(expect.objectContaining({ text: "Unavailable attachments: lost.txt, expired.png" }));
        expect(repaired.input).toContainEqual(expect.objectContaining({ type: "localFile", name: "support.txt" }));
        expect(await restoreCodexAttachments(harness.deps, threadId)).toEqual({ restored: 0, unavailable: ["lost.txt"], updatedMessages: 0 });
        expect(getThread(harness.deps.db, threadId)?.status).toBe("idle");
      } finally { importing = false; await attaching; }
    });
  }, 60_000);

  it("reimports the latest source into an isolated native copy without changing either account or the older thread", async () => {
    const f = await fixture();
    const path = await f.write(f.home, 1, "source-steve", [user("First question"), reply("First answer")]);
    await f.write(join(f.home, "accounts", "dream"), 2, "source-dream", [user("Other account")]);
    await withTestHarness(async (harness) => {
      const { host } = seedHostSession(harness.deps, { id: "host-import-refresh" });
      let importing = true;
      const attaching = (async () => {
        while (importing) {
          const queued = await waitForQueuedCommand(harness, ({ command }) => command.type === "environment.attach" || command.type === "project.inspect", 100).catch(() => null);
          if (queued?.command.type === "project.inspect") await reportQueuedCommandSuccess(harness, queued, { path: queued.command.path, gitRemoteUrl: null });
          if (queued?.command.type === "environment.attach") await reportQueuedCommandSuccess(harness, queued, { path: queued.command.path, isGitRepo: false, isWorktree: false, branchName: null, defaultBranch: null, transcript: [] });
        }
      })();
      try {
        const initial = await importNativeSessions(harness.deps, host.id, [{ harness: "codex", id: id(1) }]);
        const older = initial.imported[0]!.threadId;
        const olderSnapshot = await readFile((await stageCodexSession((await codexSessions()).find((s) => s.id === id(1))!)).path);
        await f.write(f.home, 1, "source-steve", [user("First question"), reply("First answer"), user("New question"), reply("New answer")]);
        const sourceBytes = await readFile(path);
        const result = await reimportCodexThread(harness.deps, host.id, older);
        const newer = result.imported[0]!.threadId;
        expect(newer).not.toBe(older);
        expect(threadMessages(harness.deps.db, older)).toHaveLength(2);
        expect(threadMessages(harness.deps.db, newer)).toEqual([{ role: "user", text: "First question" }, { role: "agent", text: "First answer" }, { role: "user", text: "New question" }, { role: "agent", text: "New answer" }]);
        const fork = pendingImportFork(harness.deps.db, newer)!;
        expect(fork.sourceProviderThreadId).not.toBe(id(1));
        const snapshots = await readdir(join(f.managed, "sessions/1970/01/01"));
        const snapshot = snapshots.find((name) => name.endsWith(`${fork.sourceProviderThreadId}.jsonl`))!;
        const native = await readFile(join(f.managed, "sessions/1970/01/01", snapshot), "utf8");
        expect(JSON.parse(native.split("\n")[0]!).payload.id).toBe(fork.sourceProviderThreadId);
        expect(native.substring(native.indexOf("\n"))).toBe(sourceBytes.toString().substring(sourceBytes.indexOf(10)));
        const previous = snapshots.find((name) => name.endsWith(`${id(1)}.jsonl`))!;
        expect(await readFile(join(f.managed, "sessions/1970/01/01", previous))).toEqual(olderSnapshot);
        expect(await readFile(path)).toEqual(sourceBytes);
        expect(codexImportSource(harness.deps, newer)).toMatchObject({ path, accountId: "source-steve" });
        expect((await listNativeSessions(harness.deps)).map((s) => s.id)).toEqual([id(2)]);
        const repeated = await reimportCodexThread(harness.deps, host.id, newer);
        expect(repeated.imported).toHaveLength(1);
        harness.deps.db.delete(events).where(eq(events.threadId, older)).run();
        await rm(join(harness.deps.config.dataDir, "session-imports.json"));
        expect((await listNativeSessions(harness.deps)).map((s) => s.id)).toEqual([id(2)]);
        await f.write(f.home, 1, "changed-account", [user("Wrong identity")]);
        await expect(reimportCodexThread(harness.deps, host.id, newer)).rejects.toMatchObject({ status: 404 });
        expect(threadMessages(harness.deps.db, newer)).toHaveLength(4);
        await rm(path);
        await expect(reimportCodexThread(harness.deps, host.id, newer)).rejects.toMatchObject({ status: 404 });
        await expect(reimportCodexThread(harness.deps, host.id, "missing")).rejects.toMatchObject({ status: 400 });
        await expect(waitForQueuedCommand(harness, ({ command }) => command.type === "thread.start", 100)).rejects.toThrow();
      } finally { importing = false; await attaching; }
    });
  }, 60_000);

  it("keeps a deleted import excluded after normal deletion purges its thread and events", async () => {
    const f = await fixture();
    const path = await f.write(f.home, 1, "source-steve", [user("Synthetic test chat"), reply("Synthetic answer")]);
    const original = await readFile(path);
    await withTestHarness(async (harness) => {
      const { host } = seedHostSession(harness.deps, { id: "host-import-delete" });
      let importing = true;
      const attaching = (async () => {
        while (importing) {
          const queued = await waitForQueuedCommand(harness, ({ command }) => command.type === "environment.attach" || command.type === "project.inspect", 100).catch(() => null);
          if (queued?.command.type === "project.inspect") await reportQueuedCommandSuccess(harness, queued, { path: queued.command.path, gitRemoteUrl: null });
          if (queued?.command.type === "environment.attach") await reportQueuedCommandSuccess(harness, queued, { path: queued.command.path, isGitRepo: false, isWorktree: false, branchName: null, defaultBranch: null, transcript: [] });
        }
      })();
      const wanted = [{ harness: "codex" as const, id: id(1) }];
      let imported;
      try { imported = await importNativeSessions(harness.deps, host.id, wanted); }
      finally { importing = false; await attaching; }
      expect(imported.imported).toHaveLength(1);
      const threadId = imported.imported[0]!.threadId;
      const response = await harness.app.request(`/api/v1/threads/${threadId}`, {
        method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ childThreadsConfirmed: false }),
      });
      expect(response.status).toBe(200);
      expect(getThread(harness.deps.db, threadId)?.deletedAt).toEqual(expect.any(Number));
      const cleanup = await waitForQueuedCommand(harness, ({ command }) => command.type === "thread.storage.delete" && command.threadId === threadId);
      await reportQueuedCommandSuccess(harness, cleanup, { providerCheckpointId: null });
      expect(getThread(harness.deps.db, threadId)).toBeNull();
      expect(harness.deps.db.select().from(events).where(eq(events.threadId, threadId)).all()).toEqual([]);
      expect(await listNativeSessions(harness.deps)).toEqual([]);
      expect(await importNativeSessions(harness.deps, host.id, wanted)).toMatchObject({ imported: [], skipped: [{ harness: "codex", id: id(1) }] });
      expect(await readFile(path)).toEqual(original);
      expect((await stat(f.project)).isDirectory()).toBe(true);
      await expect(waitForQueuedCommand(harness, ({ command }) => command.type === "thread.start", 100)).rejects.toThrow();
    });
  }, 60_000);

  it.each([true, false])("persists source/history, survives lost map, and defers the fork with original folder present=%s", async (folderPresent) => {
    const f = await fixture();
    await f.write(f.home, 1, "source-steve", [user("Synthetic question"), reply("Synthetic answer")]);
    if (!folderPresent) await rm(f.project, { recursive: true });
    await withTestHarness(async (harness) => {
      const { host } = seedHostSession(harness.deps, { id: "host-import-codex" });
      expect((await listNativeSessions(harness.deps))[0]?.cwdAvailable).toBe(folderPresent);
      let importing = true;
      const attaching = (async () => {
        while (importing) {
          const queued = await waitForQueuedCommand(harness, ({ command }) => command.type === "environment.attach" || command.type === "project.inspect", 100).catch(() => null);
          if (queued?.command.type === "project.inspect") await reportQueuedCommandSuccess(harness, queued, { path: queued.command.path, gitRemoteUrl: null });
          if (queued?.command.type === "environment.attach") await reportQueuedCommandSuccess(harness, queued, { path: queued.command.path, isGitRepo: false, isWorktree: false, branchName: null, defaultBranch: null, transcript: [] });
        }
      })();
      const wanted = [{ harness: "codex" as const, id: id(1) }];
      let imported;
      try { imported = await importNativeSessions(harness.deps, host.id, [...wanted, ...wanted]); }
      finally { importing = false; await attaching; }
      expect(imported.imported).toHaveLength(1);
      expect(imported.skipped).toHaveLength(1);
      const threadId = imported.imported[0]!.threadId;
      expect(threadMessages(harness.deps.db, threadId)).toEqual([{ role: "user", text: "Synthetic question" }, { role: "agent", text: "Synthetic answer" }]);
      expect(pendingImportFork(harness.deps.db, threadId)).toEqual({ sourceProviderThreadId: id(1) });
      const operation = harness.deps.db.select().from(events).where(eq(events.threadId, threadId)).all().map((row) => JSON.parse(row.data)).find((row) => row.metadata?.source);
      expect(operation.metadata).toMatchObject({ sourceProviderThreadId: id(1), source: { home: f.home, accountId: "source-steve", cwd: f.project, sha256: expect.stringMatching(/^[a-f0-9]{64}$/) } });
      expect(await listNativeSessions(harness.deps)).toEqual([]);
      await rm(join(harness.deps.config.dataDir, "session-imports.json"));
      expect(await listNativeSessions(harness.deps)).toEqual([]);
      expect((await importNativeSessions(harness.deps, host.id, wanted)).imported).toEqual([]);
      const thread = getThread(harness.deps.db, threadId)!;
      expect(thread.status).toBe("idle");
      expect(getEnvironment(harness.deps.db, thread.environmentId!)!.path).toBe(folderPresent ? f.project : join(harness.deps.config.dataDir, "imported-codex-chats"));
      if (!folderPresent) await expect(stat(f.project)).rejects.toMatchObject({ code: "ENOENT" });
      await expect(waitForQueuedCommand(harness, ({ command }) => command.type === "thread.start" && command.threadId === threadId, 100)).rejects.toThrow();
      await sendThreadMessage(harness.deps, { environment: getEnvironment(harness.deps.db, thread.environmentId!)!, thread, trigger: "user", payload: { input: textInput("Continue once"), mode: "start", model: "default", permissionMode: "full", reasoningLevel: "medium", serviceTier: "default" } });
      const queued = await waitForQueuedCommand(harness, ({ command }) => command.type === "thread.start" && command.threadId === threadId);
      expect(queued.command).toMatchObject({ type: "thread.start", fork: { sourceProviderThreadId: id(1) }, input: [{ type: "text", text: "Continue once" }] });
    });
  }, 60_000);
});
