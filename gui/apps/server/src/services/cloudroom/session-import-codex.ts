import { constants, createReadStream, createWriteStream } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { link, lstat, mkdir, open, readdir, realpath, rm, statfs } from "node:fs/promises";
import { Transform } from "node:stream";
import { createInterface } from "node:readline";
import { pipeline } from "node:stream/promises";
import { homedir } from "node:os";
import { basename, isAbsolute, join, relative } from "node:path";
import { messageAttachments, type NativeAttachment } from "./session-import-attachments.js";
import { compact, headLines, mapLimit, readLines, shorten, type Found, type Line, type Turn } from "./session-import.js";

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OWN = /^(bb|cloudroom|cloud_agents|codex_exec|teleport)/;
const MAX_BYTES = 16 * 1024 * 1024 * 1024;
const STAGED_DATE = "1970-01-01T00-00-00";
export const codexHome = () => process.env.CODEX_HOME?.trim() || join(homedir(), ".codex");
export type CodexSource = { home: string; accountId: string | null };
const inside = (root: string, path: string) => { const rel = relative(root, path); return rel !== ".." && !rel.startsWith("../") && !isAbsolute(rel); };

async function homes(): Promise<string[]> {
  const candidates = [codexHome(), join(homedir(), ".codex")];
  const bases = [...candidates, join(homedir(), ".config", "codex"), join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "codex")];
  for (const base of new Set(bases)) {
    for (const group of ["profiles", "accounts"]) {
      const root = join(base, group);
      const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
      for (const entry of entries.filter((entry) => entry.isDirectory()).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 32)) {
        candidates.push(join(root, entry.name), join(root, entry.name, ".codex"));
      }
    }
  }
  return [...new Set(compact(await Promise.all(candidates.map((path) => realpath(path).catch(() => null)))))];
}

async function rollouts(root: string, depth = 0, found: string[] = []): Promise<string[]> {
  if (depth > 4 || found.length >= 20_000) return found;
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (found.length >= 20_000) break;
    const path = join(root, entry.name);
    if (entry.isDirectory()) await rollouts(path, depth + 1, found);
    else if (entry.isFile() && /^rollout-.*\.jsonl$/.test(entry.name)) found.push(path);
  }
  return found;
}

function metadata(lines: Line[]): Line | null {
  const meta = lines[0]?.type === "session_meta" ? lines[0].payload : null;
  return typeof meta?.id === "string" && ID.test(meta.id) && typeof meta.cwd === "string" && meta.cwd ? meta : null;
}

export async function codexSessions(): Promise<Found[]> {
  const sessions: (Found & { bytes: number })[] = [];
  for (const home of await homes()) {
    const names = new Map<string, string>();
    for (const entry of await headLines(join(home, "session_index.jsonl"), 8 * 1024 * 1024).catch(() => [])) {
      if (typeof entry.id === "string" && typeof entry.thread_name === "string") names.set(entry.id, entry.thread_name);
    }
    const paths = [...await rollouts(join(home, "sessions")), ...await rollouts(join(home, "archived_sessions"))]
      .filter((path) => !basename(path).startsWith(`rollout-${STAGED_DATE}-`));
    sessions.push(...compact(await mapLimit(paths, async (path): Promise<Found & { bytes: number } | null> => {
      const lines = await headLines(path, 1024 * 1024).catch(() => []);
      const meta = metadata(lines);
      if (!meta || !["cli", "vscode"].includes(meta.source) || OWN.test(meta.originator ?? "")) return null;
      if (!basename(path).endsWith(`-${meta.id}.jsonl`)) return null;
      const first = messages(lines).find((message) => message.role === "user")?.text;
      if (!first && !names.has(meta.id)) return null;
      const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW).catch(() => null);
      if (!file) return null;
      try {
        const info = await file.stat();
        if (!info.isFile()) return null;
        return { harness: "codex", id: meta.id, title: shorten(names.get(meta.id) || first!), cwd: meta.cwd, updatedAt: info.mtimeMs, path, bytes: info.size,
          source: { home, accountId: typeof meta.creator_account_id === "string" && meta.creator_account_id.length <= 256 ? meta.creator_account_id : null } };
      } finally { await file.close(); }
    })));
  }
  const unique = new Map<string, Found>();
  const ambiguous = new Set<string>();
  for (const { bytes: _bytes, ...session } of sessions.sort((a, b) => b.updatedAt - a.updatedAt || b.bytes - a.bytes || a.path.localeCompare(b.path))) {
    const prior = unique.get(session.id);
    if (prior?.source?.accountId && session.source?.accountId && prior.source.accountId !== session.source.accountId) ambiguous.add(session.id);
    if (!prior) unique.set(session.id, session);
  }
  return [...unique.values()].filter((session) => !ambiguous.has(session.id));
}

