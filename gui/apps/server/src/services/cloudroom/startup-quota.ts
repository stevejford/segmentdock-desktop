import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getThread, threadPluginMetadata, type DbQueryConnection } from "@cloudroom/db";
import { z } from "zod";
import { command, commands, type Binding } from "./store.js";

const namespace = "cloudroom.startup-quota";
const schema = z.object({
  version: z.literal(1),
  phase: z.enum(["attempt", "pending", "restarted", "cancelled"]),
  intent: z.string().uuid(), cancelEpoch: z.number().int().nonnegative(),
  owner: z.object({ userId: z.string(), website: z.string() }),
  request: z.string(), session: z.string(), model: z.string(), reasoning: z.string(),
  fingerprint: z.string(), issue: z.string(),
  nextAt: z.number(), delay: z.number(), cancelPending: z.boolean(),
});
export type StartupQuota = z.infer<typeof schema>;

export function startupQuota(db: DbQueryConnection, threadId: string): StartupQuota | null {
  const row = db.select({ value: threadPluginMetadata.metadataJson }).from(threadPluginMetadata)
    .where(and(eq(threadPluginMetadata.threadId, threadId), eq(threadPluginMetadata.pluginId, namespace))).get();
  return row ? schema.parse(JSON.parse(row.value)) : null;
}

export function saveStartupQuota(db: DbQueryConnection, threadId: string, value: StartupQuota): void {
  const metadataJson = JSON.stringify(value);
  db.insert(threadPluginMetadata).values({ threadId, pluginId: namespace, metadataJson })
    .onConflictDoUpdate({ target: [threadPluginMetadata.threadId, threadPluginMetadata.pluginId], set: { metadataJson } }).run();
}

export function startupFingerprint(db: DbQueryConnection, threadId: string): string {
  return createHash("sha256").update(JSON.stringify(commands(db, threadId).map(item => [item.id, item.command, item.input]))).digest("hex");
}

export function startupQuotaMatches(db: DbQueryConnection, saved: Binding, value: StartupQuota): boolean {
  const thread = getThread(db, saved.threadId);
  const initial = command(db, `first_${saved.threadId}`);
  const input = initial ? JSON.parse(initial.input) as Record<string, unknown> : null;
  return Boolean(thread && !thread.archivedAt && !thread.deletedAt && thread.providerId === "codex"
    && saved.coreUrl === `sandbox:${saved.threadId}` && !saved.sessionId && !saved.queuePaused
    && saved.accountId === value.owner.userId && saved.startRequestId === value.request
    && value.session === `cr_${saved.startRequestId}` && saved.model === value.model && saved.reasoning === value.reasoning
    && initial?.state === "sending" && input && !input.fork && !input.code_from && !input.awaiting_core
    && !commands(db, saved.threadId).some(item => item.command === "teleport")
    && startupFingerprint(db, saved.threadId) === value.fingerprint);
}
