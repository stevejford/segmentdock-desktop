import { constants } from "node:fs";
import { mkdir, open, writeFile } from "node:fs/promises";
import { basename, extname, isAbsolute, join } from "node:path";
import { createHash } from "node:crypto";
import mimeTypes from "mime-types";
import type { PromptInput } from "@cloudroom/domain";

export type NativeAttachment = { path: string; image?: boolean; dataUrl?: string };

export function messageAttachments(text: string): NativeAttachment[] {
  const paths = new Set<string>();
  for (const match of text.matchAll(/<image\b[^>]*\bpath=["']([^"']+)["'][^>]*>/g)) paths.add(match[1]!);
  for (const match of text.matchAll(/!\[[^\]]*\]\((\/[^\n)]+)\)/g)) paths.add(match[1]!);
  let files = false;
  for (const line of text.split("\n")) {
    if (/^# Files (?:mentioned|pasted|attached)/i.test(line)) { files = true; continue; }
    if (/^## My request:/i.test(line) || /^# (?!#)/.test(line) || /^Distinguish instructions/.test(line)) files = false;
    const nativePath = line.match(/^(\/.*\/\.codex\/attachments\/[^\n]+|\/tmp\/codex-clipboard-[^\n]+)$/)?.[1];
    if (nativePath) paths.add(nativePath.trim());
    if (!files) continue;
    const path = line.match(/^## .*?: (\/.*)$/)?.[1] ?? line.match(/^(\/[^\n]+)$/)?.[1];
    if (path) paths.add(path.trim());
  }
  return [...paths].filter(isAbsolute).map((path) => ({ path }));
}

export async function importMessageAttachments(dataDir: string, projectId: string, text: string, explicit: NativeAttachment[] = [], existing: PromptInput[] = []): Promise<{ input: PromptInput[]; unavailable: string[] }> {
  const input: PromptInput[] = [];
  const unavailable: string[] = [];
  const unique = new Map([...messageAttachments(text), ...explicit].map((entry) => [entry.path, entry]));
  if (unique.size > 100) unavailable.push(`${unique.size - 100} additional attachments (import limit)`);
  let total = 0;
  for (const entry of [...unique.values()].slice(0, 100)) {
    const name = basename(entry.path);
    const prefix = `codex-${createHash("sha256").update(entry.path).digest("hex").slice(0, 16)}-`;
    const retained = existing.find((part) => (part.type === "localFile" || part.type === "localImage") && part.path.startsWith(prefix));
    if (retained && "path" in retained && /^codex-[a-f0-9]{16}-[a-f0-9]{64}(\.[a-z0-9]{1,10})?$/.test(retained.path)) {
      const storedFile = await open(join(dataDir, "attachments", projectId, retained.path), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null);
      if (storedFile) {
        try { if ((await storedFile.stat()).isFile()) { input.push(retained); continue; } }
        finally { await storedFile.close(); }
      }
    }
    let file;
    try {
      let bytes: Buffer;
      let mime = mimeTypes.lookup(name) || "application/octet-stream";
      if (entry.dataUrl) {
        if (entry.dataUrl.length > 14 * 1024 * 1024) throw new Error("image exceeds import limit");
        const data = entry.dataUrl.match(/^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
        if (!data) throw new Error("unsupported embedded image");
        mime = data[1]!;
        bytes = Buffer.from(data[2]!, "base64");
      } else {
        if (!isAbsolute(entry.path)) throw new Error("not an absolute file");
        file = await open(entry.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        const before = await file.stat();
        if (!before.isFile() || before.size > (mime.startsWith("image/") ? 10 : 25) * 1024 * 1024) throw new Error("unsupported file or size");
        bytes = Buffer.alloc(before.size);
        let read = 0;
        while (read < bytes.length) {
          const result = await file.read(bytes, read, bytes.length - read, read);
          if (!result.bytesRead) break;
          read += result.bytesRead;
        }
        const after = await file.stat();
        if (read !== before.size || before.size !== after.size || before.mtimeMs !== after.mtimeMs) throw new Error("changed during import");
      }
      const image = mime.startsWith("image/");
      if (bytes.length > (image ? 10 : 25) * 1024 * 1024 || total + bytes.length > 100 * 1024 * 1024) throw new Error("attachment exceeds import limit");
      const originalExtension = entry.dataUrl ? `.${mimeTypes.extension(mime) || "bin"}` : extname(name);
      const extension = /^\.[a-z0-9]{1,10}$/i.test(originalExtension) ? originalExtension.toLowerCase() : "";
      const stored = `${prefix}${createHash("sha256").update(bytes).digest("hex")}${extension}`;
      const directory = join(dataDir, "attachments", projectId);
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await writeFile(join(directory, stored), bytes, { flag: "wx", mode: 0o600 }).catch((error: NodeJS.ErrnoException) => { if (error.code !== "EEXIST") throw error; });
      const storedFile = await open(join(directory, stored), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const info = await storedFile.stat();
        if (!info.isFile() || info.size !== bytes.length) throw new Error("existing attachment differs");
        const existing = Buffer.alloc(bytes.length);
        const result = await storedFile.read(existing, 0, existing.length, 0);
        if (result.bytesRead !== bytes.length || !existing.equals(bytes)) throw new Error("existing attachment differs");
      } finally { await storedFile.close(); }
      input.push(image ? { type: "localImage", path: stored } : { type: "localFile", path: stored, name, sizeBytes: bytes.length, mimeType: mime });
      total += bytes.length;
    } catch { unavailable.push(name); }
    finally { await file?.close(); }
  }
  return { input: input.filter((part, index, all) => all.findIndex((other) => "path" in other && "path" in part && other.path === part.path) === index), unavailable };
}
