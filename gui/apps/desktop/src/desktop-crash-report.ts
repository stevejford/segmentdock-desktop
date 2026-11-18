import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { app, type WebContents } from "electron";

interface CrashRecord {
  what: string;
  reason: string;
  exitCode: number | null;
}

let target: {
  dataDir: string;
  version: string;
  isQuitting: () => boolean;
} | null = null;

export function saveDesktopCrash(crash: CrashRecord): void {
  if (!target || target.isQuitting()) return;
  try {
    const file = join(target.dataDir, "last-crash.json");
    let previous: unknown = [];
    try {
      previous = JSON.parse(readFileSync(file, "utf8"));
    } catch {}
    const records = Array.isArray(previous) ? previous : [];
    writeFileSync(
      file,
      JSON.stringify(
        [
          ...records,
          { ...crash, version: target.version, at: Date.now() },
        ].slice(-10),
      ),
      { mode: 0o600 },
    );
  } catch {}
}

export function startDesktopCrashReports(
  dataDir: string,
  version: string,
  isQuitting: () => boolean,
): void {
  if (target !== null) return;
  target = { dataDir, version, isQuitting };
  const runningFile = join(dataDir, "desktop-running.json");
  try {
    const previous = JSON.parse(readFileSync(runningFile, "utf8")) as {
      version?: unknown;
    };
    if (previous.version === version)
      saveDesktopCrash({ what: "app", reason: "unclean-exit", exitCode: null });
  } catch {}
  try {
    writeFileSync(runningFile, JSON.stringify({ version, at: Date.now() }), {
      mode: 0o600,
    });
  } catch {}
  const clearRunningFile = () => {
    try {
      unlinkSync(runningFile);
    } catch {}
  };
  app.on("will-quit", clearRunningFile);
  process.on("exit", clearRunningFile);
  app.on("child-process-gone", (_event, details) => {
    if (details.reason !== "clean-exit")
      saveDesktopCrash({
        what: details.type.toLowerCase(),
        reason: details.reason,
        exitCode: details.exitCode,
      });
  });
}

export function watchDesktopRendererCrashes(
  contents: WebContents,
  what: string,
): void {
  contents.on("render-process-gone", (_event, details) => {
    if (details.reason !== "clean-exit")
      saveDesktopCrash({
        what,
        reason: details.reason,
        exitCode: details.exitCode,
      });
  });
}
