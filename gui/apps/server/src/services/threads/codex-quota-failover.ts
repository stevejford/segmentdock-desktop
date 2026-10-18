import {
  getThread,
  threads,
  hasQueuedThreadMessages,
  hasQueuedRetryOfTurnRequest,
  isThreadQueueAutoSendPaused,
} from "@cloudroom/db";
import { and, eq, isNull } from "drizzle-orm";
import { threadScope } from "@cloudroom/domain";
import type { LoggedPendingInteractionWorkSessionDeps } from "../../types.js";
import { cloudroom } from "../cloudroom/commands.js";
import type { CodexAccounts } from "../cloudroom/codex-accounts.js";
import {
  buildTurnFailedEvent,
  loadFailedTurn,
  retryChain,
} from "./turn-failed.js";
import {
  appendThreadEvent,
  getActiveTurnId,
  getLastProviderThreadId,
} from "./thread-events.js";
import { retryFailedTurn } from "./turn-retry.js";

type Deps = LoggedPendingInteractionWorkSessionDeps;

export function isCodexQuotaFailure(
  deps: Pick<Deps, "db">,
  threadId: string,
  turnId?: string,
): boolean {
  const thread = getThread(deps.db, threadId);
  if (thread?.providerId !== "codex" || thread.executionTarget === "cloud")
    return false;
  const failure = buildTurnFailedEvent(deps.db, threadId);
  return (
    failure?.errorInfo?.providerCode === "usageLimitExceeded" &&
    failure.errorInfo.category === "rate-limit" &&
    failure.interruptionReason === null &&
    (turnId === undefined || failure.turnId === turnId)
  );
}

const switching = new Map<string, Promise<boolean>>();

export function recoverCodexQuotaFailure(
  deps: Deps,
  threadId: string,
  accounts?: CodexAccounts,
): Promise<boolean> {
  const prior = switching.get(threadId);
  if (prior) return prior;
  const work = recover(deps, threadId, accounts).finally(() =>
    switching.delete(threadId),
  );
  switching.set(threadId, work);
  return work;
}

async function recover(
  deps: Deps,
  threadId: string,
  accounts?: CodexAccounts,
): Promise<boolean> {
  let continued = false;
  try {
    if (!isCodexQuotaFailure(deps, threadId)) return false;
    const failure = buildTurnFailedEvent(deps.db, threadId)!;
    const eligible = () => {
      const thread = getThread(deps.db, threadId);
      return Boolean(
        thread &&
        thread.status === "error" &&
        thread.executionTarget !== "cloud" &&
        thread.archivedAt === null &&
        thread.deletedAt === null &&
        !isThreadQueueAutoSendPaused(deps.db, threadId) &&
        !hasQueuedThreadMessages(deps.db, threadId) &&
        !deps.pendingInteractions.hasPendingThreadInteraction(threadId) &&
        getActiveTurnId(deps, threadId) === null &&
        loadFailedTurn(deps.db, threadId)?.request.requestId ===
          failure.requestId,
      );
    };
    if (!eligible()) return false;
    const pool = accounts ?? cloudroom(deps).codexAccounts;
    const switched = await pool.failover(threadId, failure.requestId, eligible);
    if (!switched?.to || !eligible()) return false;
    const thread = getThread(deps.db, threadId)!;
    await retryFailedTurn(deps, {
      thread,
      automatic: true,
      request: {
        turnRequestId: failure.requestId,
        sendAt: null,
        reason: `Codex quota exhausted; switched this chat to ${switched.label ?? "another connected Codex account"}.`,
      },
    });
    continued = true;
    const providerThreadId = getLastProviderThreadId(deps, threadId);
    if (providerThreadId)
      appendThreadEvent(deps, {
        threadId,
        environmentId: thread.environmentId,
        type: "provider/warning",
        scope: threadScope(),
        data: {
          providerThreadId,
          category: "general",
          summary: `Codex account: ${switched.label ?? "another connected account"}`,
          details:
            "The previous account's quota was exhausted. Subsequent turns use this connected Codex account with the same model and conversation.",
        },
      });
    await pool.settleFailover(threadId, failure.requestId);
    return true;
  } catch (error) {
    deps.logger.warn(
      {
        threadId,
        error: error instanceof Error ? error.message : String(error),
      },
      "Codex quota failover did not continue the thread",
    );
    return continued;
  }
}

export async function recoverPendingCodexQuotaFailovers(
  deps: Deps,
  accounts?: CodexAccounts,
): Promise<void> {
  const pool = accounts ?? cloudroom(deps).codexAccounts;
  const candidates = new Set(
    deps.db
      .select({ id: threads.id })
      .from(threads)
      .where(
        and(
          eq(threads.providerId, "codex"),
          eq(threads.status, "error"),
          isNull(threads.archivedAt),
          isNull(threads.deletedAt),
        ),
      )
      .all()
      .map((row) => row.id),
  );
  for (const intent of await pool.pendingFailovers()) {
    const failed = loadFailedTurn(deps.db, intent.threadId);
    if (
      failed?.request.requestId !== intent.requestId ||
      hasQueuedRetryOfTurnRequest(deps.db, {
        threadId: intent.threadId,
        retryOfTurnRequestId: retryChain(failed.request).originalRequestId,
      })
    ) {
      await pool.settleFailover(intent.threadId, intent.requestId);
      continue;
    }
    candidates.add(intent.threadId);
  }
  for (const threadId of candidates)
    await recoverCodexQuotaFailure(deps, threadId, pool);
}
