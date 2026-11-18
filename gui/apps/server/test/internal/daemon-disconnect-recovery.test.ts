import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createConnection } from "@cloudroom/db";
import { expect, it, vi } from "vitest";
import { initDb } from "../../src/db.js";
import { runDaemonDisconnectRecovery } from "../../src/internal/daemon-disconnect-recovery.js";
import { NotificationHub } from "../../src/ws/hub.js";
import { testLogger } from "../helpers/test-app.js";

it.each([false, true])(
  "recovers a real SQLite writer lock without escaping the disconnect timer (active work: %s)",
  async (activeWork) => {
    const directory = await mkdtemp(join(tmpdir(), "daemon-disconnect-lock-"));
    const path = join(directory, "bb.db");
    const db = initDb(path);
    const writer = createConnection(path);
    db.$client.pragma("busy_timeout = 0");
    const hub = new NotificationHub();
    let completions = 0;
    const work = () => {
      db.$client.prepare("UPDATE app_settings SET id = id").run();
      completions++;
    };
    vi.useFakeTimers();
    try {
      writer.$client.exec("BEGIN IMMEDIATE");
      expect(() =>
        runDaemonDisconnectRecovery(
          { hub, logger: testLogger },
          { sessionId: "locked-session", activeWork, work },
        ),
      ).not.toThrow();
      expect(completions).toBe(0);
      writer.$client.exec("ROLLBACK");
      await vi.advanceTimersByTimeAsync(250);
      expect(completions).toBe(1);
      writer.$client.exec("BEGIN IMMEDIATE");
      runDaemonDisconnectRecovery(
        { hub, logger: testLogger },
        { sessionId: "reconnected-session", activeWork, work },
      );
      hub.cancelPendingDaemonDisconnect("reconnected-session");
      writer.$client.exec("ROLLBACK");
      await vi.advanceTimersByTimeAsync(2000);
      expect(completions).toBe(1);
      const error = vi.spyOn(testLogger, "error");
      writer.$client.exec("BEGIN IMMEDIATE");
      runDaemonDisconnectRecovery(
        { hub, logger: testLogger },
        { sessionId: "persistent-lock", activeWork, work },
      );
      await vi.advanceTimersByTimeAsync(2000);
      expect(error).toHaveBeenCalledTimes(1);
      expect(completions).toBe(1);
      expect(vi.getTimerCount()).toBe(0);
      error.mockRestore();
      writer.$client.exec("ROLLBACK");
    } finally {
      if (writer.$client.inTransaction) writer.$client.exec("ROLLBACK");
      hub.cancelPendingDaemonDisconnect("locked-session");
      hub.cancelPendingDaemonDisconnect("reconnected-session");
      vi.useRealTimers();
      writer.$client.close();
      db.$client.close();
      await rm(directory, { recursive: true, force: true });
    }
  },
);
