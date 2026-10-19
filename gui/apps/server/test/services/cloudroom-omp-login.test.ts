import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, expect, it } from "vitest";
import { macOmpLogin, ompLoginPaths } from "../../src/services/cloudroom/omp-login.js";

const homes: string[] = [];
afterEach(async () => { for (const home of homes.splice(0)) await rm(home, { recursive: true, force: true }); });
async function fixture(env: NodeJS.ProcessEnv = {}) {
  const home = await mkdtemp(join(tmpdir(), "cloudroom-omp-login-")); homes.push(home);
  const paths = ompLoginPaths(home, env);
  await mkdir(dirname(paths.database), { recursive: true });
  await mkdir(paths.agent, { recursive: true });
  const db = new Database(paths.database);
  db.exec("CREATE TABLE auth_credentials (id INTEGER PRIMARY KEY, provider TEXT, credential_type TEXT, data TEXT, identity_key TEXT, disabled_cause TEXT)");
  const insert = (id: number, type = "api_key", data: unknown = { key: "synthetic-only" }, disabled: string | null = null) => db.prepare("INSERT INTO auth_credentials VALUES (?, ?, ?, ?, ?, ?)").run(id, "test-provider", type, JSON.stringify(data), type === "oauth" ? "synthetic-identity" : null, disabled);
  return { home, paths, db, insert };
}

it("exports only enabled rows and selected config without altering the native database", async () => {
  const f = await fixture();
  const oauth = { access: "synthetic-access", refresh: "synthetic-refresh", expires: 123, custom: { retained: true } };
  f.insert(9, "oauth", oauth); f.insert(2); f.insert(1, "api_key", { key: "disabled-synthetic" }, "disabled"); f.db.close();
  await writeFile(join(f.paths.agent, "config.yml"), "model: test-provider/model\n");
  await writeFile(join(f.paths.agent, "models.yml"), "providers: {}\n");
  const before = await readFile(f.paths.database);
  expect(JSON.parse((await macOmpLogin(f.home, {}))!)).toEqual({ version: 1, credentials: [
    { id: 2, provider: "test-provider", credentialType: "api_key", data: { key: "synthetic-only" }, identityKey: null },
    { id: 9, provider: "test-provider", credentialType: "oauth", data: oauth, identityKey: "synthetic-identity" },
  ], configYml: "model: test-provider/model\n", modelsYml: "providers: {}\n" });
  expect(await readFile(f.paths.database)).toEqual(before);
});

it("resolves named profiles ahead of agent overrides and uses existing XDG data roots", async () => {
  const f = await fixture({ OMP_PROFILE: "work", PI_CODING_AGENT_DIR: "/ignored" }); f.insert(1); f.db.close();
  expect(f.paths.agent).toBe(join(f.home, ".omp/profiles/work/agent"));
  const xdg = join(f.home, "xdg"); const target = join(xdg, "omp/profiles/work");
  await mkdir(target, { recursive: true });
  await writeFile(join(target, "agent.db"), await readFile(f.paths.database));
  expect(ompLoginPaths(f.home, { OMP_PROFILE: "work", XDG_DATA_HOME: xdg }).database).toBe(join(target, "agent.db"));
  expect(JSON.parse((await macOmpLogin(f.home, { OMP_PROFILE: "work", XDG_DATA_HOME: xdg }))!).credentials).toHaveLength(1);
  expect(ompLoginPaths(f.home, { PI_PROFILE: "fallback" }).agent).toBe(join(f.home, ".omp/profiles/fallback/agent"));
  expect(ompLoginPaths(f.home, { OMP_PROFILE: "default", PI_PROFILE: "fallback", PI_CODING_AGENT_DIR: target }).agent).toBe(target);
  expect(ompLoginPaths(f.home, { OMP_PROFILE: "default", PI_PROFILE: "fallback", PI_CODING_AGENT_DIR: join(f.home, ".omp/profiles/fallback/agent") }).agent).toBe(join(f.home, ".omp/agent"));
});

it("does not call config-only or disabled credentials connected", async () => {
  const f = await fixture(); f.insert(1, "api_key", { key: "disabled" }, "disabled"); f.db.close();
  await writeFile(join(f.paths.agent, "config.yml"), "model: configured\n");
  expect(await macOmpLogin(f.home, {})).toBeNull();
  expect(await macOmpLogin(join(f.home, "missing"), {})).toBeNull();
});

it.each(["malformed", "oversized", "too-many"])("rejects %s exports with a non-secret error", async (kind) => {
  const f = await fixture();
  if (kind === "malformed") f.insert(1, "oauth", ["secret-canary"]);
  else if (kind === "oversized") f.insert(1, "api_key", { key: "secret-canary".repeat(6000) });
  else for (let id = 0; id < 129; id++) f.insert(id);
  f.db.close();
  await expect(macOmpLogin(f.home, {})).rejects.toThrow("could not be copied safely");
});
