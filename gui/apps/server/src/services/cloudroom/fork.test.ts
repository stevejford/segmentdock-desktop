import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, readdir, readlink, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import type { CloudroomClient } from "./client.js";

vi.mock("./commands.js", () => ({ cloudroom: vi.fn() }));

import { landForkCode, sourceCode } from "./fork.js";
import { writeFilesState } from "./project-copy.js";

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "cloud-child-parity-"));
  const env = { ...process.env, HOME: root, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" };
  const run = (cwd: string, command: string, input?: Uint8Array) => spawnSync("bash", ["-c", command], { cwd, env, input, encoding: "buffer" });
  const git = (cwd: string, command: string) => {
    const result = run(cwd, command); expect(result.status, result.stderr.toString()).toBe(0); return result.stdout.toString().trim();
  };
  const client = (workspace: string) => ({
    sessionWorkspace: async () => ({ path: workspace }), workspace: vi.fn(async () => ({ path: workspace })),
    runOnVm: async ({ command, stdin }: { command: string; stdin?: string }, _signal: unknown, bytes?: Uint8Array) => {
      const result = run(root, command, bytes ?? Buffer.from(stdin ?? "", "hex"));
      return { code: result.status, stdout: result.stdout.toString("hex"), stderr: result.stderr.toString("hex"), truncated: false };
    },
  } as unknown as CloudroomClient);
  return {root,run,git,client,cleanup:()=>rm(root,{recursive:true,force:true})};
}

it("copies a Git parent's branch and staged/unstaged files without modifying it, falling back to complete history when the remote cannot be fetched", async () => {
  const f=await fixture();
  try {
    const source=join(f.root,"parent"),target=join(f.root,"child");await mkdir(source);await mkdir(target);
    f.git(source,"git init -q -b parent-branch");
    await writeFile(join(source,"project.py"),"base\n");await writeFile(join(source,".gitignore"),".env\n");
    f.git(source,"git add . && git -c user.name=Test -c user.email=test@example.invalid commit -qm base");
    const head=f.git(source,"git rev-parse HEAD");
    f.git(source,"git update-ref refs/remotes/origin/main HEAD && git remote add origin ../missing-local-remote");
    await writeFile(join(source,"project.py"),"staged\n");f.git(source,"git add project.py");
    await writeFile(join(source,"project.py"),"unstaged\n");await writeFile(join(source,"new.txt"),"new child file\n");
    const index=await readFile(join(source,".git","index"));
    const snapshot=await sourceCode(f.client(source),source,"child_git");expect(snapshot?.origin).toBe("../missing-local-remote");
    const full=vi.fn(snapshot!.full!);snapshot!.full=full;
    await writeFile(join(target,".env"),"SYNTHETIC_SETTING=retained\n");
    expect(await landForkCode(f.client(target),{sessionId:"child",transfer:"child_git",code:Promise.resolve(snapshot)})).toBeNull();
    expect(full).toHaveBeenCalledOnce();expect(f.git(target,"git rev-parse HEAD")).toBe(head);
    expect(f.git(target,"git symbolic-ref --short HEAD")).toBe("cloudroom/child_git");
    expect(await readFile(join(target,"project.py"),"utf8")).toBe("unstaged\n");expect(await readFile(join(target,"new.txt"),"utf8")).toBe("new child file\n");
    expect(f.git(target,"git diff --name-only")).toBe("project.py");expect(await readFile(join(target,".env"),"utf8")).toBe("SYNTHETIC_SETTING=retained\n");
    expect(f.git(source,"git rev-parse HEAD")).toBe(head);expect(f.git(source,"git branch --show-current")).toBe("parent-branch");expect(await readFile(join(source,".git","index"))).toEqual(index);
    expect(f.git(source,"git for-each-ref refs/cloudroom")).toBe("");expect(await readdir(join(f.root,".cache","cloudroom"))).toEqual([]);
    expect(await landForkCode(f.client(target),{sessionId:"child",transfer:"child_git",code:Promise.resolve(snapshot)})).toContain("already had changes");
    expect(await readFile(join(target,"project.py"),"utf8")).toBe("unstaged\n");
  } finally {await f.cleanup();}
});

