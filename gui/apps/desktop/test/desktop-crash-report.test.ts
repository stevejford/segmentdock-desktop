import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";

const { app } = vi.hoisted(() => ({
  app: new (class {
    handlers = new Map<string, (...args: unknown[]) => void>();
    on(event: string, callback: (...args: unknown[]) => void) {
      this.handlers.set(event, callback);
    }
  })(),
}));
vi.mock("electron", () => ({ app }));
import {
  saveDesktopCrash,
  startDesktopCrashReports,
  watchDesktopRendererCrashes,
} from "../src/desktop-crash-report.js";

it("records bounded crash metadata and previous unclean exits without page content", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "segmentdock-crash-report-"));
  const before = new Set(process.listeners("exit"));
  let quitting = false;
  try {
    await writeFile(
      join(dataDir, "desktop-running.json"),
      JSON.stringify({ version: "test" }),
    );
    startDesktopCrashReports(dataDir, "test", () => quitting);
    let records = JSON.parse(
      await readFile(join(dataDir, "last-crash.json"), "utf8"),
    );
    expect(records[0]).toMatchObject({
      what: "app",
      reason: "unclean-exit",
      exitCode: null,
    });
    const contents = new EventEmitter();
    watchDesktopRendererCrashes(contents as never, "browser-renderer");
    contents.emit(
      "render-process-gone",
      {},
      { reason: "crashed", exitCode: 7 },
    );
    app.handlers.get("child-process-gone")!(
      {},
      { type: "GPU", reason: "oom", exitCode: 9 },
    );
    for (let i = 0; i < 12; i++)
      saveDesktopCrash({
        what: "browser-renderer",
        reason: "crashed",
        exitCode: i,
      });
    records = JSON.parse(
      await readFile(join(dataDir, "last-crash.json"), "utf8"),
    );
    expect(records).toHaveLength(10);
    expect(records.at(-1)).toMatchObject({
      what: "browser-renderer",
      reason: "crashed",
      exitCode: 11,
      version: "test",
    });
    const saved = JSON.stringify(records);
    quitting = true;
    saveDesktopCrash({ what: "app", reason: "shutdown", exitCode: 0 });
    expect(
      JSON.stringify(
        JSON.parse(await readFile(join(dataDir, "last-crash.json"), "utf8")),
      ),
    ).toBe(saved);
    app.handlers.get("will-quit")!();
    await expect(
      readFile(join(dataDir, "desktop-running.json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  } finally {
    for (const listener of process.listeners("exit"))
      if (!before.has(listener)) process.off("exit", listener);
    await rm(dataDir, { recursive: true, force: true });
  }
});
