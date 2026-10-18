import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, readdir, readlink, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import type { CloudroomClient } from "./client.js";

vi.mock("./commands.js", () => ({ cloudroom: vi.fn() }));

import { landForkCode, prepareForkWorkspace, sourceCode } from "./fork.js";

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

it("copies a non-Git parent's current files into its own child without changing the parent or copying excluded directories", async () => {
  const root = await mkdtemp(join(tmpdir(), "cloud-child-files-"));
  const env = { ...process.env, HOME: root, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const run = (command: string, input?: Uint8Array) => spawnSync("bash", ["-c", command], { cwd: root, env, input, encoding: "buffer" });
  const client = (workspace: string) => ({
    sessionWorkspace: async () => ({ path: workspace }),
    runOnVm: async ({ command }: { command: string }, _signal: unknown, bytes?: Uint8Array) => {
      const result = run(command, bytes);
      return { code: result.status, stdout: result.stdout.toString("hex"), stderr: result.stderr.toString("hex"), truncated: false };
    },
  } as unknown as CloudroomClient);
  try {
    const source = join(root, "parent's files");
    const target = join(root, "child");
    await mkdir(join(source, "node_modules"), { recursive: true });
    await mkdir(join(source, "nested", "__pycache__"), { recursive: true });
    await mkdir(target);
    await writeFile(join(source, "project.py"), "parent cloud changes\n");
    await writeFile(join(source, ".env"), "SYNTHETIC_PROJECT_SETTING=preserved\n");
    await writeFile(join(source, "node_modules", "skip.js"), "excluded\n");
    await writeFile(join(source, "nested", "__pycache__", "skip.pyc"), "excluded\n");
    await writeFile(join(source, "nested", "notes.md"), "parent notes\n");
    await writeFile(join(root, "outside.txt"), "outside project\n");
    await symlink("../outside.txt", join(source, "link.txt"));
    const before = (await readdir(source)).sort();
    const snapshot = await sourceCode(client(source), source, "plain-parent");
    expect(Buffer.isBuffer(snapshot)).toBe(false);
    await prepareForkWorkspace(client(target), target);
    await mkdir(join(target, ".cloudroom"));
    await writeFile(join(target, ".cloudroom", "keep.txt"), "child metadata\n");
    expect(await landForkCode(client(target), { sessionId: "test", transfer: "plain-parent", code: Promise.resolve(snapshot) })).toBeNull();
    expect(await readFile(join(target, "project.py"), "utf8")).toBe("parent cloud changes\n");
    expect(await readFile(join(target, ".env"), "utf8")).toBe("SYNTHETIC_PROJECT_SETTING=preserved\n");
    expect(await readFile(join(target, "nested", "notes.md"), "utf8")).toBe("parent notes\n");
    expect(await readlink(join(target, "link.txt"))).toBe("../outside.txt");
    expect((await readdir(target)).sort()).toEqual([".cloudroom", ".env", ".git", "link.txt", "nested", "project.py"]);
    expect(await readFile(join(target, ".cloudroom", "keep.txt"), "utf8")).toBe("child metadata\n");
    expect(await readdir(join(target, "nested"))).toEqual(["notes.md"]);
    expect((await readdir(source)).sort()).toEqual(before);
    expect(await readFile(join(source, "project.py"), "utf8")).toBe("parent cloud changes\n");
    expect(run(`git -C '${target}' rev-parse --verify HEAD`).status).not.toBe(0);
    expect(await readdir(join(root, ".cache", "cloudroom"))).toEqual([]);
    const blocked = join(root, "nonempty-child");
    await mkdir(blocked);
    await writeFile(join(blocked, "keep.txt"), "child work\n");
    expect(await landForkCode(client(blocked), { sessionId: "test", transfer: "blocked", code: Promise.resolve(snapshot) })).toContain("The child folder already has files");
    expect(await readFile(join(blocked, "keep.txt"), "utf8")).toBe("child work\n");
    for (const committed of [false, true]) {
      const occupied = join(root, committed ? "committed-child" : "unborn-child");
      await mkdir(occupied);
      expect(run(`git -C '${occupied}' init -q .`).status).toBe(0);
      if (committed) expect(run(`git -C '${occupied}' -c user.name=Test -c user.email=test@example.invalid commit --allow-empty -qm base`).status).toBe(0);
      await writeFile(join(occupied, "project.py"), "untracked child work\n");
      expect(await landForkCode(client(occupied), { sessionId: "test", transfer: "occupied", code: Promise.resolve(snapshot) })).toContain("The child folder already has files");
      expect(await readFile(join(occupied, "project.py"), "utf8")).toBe("untracked child work\n");
    }
    expect(run("git init -q . && git add -- outside.txt && git -c user.name=Test -c user.email=test@example.invalid commit -qm ancestor").status).toBe(0);
    expect(Buffer.isBuffer(await sourceCode(client(source), source, "nested-parent"))).toBe(false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
