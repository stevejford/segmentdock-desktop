import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { jwtClaims } from "./tokens.js";

export const codexListSchema = z.object({
  signedIn: z.boolean(),
  automatic: z.boolean().default(false),
  accounts: z.array(
    z.object({
      id: z.string(),
      name: z.string().nullable(),
      email: z.string().nullable(),
      plan: z.string().nullable(),
      inUse: z.boolean(),
      resetCredits: z
        .object({
          availableCount: z.number(),
          credits: z
            .array(
              z.object({
                resetType: z.enum(["codexRateLimits", "unknown"]),
                status: z.enum([
                  "available",
                  "redeeming",
                  "redeemed",
                  "unknown",
                ]),
                grantedAt: z.number(),
                expiresAt: z.number().nullable(),
                isSupportedByPlan: z.boolean(),
              }),
            )
            .nullable(),
        })
        .nullable()
        .optional(),
      error: z.string().nullable(),
      windows: z.array(
        z.object({
          label: z.string(),
          usedPercent: z.number(),
          resetsAt: z.number().nullable(),
        }),
      ),
    }),
  ),
});
export const codexStartSchema = z.object({
  sessionId: z.string(),
  verificationUri: z.string(),
  userCode: z.string(),
  expiresAt: z.number(),
});
export const codexPollSchema = z.object({
  status: z.enum(["pending", "complete", "error"]),
  message: z.string().nullable(),
});

export async function localCodexIdentity(): Promise<{
  email: string | null;
  plan: string | null;
}> {
  try {
    const home =
      process.env.CODEX_HOME?.trim() || path.join(os.homedir(), ".codex");
    const auth = JSON.parse(
      await fs.readFile(path.join(home, "auth.json"), "utf8"),
    ) as { tokens?: { id_token?: string; access_token?: string } };
    const claims = jwtClaims(auth.tokens?.id_token);
    const profile = claims["https://api.openai.com/profile"] as
      | { email?: unknown }
      | undefined;
    const email = claims.email ?? profile?.email;
    const access = jwtClaims(auth.tokens?.access_token);
    const subscription =
      access["https://api.openai.com/auth"] ??
      claims["https://api.openai.com/auth"];
    const plan =
      typeof subscription === "object" && subscription !== null
        ? (subscription as Record<string, unknown>).chatgpt_plan_type
        : null;
    return {
      email: typeof email === "string" && email ? email : null,
      plan: typeof plan === "string" && plan ? plan : null,
    };
  } catch {
    return { email: null, plan: null };
  }
}
