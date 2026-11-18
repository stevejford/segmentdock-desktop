import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { type CloudroomClient } from "../../src/services/cloudroom/client.js";
import { landForkCode, sourceCode } from "../../src/services/cloudroom/fork.js";

const linux = it.skipIf(process.platform !== "linux");
let root = "";
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "cloudroom-fork-code-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function sandbox(
  home: string,
  workspace: string,
  before?: (command: string) => Promise<void>,
  limit = "",
): CloudroomClient {
  mkdirSync(home, { recursive: true });
  return {
    sessionWorkspace: async () => ({
      path: workspace,
      branch: null,
      head: null,
    }),
    runOnVm: async (
      input: { command: string; stdin?: string },
      _signal?: AbortSignal,
      bytes?: Uint8Array,
    ) => {
      await before?.(input.command);
      const result = spawnSync("bash", ["-c", limit + input.command], {
        cwd: home,
        env: { ...process.env, HOME: home },
        input: bytes ?? Buffer.from(input.stdin ?? "", "hex"),
      });
      return {
        code: result.status ?? 1,
        stdout: result.stdout.toString("hex"),
        stderr: result.stderr.toString("hex"),
        truncated: false,
      };
    },
  } as unknown as CloudroomClient;
}

function folder(name: string, files: Record<string, string>): string {
  const path = join(root, name);
  mkdirSync(path, { recursive: true });
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(path, file)), { recursive: true });
    writeFileSync(join(path, file), text);
  }
  return path;
}

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", [
    "-C",
    cwd,
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@t",
    ...args,
  ]).toString();

function clone(files: Record<string, string>, name = "child"): string {
  const path = folder(name, files);
  git(path, "init", "-q");
  git(path, "add", "-A");
  git(path, "commit", "-qm", "init");
  return path;
}

async function copy(
  parent: string,
  child: string,
  id: string,
): Promise<string | null> {
  const code = await sourceCode(
    sandbox(join(root, "parent-home"), parent),
    parent,
    id,
  );
  return landForkCode(sandbox(join(root, "child-home"), child), {
    sessionId: "s",
    transfer: id,
    code: Promise.resolve(code),
  });
}

linux(
  "leaves a child's GitHub clone whole when the parent's folder is empty",
  async () => {
    const child = clone({ "README.md": "b", "src/a.ts": "a" });
    expect(await copy(folder("parent", {}), child, "t1")).toBeNull();
    expect(git(child, "status", "--porcelain")).toBe("");
  },
);

linux(
  "lays a parent's plain files over a child's GitHub clone and deletes nothing",
  async () => {
    const child = clone({ "README.md": "b", "src/a.ts": "a" });
    expect(
      await copy(
        folder("parent", { "src/a.ts": "edited", "new.ts": "n" }),
        child,
        "t2",
      ),
    ).toBeNull();
    expect(git(child, "status", "--porcelain")).toBe(
      " M src/a.ts\n?? new.ts\n",
    );
    expect(readFileSync(join(child, "src/a.ts"), "utf8")).toBe("edited");
  },
);

linux(
  "mirrors the parent's files into a child with no Git repository, and an empty parent removes nothing",
  async () => {
    const child = folder("child", {
      ".env": "KEY=1",
      "stale.ts": "s",
      "node_modules/x.js": "x",
    });
    expect(await copy(folder("empty", {}), child, "t3")).toBeNull();
    expect(
      existsSync(join(child, ".env")) && existsSync(join(child, "stale.ts")),
    ).toBe(true);

    expect(
      await copy(
        folder("parent", { ".env": "KEY=2", "a.ts": "a" }),
        child,
        "t4",
      ),
    ).toBeNull();
    expect(existsSync(join(child, "stale.ts"))).toBe(false);
    expect(readFileSync(join(child, ".env"), "utf8")).toBe("KEY=2");
    expect(
      existsSync(join(child, "a.ts")) &&
        existsSync(join(child, "node_modules/x.js")),
    ).toBe(true);
  },
);

