import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";

const [directory, arch] = process.argv.slice(2);
assert(["x64", "arm64"].includes(arch));
const app = join(directory, arch === "arm64" ? "mac-arm64" : "mac", "SegmentDock.app");
const plist = join(app, "Contents/Info.plist");
const field = key => execFileSync("plutil", ["-extract", key, "raw", "-o", "-", plist], { encoding: "utf8" }).trim();
assert.equal(field("CFBundleIdentifier"), "com.segmentdock.desktop.test");
assert.equal(field("CFBundleDisplayName"), "SegmentDock");
assert.equal(field("LSMinimumSystemVersion"), "13.0.0");
const binary = join(app, "Contents/MacOS/SegmentDock");
assert.equal(execFileSync("lipo", ["-archs", binary], { encoding: "utf8" }).trim(), arch === "x64" ? "x86_64" : "arm64");
execFileSync("codesign", ["--verify", "--deep", "--strict", app], { stdio: "inherit" });
const files = [];
for (const name of await readdir(directory)) {
  if (!name.endsWith(".dmg") && !name.endsWith(".zip")) continue;
  assert(name.startsWith("SegmentDock-") && name.includes(arch));
  const bytes = await readFile(join(directory, name));
  files.push({ name, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
}
assert.equal(files.length, 2);
await writeFile(join(directory, `segmentdock-release-${arch}.json`), JSON.stringify({ sourceCommit: process.env.GITHUB_SHA, arch, minimumMacOS: "13.0.0", signing: "ad-hoc, not Apple-notarized", files }, null, 2));
console.log(JSON.stringify({ verified: true, arch, files: files.map(file => file.name) }));
