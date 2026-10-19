import { describe, expect, it } from "vitest";
import { mobileManifest } from "./worker.js";

describe("SegmentDock mobile manifest", () => {
  it("brands installation while preserving launch, icons and scope", async () => {
    const source = { name: "Cloudroom mobile app", short_name: "Cloudroom", start_url: "/", scope: "/", icons: [{ src: "/icon-192.png" }] };
    const response = await mobileManifest(Response.json(source, { headers: { etag: '"old"', "content-length": "123" } }));
    expect(await response.json()).toEqual({ ...source, name: "SegmentDock", short_name: "SegmentDock" });
    expect(response.headers.get("etag")).toBeNull();
    expect(response.headers.get("content-length")).toBeNull();
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
  it("preserves authentication failures and non-manifest responses", async () => {
    const denied = new Response("Sign in required", { status: 401 });
    expect(await mobileManifest(denied)).toBe(denied);
    const offline = new Response("<html>offline</html>");
    expect(await mobileManifest(offline)).toBe(offline);
  });
});
