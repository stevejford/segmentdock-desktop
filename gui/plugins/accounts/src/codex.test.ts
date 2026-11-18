import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { localCodexIdentity } from "./codex.js";

const token = (claims: object) =>
  `header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`;

it("reports provider identity and refreshed access-token plan independently of workspace login", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "codex-identity-"));
  const previous = process.env.CODEX_HOME;
  process.env.CODEX_HOME = directory;
  try {
    await writeFile(
      path.join(directory, "auth.json"),
      JSON.stringify({
        tokens: {
          id_token: token({
            email: "provider@example.com",
            "https://api.openai.com/auth": { chatgpt_plan_type: "free" },
          }),
          access_token: token({
            "https://api.openai.com/auth": { chatgpt_plan_type: "pro" },
          }),
        },
      }),
    );
    expect(await localCodexIdentity()).toEqual({
      email: "provider@example.com",
      plan: "pro",
    });
    await writeFile(path.join(directory, "auth.json"), "invalid");
    expect(await localCodexIdentity()).toEqual({ email: null, plan: null });
  } finally {
    if (previous === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = previous;
    await rm(directory, { recursive: true, force: true });
  }
});
