import { spawn } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { build } from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const { values } = parseArgs({
  options: { platform: { type: "string", default: "x11" } },
});
if (
  process.platform !== "linux" ||
  !["x11", "wayland"].includes(values.platform)
)
  throw new Error(
    "This smoke requires Linux and --platform=x11 or --platform=wayland",
  );
const artifacts = await mkdtemp(join(tmpdir(), "segmentdock-browser-capture-"));
const fixture = join(artifacts, "fixture.cjs");
await build({
  entryPoints: [join(root, "test/fixtures/browser-wayland-smoke.ts")],
  outfile: fixture,
  bundle: true,
  platform: "node",
  format: "cjs",
  conditions: ["source"],
  external: ["electron"],
  legalComments: "none",
});
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(
  require("electron"),
  [`--ozone-platform=${values.platform}`, fixture, artifacts],
  { env, stdio: ["ignore", "pipe", "pipe"] },
);
const output = [];
child.stdout.on("data", (chunk) => output.push(chunk));
child.stderr.on("data", (chunk) => output.push(chunk));
const timeout = setTimeout(() => child.kill("SIGKILL"), 60_000);
const code = await new Promise((resolveExit, reject) => {
  child.once("error", reject);
  child.once("exit", resolveExit);
}).finally(() => clearTimeout(timeout));
await writeFile(join(artifacts, "electron.log"), Buffer.concat(output), {
  mode: 0o600,
});
const result = Buffer.concat(output)
  .toString()
  .split("\n")
  .find((line) => line.startsWith('{"passed":true'));
console.log(`Capture smoke artifacts: ${artifacts}`);
if (code !== 0 || result === undefined)
  throw new Error(`Capture smoke failed (${code}); inspect electron.log`);
console.log(result);
