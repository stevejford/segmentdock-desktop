import { readOrCreateSecretFile } from "@cloudroom/secret-storage";
import { z } from "zod";
import type { AppDeps } from "../../types.js";
import { ApiError } from "../../errors.js";
import { cloudroom, configuredWebsite, HOSTED_WEBSITE } from "./commands.js";

const HOSTED_RELAY = "https://cloudroom.run";
const registration = z.object({ handle: z.string().regex(/^[a-z0-9]{1,63}$/), credential: z.string().regex(/^[a-f0-9]{64}$/), serverUrl: z.string().url() });

function relayOrigin(value: string): URL {
  const canonical = value.trim().replace(/\/$/, "");
  const url = URL.canParse(canonical) ? new URL(canonical) : null;
  const loopback = url?.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) && Boolean(url.port);
  if (!url || url.origin !== canonical || (url.protocol !== "https:" && !loopback))
    throw new ApiError(503, "connect_configuration_invalid", "Cloudroom Connect requires an HTTPS origin, or a loopback HTTP origin with a port.");
  return url;
}

function relayForWebsite(website: string): string {
  const paired = relayOrigin(website).origin;
  if (paired !== configuredWebsite())
    throw new ApiError(503, "connect_website_mismatch", "Cloudroom Connect requires the paired website to match this app's configured website.");
  const configured = process.env.CLOUDROOM_CONNECT_URL;
  if (paired !== HOSTED_WEBSITE && !configured?.trim())
    throw new ApiError(503, "connect_configuration_required", "Set CLOUDROOM_CONNECT_URL to your own relay before using Cloudroom Connect with this website.");
  const relay = relayOrigin(configured ?? HOSTED_RELAY);
  const hostname = relay.hostname.replace(/\.$/, "");
  if (paired !== HOSTED_WEBSITE && (hostname === "cloudroom.run" || hostname.endsWith(".cloudroom.run")))
    throw new ApiError(503, "connect_configuration_invalid", "This website's sign-in cannot be sent to the hosted Cloudroom Connect relay.");
  return relay.origin;
}

/** The signed-in account. The Connect plugin registers this Mac again when it changes. */
export async function connectAccount(deps: AppDeps): Promise<{ accountId: string | null }> {
  return { accountId: (await cloudroom(deps).sandboxes.account())?.userId ?? null };
}

/** Registers this Mac with Cloudroom Connect on cloudroom.run (ADR 0184). The relay confirms the sign-in with the website. */
export async function registerConnect(deps: AppDeps) {
  const account = await cloudroom(deps).sandboxes.account();
  if (!account) throw new ApiError(409, "cloudroom_signed_out", "Sign in to Cloudroom to use it on your phone.");
  const relay = relayForWebsite(account.website);
  const installId = await readOrCreateSecretFile({ bytes: 16, dataDir: deps.config.dataDir, encoding: "hex", fileName: "telemetry-id" });
  const response = await fetch(`${relay}/api/register`, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
    headers: { "Content-Type": "application/json", Authorization: `Basic ${Buffer.from(`${account.userId}:${account.token}`).toString("base64")}` },
    body: JSON.stringify({ installId }),
  }).catch((error: unknown) => { throw new ApiError(503, "connect_unreachable", `Cloudroom Connect could not be reached: ${error instanceof Error ? error.message : String(error)}`); });
  const body = await response.json().catch(() => ({})) as { error?: unknown };
  if (!response.ok) throw new ApiError(response.status === 401 ? 401 : 503, "connect_register_failed", typeof body.error === "string" ? body.error : `Cloudroom Connect returned HTTP ${response.status}.`);
  return { ...registration.parse(body), accountId: account.userId };
}
