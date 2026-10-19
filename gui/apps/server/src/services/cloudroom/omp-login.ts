import { constants, existsSync } from "node:fs";
import { open } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import Database from "better-sqlite3";
import { z } from "zod";

const LIMIT = 64 * 1024;
const rowSchema = z.object({
  id: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  provider: z.string().min(1).max(128),
  credential_type: z.enum(["api_key", "oauth"]),
  data: z.string().max(LIMIT),
  identity_key: z.string().max(1024).nullable(),
});

function profileName(value: string | undefined): string | null {
  const name = value?.trim();
  if (!name || name === "default") return null;
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(name) || name.endsWith(".") || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(name)) throw new Error("OMP's selected profile is invalid.");
  return name;
}

export function ompLoginPaths(home = homedir(), env: NodeJS.ProcessEnv = process.env) {
  const named = profileName(env.OMP_PROFILE !== undefined ? env.OMP_PROFILE : env.PI_PROFILE);
  const root = join(home, env.PI_CONFIG_DIR || ".omp");
  const defaultAgent = named ? join(root, "profiles", named, "agent") : join(root, "agent");
  let previousProfile: string | null = null;
  try { previousProfile = profileName(env.PI_PROFILE); } catch {}
  const staleProfileOverride = previousProfile
    && env.PI_CODING_AGENT_DIR === join(root, "profiles", previousProfile, "agent");
  const agent = named || !env.PI_CODING_AGENT_DIR || staleProfileOverride ? defaultAgent : resolve(env.PI_CODING_AGENT_DIR);
  const xdg = env.XDG_DATA_HOME ? join(env.XDG_DATA_HOME, "omp", ...(named ? ["profiles", named] : [])) : null;
  const data = agent === defaultAgent && xdg && existsSync(xdg) ? xdg : agent;
  return { agent, database: join(data, "agent.db") };
}

async function optionalText(path: string): Promise<string | undefined> {
  let file;
  try { file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > LIMIT) throw new Error("Invalid OMP configuration file.");
    const data = Buffer.alloc(LIMIT + 1);
    let length = 0;
    while (length < data.length) {
      const { bytesRead } = await file.read(data, length, data.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length > LIMIT) throw new Error("OMP configuration is too large to copy to Cloud.");
    return new TextDecoder("utf-8", { fatal: true }).decode(data.subarray(0, length));
  } finally { await file.close(); }
}

export async function macOmpLogin(home = homedir(), env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  try {
    const paths = ompLoginPaths(home, env);
    if (!existsSync(paths.database)) return null;
    const db = new Database(paths.database, { readonly: true, fileMustExist: true, timeout: 1000 });
    let credentials;
    try {
      db.pragma("query_only = ON");
      const rows = db.prepare("SELECT id, provider, credential_type, data, identity_key FROM auth_credentials WHERE disabled_cause IS NULL ORDER BY id LIMIT 129").all();
      if (rows.length > 128) throw new Error("Too many OMP credentials.");
      credentials = rows.map(raw => {
        const row = rowSchema.parse(raw);
        const data = z.record(z.string(), z.unknown()).parse(JSON.parse(row.data));
        if (row.credential_type === "api_key" && (typeof data.key !== "string" || !data.key.trim())) throw new Error("Invalid OMP API key.");
        return { id: row.id, provider: row.provider, credentialType: row.credential_type, data, identityKey: row.identity_key };
      });
    } finally { db.close(); }
    if (!credentials.length) return null;
    const configYml = await optionalText(join(paths.agent, "config.yml")) ?? await optionalText(join(paths.agent, "config.yaml"));
    const modelsYml = await optionalText(join(paths.agent, "models.yml"));
    const value = JSON.stringify({ version: 1, credentials, ...(configYml === undefined ? {} : { configYml }), ...(modelsYml === undefined ? {} : { modelsYml }) });
    if (Buffer.byteLength(value) > LIMIT) throw new Error("OMP login is too large.");
    return value;
  } catch {
    throw new Error("OMP's enabled credentials or configuration could not be copied safely to Cloud.");
  }
}
