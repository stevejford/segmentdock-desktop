import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import type { CloudroomClient } from "./client.js";

vi.mock("./commands.js", () => ({ cloudroom: vi.fn() }));

import { landForkCode, prepareForkWorkspace } from "./fork.js";

it("copies code into empty and existing Git targets while preserving nonempty folders and ancestor repositories", async () => {
  const root = await mkdtemp(join(tmpdir(), "cloud-fork-"));
  const env = { ...process.env, HOME: root, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const run = (cwd: string, command: string, input?: Uint8Array) => spawnSync("bash", ["-c", command], { cwd, env, input, encoding: "buffer" });
  const git = (cwd: string, command: string) => {
    const result = run(cwd, command);
    expect(result.status, result.stderr.toString()).toBe(0);
    return result.stdout.toString().trim();
  };
  try {
    const source = join(root, "source");
    await mkdir(source);
    git(source, "git init -q .");
    await writeFile(join(source, "project.py"), "original\n");
    git(source, "git add . && git -c user.name=Test -c user.email=test@example.invalid commit -qm base");
    const head = git(source, "git rev-parse HEAD");
    await writeFile(join(source, "project.py"), "copied changes\n");
    git(source, "git add . && git -c user.name=Test -c user.email=test@example.invalid commit -qm snapshot && git update-ref refs/cloudroom/test HEAD && git bundle create ../source.bundle refs/cloudroom/test");
    const snapshot = git(source, "git rev-parse HEAD");
    const bundle = await readFile(join(root, "source.bundle"));
    const client = (workspace: string) => ({
      sessionWorkspace: async () => ({ path: workspace }),
      runOnVm: async ({ command }: { command: string }, _signal: unknown, bytes?: Uint8Array) => {
        const result = run(root, command, bytes);
        return { code: result.status, stdout: result.stdout.toString("hex"), stderr: result.stderr.toString("hex"), truncated: false };
      },
    } as unknown as CloudroomClient);
    const copy = (workspace: string) => landForkCode(client(workspace), { sessionId: "test", transfer: "test", code: Promise.resolve(bundle) });
    for (const existing of [false, true]) {
      const target = join(root, existing ? "existing" : "empty");
      await mkdir(target);
      if (existing) {
        git(target, "git init -q .");
        await writeFile(join(target, "old.txt"), "old checkout\n");
        git(target, "git add . && git -c user.name=Test -c user.email=test@example.invalid commit -qm old");
      }
      expect(await copy(target)).toBeNull();
      expect(await readFile(join(target, "project.py"), "utf8")).toBe("copied changes\n");
      expect(git(target, "git rev-parse HEAD")).toBe(head);
      expect(git(target, "git diff --name-only")).toBe("project.py");
    }
    const uploaded = join(root, "ordinary-project-copy");
    await mkdir(uploaded);
    await prepareForkWorkspace(client(uploaded), uploaded);
    await writeFile(join(uploaded, "project.py"), "original\n");
    await writeFile(join(uploaded, ".env"), "SYNTHETIC_TEST_VALUE=preserved\n");
    expect(await copy(uploaded)).toBeNull();
    expect(await readFile(join(uploaded, "project.py"), "utf8")).toBe("copied changes\n");
    expect(await readFile(join(uploaded, ".env"), "utf8")).toBe("SYNTHETIC_TEST_VALUE=preserved\n");
    expect(git(uploaded, "git rev-parse HEAD")).toBe(head);
    const nonempty = join(root, "nonempty");
    await mkdir(nonempty);
    await writeFile(join(nonempty, ".keep"), "preserve me\n");
    expect(await copy(nonempty)).toContain("The project folder has no Git repository.");
    expect(await readFile(join(nonempty, ".keep"), "utf8")).toBe("preserve me\n");
    const nested = join(source, "nested");
    await mkdir(nested);
    expect(await copy(nested)).toContain("The project folder has no Git repository.");
    expect(git(source, "git rev-parse HEAD")).toBe(snapshot);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
