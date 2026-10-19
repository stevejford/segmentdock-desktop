import { describe, expect, it } from "vitest";
import { runtimeArchives } from "../scripts/prepare-runtimes.mjs";

describe("native macOS bundled runtimes", () => {
  it("selects pinned Intel runtimes and keeps corresponding license/source archives", () => {
    const archives = runtimeArchives("darwin", "x64");
    expect(archives.slice(0, 3)).toEqual([
      ["python.tar.gz", expect.stringContaining("x86_64-apple-darwin-install_only_stripped.tar.gz"), "6bab7fa97d4f2ddba86da0e05acff66c53b5edaca1df8edcf00ddca785a9c59b"],
      ["python-full.tar.zst", expect.stringContaining("x86_64-apple-darwin-pgo+lto-full.tar.zst"), "9be14730abd1e9fa0a2b3b96e74bb271a08484063225357076bd5134773ca78a"],
      ["git.tar.gz", expect.stringContaining("macOS-x64.tar.gz"), "ae6686718aa34f4140424db16b92a47dcffd6d1f312eb8b5f3b267f7404e2680"],
    ]);
    expect(archives.slice(3)).toEqual(runtimeArchives("darwin", "arm64").slice(3));
    expect(archives.slice(3).map(([name]) => name)).toEqual(["git-source.tar.gz", "git-build-source.tar.gz"]);
  });

  it("preserves the original Apple Silicon archive checksums", () => {
    const archives = runtimeArchives("darwin", "arm64");
    expect(archives.slice(0, 3).map(([, , checksum]) => checksum)).toEqual([
      "55bc1a5edbc8ac4da0081f4f5731ed2d1ed10c57cb37a820b2a0dbc7cad742e9",
      "0750a735a09181ce203fb357df7221eab78d8ff4372d5cb6d58a2053765befdb",
      "f9dc64635a5b62fbd7ad95db73268bbb8912255ac516d65d37bf7af22fcb8ffe",
    ]);
    expect(archives[0][1]).toContain("aarch64-apple-darwin");
    expect(archives[2][1]).toContain("macOS-arm64");
  });

  it.each([
    ["linux", "x64", "x64"], ["darwin", "ia32", "ia32"],
    ["darwin", "x64", "arm64"], ["darwin", "arm64", "x64"],
    ["darwin", "x64", "universal"],
  ])("rejects incompatible host/target %s %s %s before preparing files", (platform, host, target) => {
    expect(() => runtimeArchives(platform, host, target)).toThrow(/macOS build host|same-architecture build host/);
  });
});
