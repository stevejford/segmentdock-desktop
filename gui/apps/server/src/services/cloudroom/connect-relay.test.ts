import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AppDeps } from "../../types.js";

const fixture = vi.hoisted(() => ({
  website: "https://segmentdock.example",
  account: { website: "https://segmentdock.example", userId: "fixture-owner", token: "fixture-grant" } as { website: string; userId: string; token: string } | null,
  secret: vi.fn(async () => "fixture-install"),
}));

vi.mock("./commands.js", () => ({
  HOSTED_WEBSITE: "https://www.cloudroom.dev",
  configuredWebsite: () => fixture.website,
  cloudroom: () => ({ sandboxes: { account: async () => fixture.account } }),
}));
vi.mock("@cloudroom/secret-storage", () => ({ readOrCreateSecretFile: fixture.secret }));

import { registerConnect } from "./connect-relay.js";

const deps = { config: { dataDir: "/fixture-unused" } } as AppDeps;
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fixture.website = "https://segmentdock.example";
  fixture.account = { website: fixture.website, userId: "fixture-owner", token: "fixture-grant" };
  fixture.secret.mockClear();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(Response.json({ handle: "fixture", credential: "a".repeat(64), serverUrl: "https://fixture.relay.example" }));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("CLOUDROOM_CONNECT_URL", undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.each([undefined, "", " ", "https://cloudroom.run", "https://cloudroom.run/", "https://cloudroom.run.", "https://node.cloudroom.run"])(
  "never sends a self-hosted website grant to the hosted default or explicit upstream relay (%s)",
  async (relay) => {
    vi.stubEnv("CLOUDROOM_CONNECT_URL", relay);
    await expect(registerConnect(deps)).rejects.toMatchObject({ status: 503 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(fixture.secret).not.toHaveBeenCalled();
  },
);

it.each([
  "http://relay.example", "https://user:pass@relay.example", "https://relay.example/path",
  "https://relay.example?route=other", "https://relay.example#other", "https://relay.example?",
  "https://relay.example#", "file:///tmp/relay", "not a url", "https://relay.example//",
])("rejects a malformed or non-origin relay before secret access or fetch (%s)", async (relay) => {
  vi.stubEnv("CLOUDROOM_CONNECT_URL", relay);
  await expect(registerConnect(deps)).rejects.toMatchObject({ status: 503, body: { code: "connect_configuration_invalid" } });
  expect(fetchMock).not.toHaveBeenCalled();
  expect(fixture.secret).not.toHaveBeenCalled();
});

it("rejects a saved grant from another website even when a custom relay is configured", async () => {
  fixture.account!.website = "https://www.cloudroom.dev";
  vi.stubEnv("CLOUDROOM_CONNECT_URL", "https://relay.segmentdock.example");
  await expect(registerConnect(deps)).rejects.toMatchObject({ status: 503, body: { code: "connect_website_mismatch" } });
  expect(fetchMock).not.toHaveBeenCalled();
  expect(fixture.secret).not.toHaveBeenCalled();
});

it.each(["https://relay.segmentdock.example", "https://relay.segmentdock.example/", "http://127.0.0.1:3000", "http://localhost:3000", "http://[::1]:3000"])(
  "registers only at the explicitly configured custom relay (%s)",
  async (relay) => {
    vi.stubEnv("CLOUDROOM_CONNECT_URL", relay);
    await expect(registerConnect(deps)).resolves.toMatchObject({ handle: "fixture", accountId: "fixture-owner" });
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`${new URL(relay).origin}/api/register`, expect.objectContaining({
      method: "POST", redirect: "error", headers: { "Content-Type": "application/json", Authorization: `Basic ${Buffer.from("fixture-owner:fixture-grant").toString("base64")}` }, body: JSON.stringify({ installId: "fixture-install" }),
    }));
  },
);

it("preserves the original hosted website and default relay registration", async () => {
  fixture.website = "https://www.cloudroom.dev";
  fixture.account!.website = fixture.website;
  await expect(registerConnect(deps)).resolves.toMatchObject({ accountId: "fixture-owner" });
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith("https://cloudroom.run/api/register", expect.objectContaining({ redirect: "error" }));
});

it("does not read secrets or send a registration when signed out", async () => {
  fixture.account = null;
  await expect(registerConnect(deps)).rejects.toMatchObject({ status: 409, body: { code: "cloudroom_signed_out" } });
  expect(fetchMock).not.toHaveBeenCalled();
  expect(fixture.secret).not.toHaveBeenCalled();
});