it("lands a non-Git snapshot after the initial project copy, pruning stale files while preserving excluded directories and metadata",async()=>{
  const f=await fixture();
  try {
    const source=join(f.root,"parent's files"),target=join(f.root,"child");
    for(const folder of [source,target,join(source,"nested"),join(source,"node_modules"),join(source,".cloudroom"),join(target,"node_modules"),join(target,".cloudroom"),join(target,"replace-file")])await mkdir(folder,{recursive:true});
    await writeFile(join(source,"project.py"),"cloud changes\n");await writeFile(join(source,".env"),"SYNTHETIC_SETTING=copied\n");await writeFile(join(source,"nested","notes.md"),"parent notes\n");await writeFile(join(source,"replace-file"),"was a directory\n");
    await writeFile(join(source,"node_modules","skip.js"),"excluded\n");await writeFile(join(source,".cloudroom","skip"),"excluded\n");await symlink("../outside.txt",join(source,"link.txt"));
    await writeFile(join(target,"stale.txt"),"removed from parent\n");await writeFile(join(target,"project.py"),"old local project\n");await writeFile(join(target,".cloudroom","keep"),"metadata\n");await writeFile(join(target,"node_modules","keep"),"dependencies\n");
    const before=(await readdir(source)).sort();const snapshot=await sourceCode(f.client(source),source,"plain_child");expect(snapshot?.data.subarray(0,2)).toEqual(Buffer.from([0x1f,0x8b]));
    expect(await landForkCode(f.client(target),{sessionId:"child",transfer:"plain_child",code:Promise.resolve(snapshot)})).toBeNull();
    expect((await readdir(target)).sort()).toEqual([".cloudroom",".env","link.txt","nested","node_modules","project.py","replace-file"]);
    expect(await readFile(join(target,"project.py"),"utf8")).toBe("cloud changes\n");expect(await readFile(join(target,".env"),"utf8")).toBe("SYNTHETIC_SETTING=copied\n");expect(await readFile(join(target,"replace-file"),"utf8")).toBe("was a directory\n");
    expect(await readlink(join(target,"link.txt"))).toBe("../outside.txt");expect(await readdir(join(target,"node_modules"))).toEqual(["keep"]);expect(await readdir(join(target,".cloudroom"))).toEqual(["keep"]);
    expect((await readdir(source)).sort()).toEqual(before);expect(await readdir(join(f.root,".cache","cloudroom"))).toEqual([]);
    expect(await sourceCode(f.client(source),join(f.root,"missing"),"missing")).toBeNull();
  } finally {await f.cleanup();}
});

it("never uses or resets an ancestor repository for a nested selected project",async()=>{
  const f=await fixture();
  try {
    f.git(f.root,"git init -q -b unrelated");await writeFile(join(f.root,"outside.txt"),"outside\n");f.git(f.root,"git add outside.txt && git -c user.name=Test -c user.email=test@example.invalid commit -qm outside");const head=f.git(f.root,"git rev-parse HEAD");
    const source=join(f.root,"nested"),target=join(f.root,"nested-child");await mkdir(source);await mkdir(target);await writeFile(join(source,"own.txt"),"own\n");
    const plain=await sourceCode(f.client(source),source,"nested_plain");expect(plain?.data.subarray(0,2)).toEqual(Buffer.from([0x1f,0x8b]));
    f.git(source,"git init -q && git add own.txt && git -c user.name=Test -c user.email=test@example.invalid commit -qm own");
    const snapshot=await sourceCode(f.client(source),source,"nested_git");expect(await landForkCode(f.client(target),{sessionId:"child",transfer:"nested_git",code:Promise.resolve(snapshot)})).toBeNull();
    expect(f.git(target,"git rev-parse --show-toplevel")).toBe(target);expect(f.git(f.root,"git rev-parse HEAD")).toBe(head);expect(f.git(f.root,"git branch --show-current")).toBe("unrelated");expect(await readFile(join(f.root,"outside.txt"),"utf8")).toBe("outside\n");
  } finally {await f.cleanup();}
});

it("writes files-wait state for both workspace IDs and direct Personal paths and never overwrites a finished state in copying-only mode",async()=>{
  const f=await fixture();
  try {
    const workspace=join(f.root,"personal");await mkdir(workspace);const client=f.client(workspace);
    await writeFilesState(client,workspace,"copying");expect(client.workspace).not.toHaveBeenCalled();expect(await readFile(workspace+".cloudroom-files","utf8")).toBe("copying");
    await writeFilesState(client,"workspace-id","ready",true);expect(client.workspace).toHaveBeenCalledWith("workspace-id");expect(await readFile(workspace+".cloudroom-files","utf8")).toBe("ready");
    await writeFilesState(client,workspace,"failed: old copy",true);expect(await readFile(workspace+".cloudroom-files","utf8")).toBe("ready");
    await writeFilesState(client,workspace,"failed: current copy");expect(await readFile(workspace+".cloudroom-files","utf8")).toBe("failed: current copy");
  } finally {await f.cleanup();}
});
