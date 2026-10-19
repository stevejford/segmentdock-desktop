import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { MOBILE_BRAND_ASSETS, MOBILE_BRAND_ICONS, mobileBrandAsset } from "./mobile-brand-assets.js";
import { codePage, offlinePage } from "./pages.js";

const expected = {
  "/icon-192.png": [192, "cd701989d2286ccae5f0ab2e9f5a49d27e4a682828a859d35cd64a81a36f6200"],
  "/icon-512.png": [512, "ece460b8bd1fa0a17a45e097ead28d53caef8d93bb3c6bda8afb0b39e50db99e"],
  "/icon-192-maskable.png": [192, "428331daacd29dbe010258323ef865fab3ce954f4ca243b6c334fd861fb7b271"],
  "/icon-512-maskable.png": [512, "9fec69c1cbdc33d1b2b3782c62527396f27ebc77198b7477d5492fcb68e3de5d"],
  "/icon-monochrome-192.png": [192, "ad2e6c248fabb417cf06af0131d29423014235e9912424e9528f9fa00a1924e2"],
  "/icon-monochrome-512.png": [512, "ac3717a4ce8daa69eaaf9bdc23fe73fd9901591e05ec080591525747e7ed7b20"],
  "/apple-touch-icon.png": [180, "1f47ad779d3506362016bc3e6a237ba9fff350cd4b82277c3949759b0dc95711"],
} as const;

describe("owned mobile branding assets", () => {
  it.each(Object.entries(expected))("serves approved mascot bytes and dimensions for %s", async (path, [size, hash]) => {
    const url = new URL(`https://registered.example${path}?v=segmentdock-four-v1`);
    const response = mobileBrandAsset(new Request(url), url)!;
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(bytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([size, size]);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(hash);
    expect(response.headers.get("content-length")).toBe(String(bytes.length));
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });
  it("keeps one stable version across manifest icons and never constructs arbitrary paths", () => {
    expect(MOBILE_BRAND_ICONS).toHaveLength(6);
    for (const icon of MOBILE_BRAND_ICONS) {
      const url = new URL(icon.src, "https://registered.example");
      expect(url.search).toBe("?v=segmentdock-four-v1");
      expect(Object.hasOwn(MOBILE_BRAND_ASSETS, url.pathname)).toBe(true);
    }
    for (const path of ["/icon-192.png?v=room", "/icon-192.png", "/api/private?v=segmentdock-four-v1", "/icon-arbitrary.png?v=segmentdock-four-v1"]) {
      const url = new URL(path, "https://registered.example");
      expect(mobileBrandAsset(new Request(url), url)).toBeNull();
    }
  });
  it("brands pairing and offline pages without changing their form, refresh or status", async () => {
    const paired = codePage("/__pair"), offline = offlinePage(null);
    expect(paired.status).toBe(401);
    expect(offline.status).toBe(503);
    const html = await paired.text(), fallback = await offline.text();
    expect(html).toContain('action="/__pair"');
    for (const page of [html, fallback]) {
      expect(page).toContain("#00D4F5");
      expect(page).toContain('https://segmentdock.com/brand/icon-192.png?v=segmentdock-four-v1');
      expect(page).toContain("https://segmentdock.com");
      expect(page).not.toContain("#bfff00");
    }
    expect(fallback).toContain('http-equiv="refresh" content="10"');
  });
});