linux(
  "keeps a repo the agent cloned into a child with no Git before the parent's files landed (#588)",
  async () => {
    const child = folder("child", { "stale.ts": "s" });
    const repo = clone({ "README.md": "r", "src/a.ts": "a" }, "child/repo");
    writeFileSync(join(repo, "check.sh"), "new");
    expect(
      await copy(folder("parent", { "a.ts": "a" }), child, "t6"),
    ).toBeNull();
    expect(git(repo, "status", "--porcelain")).toBe("?? check.sh\n");
    expect(existsSync(join(child, "stale.ts"))).toBe(false);
  },
);

linux(
  "changes nothing when the parent's files overlap a repo the agent cloned (#588)",
  async () => {
    const cases = [
      ["t7", "vendor/repo", "vendor"],
      ["t8", "vendor/repo", "vendor/repo/README.md"],
      ["t9", "vendor/.cache/repo", "vendor"],
      ["t10", "vendor/build/repo", "vendor"],
    ] as const;
    for (const [id, at, path] of cases) {
      const child = folder(`child-${id}`, { "stale.ts": "s" });
      const repo = clone({ "README.md": "r" }, `child-${id}/${at}`);
      expect(
        await copy(
          folder(`parent-${id}`, { [path]: "p", "a.ts": "a" }),
          child,
          id,
        ),
      ).toContain(`${at} is a Git repository`);
      expect(git(repo, "status", "--porcelain")).toBe("");
      expect(
        existsSync(join(child, "stale.ts")) && !existsSync(join(child, "a.ts")),
      ).toBe(true);
    }
  },
);

linux("never writes through a clone's symlink into .git", async () => {
  const child = folder("child", { "README.md": "b" });
  symlinkSync(".git", join(child, "alias"));
  git(child, "init", "-q");
  git(child, "add", "-A");
  git(child, "commit", "-qm", "init");
  const config = readFileSync(join(child, ".git/config"), "utf8");
  expect(
    await copy(folder("parent", { "alias/config": "x" }), child, "t5"),
  ).toBeNull();
  expect(readFileSync(join(child, ".git/config"), "utf8")).toBe(config);
  expect(lstatSync(join(child, "alias")).isDirectory()).toBe(true);
  expect(readFileSync(join(child, "alias/config"), "utf8")).toBe("x");
});

linux(
  "copies staged and unstaged source work without changing its index or branch",
  async () => {
    const parent = clone(
      {
        "staged.ts": "old",
        "removed.ts": "remove",
        "node_modules/tracked.js": "old",
      },
      "parent",
    );
    writeFileSync(join(parent, "staged.ts"), "staged");
    git(parent, "add", "staged.ts");
    writeFileSync(join(parent, "staged.ts"), "unstaged");
    rmSync(join(parent, "removed.ts"));
    writeFileSync(join(parent, "new.ts"), "new");
    writeFileSync(
      join(parent, "node_modules/tracked.js"),
      "tracked dependency change",
    );
    writeFileSync(
      join(parent, "node_modules/untracked.js"),
      "dependency cache",
    );
    const before = git(parent, "status", "--porcelain");
    const staged = git(parent, "diff", "--cached");
    const head = git(parent, "rev-parse", "HEAD");
    const child = folder("child", {});
    expect(await copy(parent, child, "snapshot")).toBeNull();
    expect(readFileSync(join(child, "staged.ts"), "utf8")).toBe("unstaged");
    expect(readFileSync(join(child, "new.ts"), "utf8")).toBe("new");
    expect(readFileSync(join(child, "node_modules/tracked.js"), "utf8")).toBe(
      "tracked dependency change",
    );
    expect(existsSync(join(child, "removed.ts"))).toBe(false);
    expect(existsSync(join(child, "node_modules/untracked.js"))).toBe(false);
    expect(git(parent, "status", "--porcelain")).toBe(before);
    expect(git(parent, "diff", "--cached")).toBe(staged);
    expect(git(parent, "rev-parse", "HEAD")).toBe(head);
  },
);

linux(
  "refuses to replace edits already made in the destination repository",
  async () => {
    const parent = clone({ "a.ts": "parent" }, "parent");
    const child = clone({ "a.ts": "child" }, "child");
    writeFileSync(join(child, "a.ts"), "work in progress");
    const before = git(child, "status", "--porcelain");
    expect(await copy(parent, child, "preserve")).toContain(
      "already had changes",
    );
    expect(readFileSync(join(child, "a.ts"), "utf8")).toBe("work in progress");
    expect(git(child, "status", "--porcelain")).toBe(before);
  },
);
