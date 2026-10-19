import { createReadStream, existsSync } from "node:fs";
import { mkdir, open, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import { createHash, randomUUID } from "node:crypto";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { events, findOrCreateProjectByLocalPathSource, threads, type StoredEventRow } from "@cloudroom/db";
import { importMessageAttachments, messageAttachments, type NativeAttachment } from "./session-import-attachments.js";
import { THREAD_IMPORT_OPERATION, type PromptInput } from "@cloudroom/domain";
import type { AppDeps } from "../../types.js";
import { ApiError } from "../../errors.js";
import { getThread } from "@cloudroom/db";
import { createThreadFromRequest } from "../threads/thread-create.js";
import { fillProjectGitRemote } from "../projects/project-source-setup.js";
import { requireNonDestroyedHostWithStatus } from "../lib/entity-lookup.js";
import { assertUsableHostId } from "../hosts/primary-host.js";
import { parseStoredEvent } from "../threads/thread-data.js";
import { createClientTurnRequestId } from "../threads/thread-events.js";
import { waitForStart } from "./bb-import.js";
import { createMoreThread, isMoreHarness, moreSessions, moreTurns, type MoreHarness } from "./session-import-more.js";
import { codexAttachmentMessages, codexSessions, stageCodexSession, type CodexSource } from "./session-import-codex.js";

export type SessionHarness = "claude-code" | "codex" | MoreHarness;
export interface NativeSession { harness: SessionHarness; id: string; title: string; cwd: string; updatedAt: number; source?: CodexSource; cwdAvailable?: boolean }
export interface SessionImportResult {
  imported: { harness: SessionHarness; id: string; threadId: string; title: string }[];
  skipped: { harness: SessionHarness; id: string; title: string; reason: string }[];
}

export interface Found extends NativeSession { path: string }
export interface Turn { at: number; text: string; model: string; attachments?: NativeAttachment[]; input?: PromptInput[]; replies: { at: number; text: string }[] }
export type Line = Record<string, any>;

const claudeHome = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
let running: Promise<SessionImportResult> | null = null;

export async function listNativeSessions(deps: AppDeps): Promise<NativeSession[]> {
  return Promise.all((await findSessions(deps)).map(async ({ path: _path, ...session }) => ({ ...session,
    ...(session.harness === "codex" ? { cwdAvailable: await stat(session.cwd).then((info) => info.isDirectory(), () => false) } : {}) })));
}

export function importNativeSessions(deps: AppDeps, hostId: string, wanted: { harness: SessionHarness; id: string }[]): Promise<SessionImportResult> {
  if (running) throw new ApiError(409, "import_busy", "Another import is running. Try again when it finishes.");
  running = run(deps, hostId, wanted).finally(() => { running = null; });
  return running;
}


export function codexImportSource(deps: AppDeps, threadId: string): { id: string; path: string; accountId: string | null } | null {
  const thread = getThread(deps.db, threadId);
  if (!thread || thread.deletedAt || thread.providerId !== "codex") return null;
  const receipt = deps.db.select({ data: events.data }).from(events).where(and(eq(events.threadId, threadId), eq(events.type, "system/operation"), sql`json_extract(${events.data}, '$.operation') = ${THREAD_IMPORT_OPERATION}`)).all()
    .map((row) => JSON.parse(row.data).metadata).find((metadata) => typeof metadata?.source?.path === "string");
  if (!receipt) return null;
  const id = receipt.source.path.match(/-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i)?.[1] ?? receipt.sourceProviderThreadId;
  return { id, path: receipt.source.path, accountId: receipt.source.accountId ?? null };
}

export async function reimportCodexThread(deps: AppDeps, hostId: string, threadId: string): Promise<SessionImportResult> {
  if (running) throw new ApiError(409, "import_busy", "Another import is running. Try again when it finishes.");
  const work = (async () => {
    const source = codexImportSource(deps, threadId);
    if (!source) throw new ApiError(400, "not_codex_import", "This thread has no recorded Codex import source.");
    requireNonDestroyedHostWithStatus(deps, hostId);
    assertUsableHostId(deps, { hostId });
    await deps.providerRegistry.whenRegistrationsSettled();
    const session = (await codexSessions()).find((entry) => entry.id === source.id && entry.path === source.path && (entry.source?.accountId ?? null) === source.accountId);
    if (!session) throw new ApiError(404, "codex_source_missing", "The original Codex chat is unavailable or its account identity changed. Your existing copy was left untouched.");
    const staged = await stageCodexSession(session, true);
    const thread = await createImportedThread(deps, hostId, { ...session, title: `${session.title} (reimported)` }, staged.turns, staged.sha256, staged.nativeId);
    const mapPath = join(deps.config.dataDir, "session-imports.json");
    const map = existsSync(mapPath) ? JSON.parse(await readFile(mapPath, "utf8")) : {};
    map[`codex:${session.id}`] = thread.id;
    const temporary = `${mapPath}.${randomUUID()}.tmp`;
    await writeFile(temporary, JSON.stringify(map, null, 2), { mode: 0o600 });
    await rename(temporary, mapPath);
    const result: SessionImportResult = { imported: [], skipped: [] };
    if (await waitForStart(deps, thread.id) === "error") result.skipped.push({ harness: "codex", id: session.id, title: session.title, reason: `Copied to ${thread.id}, but it could not be set up. Open it to retry.` });
    else result.imported.push({ harness: "codex", id: session.id, threadId: thread.id, title: thread.title ?? session.title });
    return result;
  })();
  running = work;
  try { return await work; } finally { if (running === work) running = null; }
}

export async function restoreCodexAttachments(deps: AppDeps, threadId: string) {
  if (!codexImportSource(deps, threadId)) throw new ApiError(400, "not_codex_import", "This thread has no recorded Codex import source.");
  const thread = getThread(deps.db, threadId)!;
  const receipt = deps.db.select({ sequence: events.sequence }).from(events).where(and(eq(events.threadId, threadId), eq(events.type, "system/operation"), sql`json_extract(${events.data}, '$.operation') = ${THREAD_IMPORT_OPERATION}`)).all();
  const boundary = Math.min(...receipt.map((row) => row.sequence));
  const rows = deps.db.select().from(events).where(and(eq(events.threadId, threadId), eq(events.type, "client/turn/requested"), sql`${events.sequence} < ${boundary}`)).orderBy(events.sequence).all();
  const updates: { id: string; before: string; after: string }[] = [];
  let restored = 0;
  let removed = 0;
  const unavailable = new Set<string>();
  const occurrences = new Map<string, number>();
  const native = new Map<string, NativeAttachment[][]>();
  const source = codexImportSource(deps, threadId)!;
  const session = (await codexSessions()).find((entry) => entry.id === source.id && entry.path === source.path && (entry.source?.accountId ?? null) === source.accountId);
  if (session) for (const message of await codexAttachmentMessages(session.path)) native.set(message.text, [...native.get(message.text) ?? [], message.attachments]);
  for (const row of rows) {
    const payload = JSON.parse(row.data);
    const text = payload.input?.filter((part: PromptInput) => part.type === "text").map((part: { text: string }) => part.text).join("\n") ?? "";
    const originalText = payload.input?.find((part: PromptInput) => part.type === "text")?.text ?? "";
    const occurrence = occurrences.get(originalText) ?? 0;
    occurrences.set(originalText, occurrence + 1);
    const sourceAttachments = native.get(originalText)?.[occurrence] ?? [];
    const expectedPrefixes = [...messageAttachments(text), ...sourceAttachments].map((entry) => `codex-${createHash("sha256").update(entry.path).digest("hex").slice(0, 16)}-`);
    const unrelated = (part: PromptInput) => !!session && (part.type === "localImage" || part.type === "localFile") && /^codex-[a-f0-9]{16}-[a-f0-9]{64}(\.[a-z0-9]{1,10})?$/.test(part.path) && !expectedPrefixes.some((prefix) => part.path.startsWith(prefix));
    const removeCount = payload.input.filter(unrelated).length;
    const copied = await importMessageAttachments(deps.config.dataDir, thread.projectId, text, sourceAttachments, payload.input);
    const additions = copied.input.filter((part) => !payload.input.some((existing: PromptInput) => "path" in existing && "path" in part && existing.path === part.path));
    for (const name of copied.unavailable) unavailable.add(name);
    const note = copied.unavailable.length ? `Unavailable attachments: ${copied.unavailable.join(", ")}` : "";
    const staleNote = (part: PromptInput, index: number) => index > 0 && part.type === "text" && part.text.startsWith("Unavailable attachments: ") && part.text !== note;
    const clearedNote = payload.input.some(staleNote);
    if (!additions.length && !removeCount && !clearedNote && (!note || text.includes(note))) continue;
    if (clearedNote) payload.input = payload.input.filter((part: PromptInput, index: number) => !staleNote(part, index));
    payload.input = payload.input.filter((part: PromptInput) => !unrelated(part));
    removed += removeCount;
    payload.input.push(...additions);
    if (note && !payload.input.some((part: PromptInput) => part.type === "text" && (part.text === note || part.text.endsWith(`\n\n${note}`)))) payload.input.push({ type: "text", text: note, mentions: [] });
    const after = JSON.stringify(payload);
    parseStoredEvent({ ...row, data: after });
    updates.push({ id: row.id, before: row.data, after });
    restored += additions.length;
  }
  deps.db.transaction(() => {
    const current = getThread(deps.db, threadId);
    if (!current || current.deletedAt) throw new ApiError(409, "thread_changed", "The thread was deleted during attachment recovery.");
    for (const update of updates) {
      const changed = deps.db.update(events).set({ data: update.after }).where(and(eq(events.id, update.id), eq(events.data, update.before))).run();
      if (changed.changes !== 1) throw new ApiError(409, "thread_changed", "The thread changed during attachment recovery. Retry the recovery.");
    }
  });
  if (updates.length) deps.hub.notifyThread(threadId, ["history-rewritten"]);
  return { restored, unavailable: [...unavailable], updatedMessages: updates.length, ...(removed ? { removed } : {}) };
}

async function run(deps: AppDeps, hostId: string, wanted: { harness: SessionHarness; id: string }[]): Promise<SessionImportResult> {
  requireNonDestroyedHostWithStatus(deps, hostId);
  assertUsableHostId(deps, { hostId });
  await deps.providerRegistry.whenRegistrationsSettled();
  const mapPath = join(deps.config.dataDir, "session-imports.json");
  const map: Record<string, string> = existsSync(mapPath) ? JSON.parse(await readFile(mapPath, "utf8")) : {};
  const found = new Map((await findSessions(deps)).map((session) => [`${session.harness}:${session.id}`, session]));
  const result: SessionImportResult = { imported: [], skipped: [] };
  for (const { harness, id } of wanted) {
    const key = `${harness}:${id}`;
    const session = found.get(key);
    const skip = (reason: string) => result.skipped.push({ harness, id, title: session?.title ?? id, reason });
    if (!session) { skip("Not found, or already in Cloudroom."); continue; }
    if (harness !== "codex" && !existsSync(session.cwd)) { skip(`Its folder no longer exists: ${session.cwd}`); continue; }
    try {
      const staged = harness === "codex" ? await stageCodexSession(session) : null;
      const turns = staged?.turns ?? (harness === "claude-code" ? await claudeTurns(session.path) : await moreTurns(session));
      if (!turns.length) { skip("No messages to bring over."); continue; }
      const thread = await createImportedThread(deps, hostId, session, turns, staged?.sha256);
      found.delete(key);
      map[key] = thread.id;
      const temporary = `${mapPath}.${randomUUID()}.tmp`;
      await writeFile(temporary, JSON.stringify(map, null, 2), { mode: 0o600 });
      await rename(temporary, mapPath);
      if (await waitForStart(deps, thread.id) === "error") skip(`Copied to ${thread.id}, but it could not be set up. Open it to retry.`);
      else result.imported.push({ harness, id, threadId: thread.id, title: session.title });
    } catch (error) {
      skip(error instanceof Error ? error.message : String(error));
    }
  }
  return result;
}

async function findSessions(deps: AppDeps): Promise<Found[]> {
  const mapPath = join(deps.config.dataDir, "session-imports.json");
  const map: Record<string, string> = existsSync(mapPath) ? JSON.parse(await readFile(mapPath, "utf8")) : {};
  const known = new Set(deps.db.selectDistinct({ id: events.providerThreadId }).from(events).where(isNotNull(events.providerThreadId)).all().map((row) => row.id));
  const receipts = new Set(deps.db.select({ provider: threads.providerId, id: sql<string>`json_extract(${events.data}, '$.metadata.sourceProviderThreadId')`, path: sql<string | null>`json_extract(${events.data}, '$.metadata.source.path')` })
    .from(events).innerJoin(threads, eq(threads.id, events.threadId))
    .where(and(eq(events.type, "system/operation"), sql`json_extract(${events.data}, '$.operation') = ${THREAD_IMPORT_OPERATION}`)).all()
    .flatMap((row) => {
      const original = row.provider === "codex" ? row.path?.match(/-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i)?.[1] : null;
      return [`${row.provider}:${row.id}`, ...(original ? [`codex:${original}`] : [])];
    }));
  const imported = (session: Found) => {
    if (receipts.has(`${session.harness}:${session.id}`)) return true;
    return map[`${session.harness}:${session.id}`] !== undefined;
  };
  const sessions = [...await claudeSessions(), ...await codexSessions(), ...await moreSessions(deps)];
  return sessions.filter((session) => !known.has(session.id) && !imported(session)).sort((a, b) => b.updatedAt - a.updatedAt);
}

async function claudeSessions(): Promise<Found[]> {
  const root = join(claudeHome(), "projects");
  const folders = await readdir(root).catch(() => [] as string[]);
  const files = (await Promise.all(folders.map(async (folder) =>
    (await readdir(join(root, folder)).catch(() => [] as string[])).filter((file) => file.endsWith(".jsonl") && !file.startsWith("agent-")).map((file) => join(root, folder, file)))))
    .flat();
  return compact(await mapLimit(files, async (path): Promise<Found | null> => {
    const lines = await headLines(path, 256 * 1024);
    if (lines.some((line) => line.isSidechain === true || /^sdk/.test(line.entrypoint ?? ""))) return null;
    const cwd = lines.find((line) => typeof line.cwd === "string")?.cwd as string | undefined;
    const first = lines.map(claudeUserText).find(Boolean);
    if (!cwd || !first) return null;
    const tail = await tailLines(path, 64 * 1024);
    const named = (type: string, field: string) => [...tail].reverse().find((line) => line.type === type && typeof line[field] === "string" && line[field] !== "New session")?.[field] as string | undefined;
    const title = named("custom-title", "customTitle") ?? named("ai-title", "aiTitle") ?? named("summary", "summary") ?? first;
    return { harness: "claude-code", id: basename(path, ".jsonl"), title: shorten(title), cwd, updatedAt: (await stat(path)).mtimeMs, path };
  }));
}

async function claudeTurns(path: string): Promise<Turn[]> {
  const turns: Turn[] = [];
  let model = "unknown";
  for await (const line of readLines(path)) {
    if (line.isSidechain === true) continue;
    const at = Date.parse(line.timestamp) || Date.now();
    const user = claudeUserText(line);
    if (user) { turns.push({ at, text: user, model, replies: [] }); continue; }
    if (line.type !== "assistant" || !Array.isArray(line.message?.content)) continue;
    if (typeof line.message.model === "string" && !line.message.model.startsWith("<")) model = line.message.model;
    const last = turns.at(-1);
    if (last?.replies.length === 0) last.model = model;
    const text = line.message.content.filter((block: Line) => block.type === "text").map((block: Line) => block.text).join("\n").trim();
    if (text) turns.at(-1)?.replies.push({ at, text });
  }
  return turns;
}

function claudeUserText(line: Line): string | null {
  if (line.type !== "user" || line.isMeta || (line.origin?.kind && line.origin.kind !== "human")) return null;
  const content = line.message?.content;
  const raw = typeof content === "string" ? content : Array.isArray(content) ? content.filter((block: Line) => block.type === "text").map((block: Line) => block.text).join("\n") : "";
  const text = raw.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
  return text && !/^<(command-|local-command)/.test(text) ? text : null;
}

async function createImportedThread(deps: AppDeps, hostId: string, session: Found, turns: Turn[], sha256?: string, nativeId?: string) {
  const missing = session.harness === "codex" && !await stat(session.cwd).then((info) => info.isDirectory(), () => false);
  const cwd = missing ? join(deps.config.dataDir, "imported-codex-chats") : session.cwd;
  if (missing) await mkdir(cwd, { recursive: true, mode: 0o700 });
  const { project } = findOrCreateProjectByLocalPathSource(deps.db, deps.hub, {
    name: missing ? "Imported Codex chats" : basename(cwd) || cwd,
    source: { type: "local_path", hostId, path: cwd },
  });
  for (const turn of turns) {
    const copied = await importMessageAttachments(deps.config.dataDir, project.id, turn.text, turn.attachments);
    const note = copied.unavailable.length ? `\n\nUnavailable attachments: ${copied.unavailable.join(", ")}` : "";
    turn.input = [{ type: "text", text: turn.text + note, mentions: [] }, ...copied.input];
  }
  const history = historyRows(session, turns);
  history.forEach(parseStoredEvent);
  await fillProjectGitRemote(deps, project, { hostId, path: cwd });
  if (isMoreHarness(session.harness)) return createMoreThread(deps, { hostId, projectId: project.id, session, turns, history });
  const app = session.harness === "codex" ? "Codex" : "Claude Code";
  return createThreadFromRequest(deps, {
    projectId: project.id,
    providerId: session.harness,
    title: session.title,
    environment: { type: "host", hostId, workspace: { type: "unmanaged", path: null } },
    input: [{ type: "text", text: `Imported from ${app} session ${session.id}.`, mentions: [], visibility: "agent-only" }],
    origin: "sdk",
    startedOnBehalfOf: null,
  }, {
    providerInput: [],
    importedFork: { descriptor: { sourceProviderThreadId: nativeId ?? session.id }, history: { kind: "rows", rows: history },
      ...(session.source && sha256 ? { source: { ...session.source, path: session.path, cwd: session.cwd, sha256 } } : {}) },
  });
}
function historyRows(session: Found, turns: Turn[]): StoredEventRow[] {
  const rows: StoredEventRow[] = [];
  const prefix = randomUUID().slice(0, 10);
  const providerThreadId = session.id;
  const add = (type: StoredEventRow["type"], at: number, data: object, turnId: string | null, item?: string) => rows.push({
    id: "", threadId: "", type, data: JSON.stringify(data), turnId, itemId: item ?? null, itemKind: item ? "agentMessage" : null,
    parentToolCallId: null, providerThreadId: null, scopeKind: turnId ? "turn" : "thread", sequence: rows.length + 1, createdAt: at,
  });
  turns.forEach((turn, index) => {
    const turnId = `${prefix}-t${index}`;
    const requestId = createClientTurnRequestId();
    const first = index === 0;
    add("client/turn/requested", turn.at, {
      direction: "outbound", source: first ? "spawn" : "tell", initiator: "user", requestId, senderThreadId: null,
      request: { method: first ? "thread/start" : "turn/start", params: {} },
      input: turn.input ?? [{ type: "text", text: turn.text, mentions: [] }],
      target: { kind: first ? "thread-start" : "new-turn" },
      execution: { model: turn.model, permissionMode: "full", reasoningLevel: "medium", serviceTier: "default", source: "client/turn/requested" },
    }, null);
    add("turn/started", turn.at, { providerThreadId }, turnId);
    add("turn/input/accepted", turn.at, { providerThreadId, clientRequestId: requestId }, turnId);
    turn.replies.forEach((reply, replyIndex) => {
      const itemId = `${turnId}-i${replyIndex}`;
      add("item/completed", reply.at, { providerThreadId, item: { type: "agentMessage", id: itemId, text: reply.text } }, turnId, itemId);
    });
    add("turn/completed", turn.replies.at(-1)?.at ?? turn.at, { providerThreadId, status: "completed" }, turnId);
  });
  return rows;
}

export async function* readLines(path: string): AsyncGenerator<Line> {
  for await (const text of createInterface({ input: createReadStream(path), crlfDelay: Infinity })) {
    const line = parseLine(text);
    if (line) yield line;
  }
}

export async function headLines(path: string, bytes: number): Promise<Line[]> {
  const text = await readSlice(path, 0, bytes);
  return compact(text.split("\n").slice(0, text.length < bytes ? undefined : -1).map(parseLine));
}

export async function tailLines(path: string, bytes: number): Promise<Line[]> {
  const size = (await stat(path)).size;
  const text = await readSlice(path, Math.max(0, size - bytes), bytes);
  return compact(text.split("\n").slice(size > bytes ? 1 : 0).map(parseLine));
}

async function readSlice(path: string, start: number, bytes: number): Promise<string> {
  const file = await open(path, "r");
  try {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await file.read(buffer, 0, bytes, start);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    await file.close();
  }
}

export function parseLine(text: string): Line | null {
  if (!text.trim()) return null;
  try { return JSON.parse(text) as Line; } catch { return null; }
}

export function shorten(text: string): string {
  const line = text.split("\n").map((part) => part.trim()).find(Boolean)?.replace(/( \(fork\))+$/, "") ?? "Imported chat";
  return line.length > 80 ? `${line.slice(0, 77)}…` : line;
}
export async function mapLimit<T, R>(items: T[], task: (item: T) => Promise<R>, limit = 16): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const index = next++; results[index] = await task(items[index]!); }
  }));
  return results;
}

export function compact<T>(items: (T | null | undefined)[]): T[] {
  return items.filter((item): item is T => item != null);
}
