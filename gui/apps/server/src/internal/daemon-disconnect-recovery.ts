import type { AppDeps } from "../types.js";

type RecoveryDeps = Pick<AppDeps, "hub" | "logger">;
interface RecoveryWork {
  sessionId: string;
  activeWork: boolean;
  work: () => void;
  attempt?: number;
}

export function runDaemonDisconnectRecovery(
  deps: RecoveryDeps,
  args: RecoveryWork,
): void {
  try {
    args.work();
  } catch (error) {
    const busy =
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      typeof error.code === "string" &&
      /^SQLITE_(BUSY|LOCKED)(_|$)/u.test(error.code);
    const attempt = args.attempt ?? 0;
    if (!busy || attempt >= 3) {
      deps.logger.error(
        { err: error, sessionId: args.sessionId, attempt },
        "Host disconnect cleanup failed",
      );
      return;
    }
    deps.logger.warn(
      { err: error, sessionId: args.sessionId, attempt },
      "Database busy during host disconnect cleanup; retrying",
    );
    const retry = () =>
      runDaemonDisconnectRecovery(deps, { ...args, attempt: attempt + 1 });
    if (args.activeWork)
      deps.hub.scheduleDaemonActiveWorkDisconnect(
        args.sessionId,
        250 * 2 ** attempt,
        retry,
      );
    else
      deps.hub.scheduleDaemonDisconnect(
        args.sessionId,
        250 * 2 ** attempt,
        retry,
      );
  }
}