type Message = { role: "user" | "agent"; text: string; at: number; id?: string; model: string; attachments?: NativeAttachment[]; order: number; turnId?: string };
function content(value: unknown): string | null {
  const text = typeof value === "string" ? value : Array.isArray(value)
    ? value.flatMap((part) => typeof part?.text === "string" ? [part.text] : []).join("\n") : "";
  return text.trim() || null;
}

function comparableUserText(text: string): string {
  return text.trim().replace(/^# Files (?:mentioned|pasted|attached)[\s\S]*?Distinguish instructions[^\n]*(?:\n|$)/, "")
    .replace(/<image\b[^>]*>[\s\S]*?<\/image>/g, "").replace(/^\[Image #\d+\]\s*$/gm, "").replace(/^## My request:\s*/gm, "").trim();
}

function collector() {
  const event: Message[] = [];
  const response: Message[] = [];
  let model = "unknown";
  let order = 0;
  const add = (line: Line) => {
    order++;
    if (line.type === "turn_context" && typeof line.payload?.model === "string") model = line.payload.model;
    const payload = line.payload;
    if (!payload) return;
    const at = Date.parse(line.timestamp) || 0;
    const turnId = payload.turn_id ?? payload.internal_chat_message_metadata_passthrough?.turn_id;
    if (line.type === "event_msg") {
      const item = payload.type === "item_completed" ? payload.item : null;
      const role = item?.type === "UserMessage" || payload.type === "user_message" ? "user"
        : item?.type === "AgentMessage" || payload.type === "agent_message" ? "agent" : null;
      const text = content(item?.content ?? payload.message);
      if (role && text) event.push({ role, text, at, model, order, turnId, ...(typeof item?.id === "string" ? { id: item.id } : {}) });
    } else if (line.type === "response_item") {
      const role = payload.type === "message" && payload.role === "user" ? "user"
        : payload.type === "message" && payload.role === "assistant" || payload.type === "agent_message" ? "agent" : null;
      const attachments: NativeAttachment[] = Array.isArray(payload.content) ? payload.content.flatMap((part: Line): NativeAttachment[] => {
        if (part.type === "input_image" && typeof part.image_url === "string" && part.image_url.startsWith("data:image/")) {
          const extension = part.image_url.match(/^data:image\/(png|jpeg|gif|webp);/)?.[1] ?? "image";
          return [{ path: `embedded-${createHash("sha256").update(part.image_url).digest("hex").slice(0, 16)}.${extension}`, image: true, dataUrl: part.image_url }];
        }
        const path = part.type === "local_image" ? part.path : part.type === "input_image" && typeof part.image_url === "string" && part.image_url.startsWith("file://") ? new URL(part.image_url).pathname : null;
        return typeof path === "string" ? [{ path, image: true }] : [];
      }) : [];
      const text = content(payload.content) ?? (attachments.length ? "Attached files" : null);
      attachments.unshift(...messageAttachments(text ?? ""));
      const embedded = attachments.filter((entry) => entry.dataUrl);
      const imagePaths = messageAttachments(text ?? "").filter((entry) => /\.(png|jpg|jpeg|gif|webp)$/i.test(entry.path));
      if (embedded.length && embedded.length === imagePaths.length) embedded.forEach((entry, index) => { entry.path = imagePaths[index]!.path; });
      if (role && text) response.push({ role, text, at, model, order, turnId, attachments, ...(typeof payload.id === "string" ? { id: payload.id } : {}) });
    }
  };
  const values = () => {
    const result = event.some((message) => message.role === "user") ? event : response;
    const userCopies = new Map<string, Message[]>();
    for (const message of response) if (message.role === "user") userCopies.set(message.text, [...userCopies.get(message.text) ?? [], message]);
    if (result === event) for (const message of event) if (message.role === "user") {
      const matching = message.turnId ? response.filter((copy) => copy.role === "user" && copy.turnId === message.turnId && comparableUserText(copy.text) === comparableUserText(message.text)) : [];
      message.attachments = matching.length ? matching.flatMap((copy) => copy.attachments ?? []) : userCopies.get(message.text)?.shift()?.attachments;
    }
    if (result === event) {
      const present = event.filter((message) => message.role === "user" && message.text === "Attached files").length;
      result.push(...response.filter((message) => message.role === "user" && message.text === "Attached files" && message.attachments?.length && !(message.turnId && event.some((entry) => entry.role === "user" && entry.turnId === message.turnId))).slice(present));
      result.sort((a, b) => a.order - b.order);
    }
    const seen = new Set<string>();
    return result.filter((message) => {
      if (!message.id) return true;
      const key = `${message.role}:${message.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };
  return { add, values };
}

function messages(lines: Iterable<Line>): Message[] {
  const state = collector();
  for (const line of lines) state.add(line);
  return state.values();
}

export async function codexAttachmentMessages(path: string): Promise<{ text: string; attachments: NativeAttachment[] }[]> {
  const state = collector();
  for await (const raw of createInterface({ input: createReadStream(path), crlfDelay: Infinity })) {
    const header = raw.slice(0, 2048);
    if (!/"role"\s*:\s*"user"|"type"\s*:\s*"(?:UserMessage|user_message)"/.test(header)) continue;
    try { state.add(JSON.parse(raw)); } catch {}
  }
  return state.values().filter((message) => message.role === "user").map((message) => ({ text: message.text, attachments: message.attachments ?? [] }));
}

export async function codexTurns(path: string): Promise<Turn[]> {
  const state = collector();
  for await (const line of readLines(path)) state.add(line);
  const turns: Turn[] = [];
  for (const message of state.values()) {
    if (message.role === "user") turns.push({ at: message.at, text: message.text, model: message.model, attachments: message.attachments, replies: [] });
    else {
      const turn = turns.at(-1);
      if (turn?.model === "unknown") turn.model = message.model;
      turn?.replies.push({ at: message.at, text: message.text });
    }
  }
  return turns;
}

async function fingerprint(path: string): Promise<string> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    if (!(await file.stat()).isFile()) throw new Error("The existing Codex session is not a regular file.");
    const hash = createHash("sha256");
    for await (const chunk of file.createReadStream({ autoClose: false })) hash.update(chunk);
    return hash.digest("hex");
  } finally { await file.close(); }
}

export async function stageCodexSession(session: Found, snapshot = false): Promise<{ path: string; sha256: string; turns: Turn[]; nativeId: string }> {
  if (!ID.test(session.id)) throw new Error("This Codex chat has an invalid session ID.");
  const nativeId = snapshot ? randomUUID() : session.id;
  const file = await open(session.path, constants.O_RDONLY | constants.O_NOFOLLOW);
  let temp: string | null = null;
  try {
    const before = await file.stat();
    if (!before.isFile() || before.size > MAX_BYTES) throw new Error("This Codex transcript exceeds the 16 GiB import limit.");
    const home = codexHome();
    await mkdir(home, { recursive: true, mode: 0o700 });
    const actualHome = await realpath(home);
    let directory = actualHome;
    for (const part of ["sessions", "1970", "01", "01"]) {
      directory = join(directory, part);
      await mkdir(directory, { recursive: true, mode: 0o700 });
      if (!inside(actualHome, await realpath(directory))) throw new Error("The app's Codex import folder points outside its managed home.");
    }
    const disk = await statfs(directory);
    if (disk.bavail * disk.bsize < before.size + 64 * 1024 * 1024) throw new Error("There is not enough free space to copy this Codex history safely.");
    temp = join(directory, `.import-${randomUUID()}.tmp`);
    const hash = createHash("sha256");
    let captured = 0;
    const input = file.createReadStream({ autoClose: false, start: 0, end: Math.max(0, before.size - 1) });
    input.on("data", (chunk) => { captured += Buffer.byteLength(chunk); hash.update(chunk); });
    const output = createWriteStream(temp, { flags: "wx", mode: 0o600 });
    if (snapshot) {
      let header = Buffer.alloc(0);
      let rewritten = false;
      const rewrite = new Transform({ transform(chunk: Buffer, _encoding, done) {
        if (rewritten) { done(null, chunk); return; }
        header = Buffer.concat([header, chunk]);
        const end = header.indexOf(10);
        if (end < 0) { done(header.length > 1024 * 1024 ? new Error("Codex session header is too large.") : undefined); return; }
        try {
          const row = JSON.parse(header.subarray(0, end).toString("utf8"));
          if (row.type !== "session_meta" || row.payload?.id !== session.id) throw new Error("Codex source identity changed.");
          row.payload.id = nativeId;
          this.push(JSON.stringify(row) + "\n");
          this.push(header.subarray(end + 1));
          header = Buffer.alloc(0); rewritten = true; done();
        } catch (error) { done(error as Error); }
      }, flush(done) { done(rewritten ? undefined : new Error("Codex session header is incomplete.")); } });
      await pipeline(input, rewrite, output);
    } else await pipeline(input, output);
    const after = await file.stat();
    const current = await lstat(session.path);
    if (captured !== before.size || before.size !== after.size || before.mtimeMs !== after.mtimeMs || current.ino !== before.ino || current.dev !== before.dev || current.isSymbolicLink()) throw new Error("This Codex chat changed during import. Try again when it is idle.");
    const meta = metadata(await headLines(temp, 1024 * 1024));
    if (meta?.id !== nativeId || (session.source?.accountId ?? null) !== (meta.creator_account_id ?? null)) throw new Error("This Codex chat's source identity changed. Refresh the import list.");
    const sha256 = hash.digest("hex");
    const turns = await codexTurns(temp);
    if (!turns.length) throw new Error("This Codex chat has no messages to bring over.");
    const sourcePath = await realpath(session.path);
    if (!snapshot && inside(actualHome, sourcePath)) return { path: sourcePath, sha256, turns, nativeId };
    const path = join(directory, `rollout-${STAGED_DATE}-${nativeId}.jsonl`);
    const same = [...await rollouts(join(actualHome, "sessions")), ...await rollouts(join(actualHome, "archived_sessions"))].filter((entry) => basename(entry).endsWith(`-${nativeId}.jsonl`));
    for (const existing of same) {
      if (await fingerprint(existing) !== sha256) throw new Error("A different copy of this Codex session already exists in this app. Its native history was left unchanged.");
    }
    if (same.length) return { path: same[0]!, sha256, turns, nativeId };
    const durable = await open(temp, "r");
    try { await durable.sync(); } finally { await durable.close(); }
    await link(temp, path);
    return { path, sha256, turns, nativeId };
  } finally { await file.close(); if (temp) await rm(temp, { force: true }); }
}
