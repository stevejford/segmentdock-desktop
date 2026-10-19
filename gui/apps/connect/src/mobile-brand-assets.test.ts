import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { MOBILE_BRAND_ASSETS, MOBILE_BRAND_ICONS, mobileBrandAsset } from "./mobile-brand-assets.js";
import { codePage, offlinePage } from "./pages.js";

const expected = {
  "/icon-192.png": [192, "8b4ec899bc6546578659cfb47b559435ad696598d8eb4309434d8e3038cd6781"],
  "/icon-512.png": [512, "e49e9757a2a1eb841d2a1acd7a2fff81fa1584d674277673fec8c59e072f509f"],
  "/icon-192-maskable.png": [192, "00b3396da5bb4c2ad925f7ea492032f26ed7050ffe420a5a2fc6b0477eb4f009"],
  "/icon-512-maskable.png": [512, "36e87216606c4b8f8d0c22c5809a2cf9f28ab82b40cc56689490f606f424fca1"],
  "/icon-monochrome-192.png": [192, "ad2e6c248fabb417cf06af0131d29423014235e9912424e9528f9fa00a1924e2"],
  "/icon-monochrome-512.png": [512, "ac3717a4ce8daa69eaaf9bdc23fe73fd9901591e05ec080591525747e7ed7b20"],
  "/apple-touch-icon.png": [180, "c7950cea8c478b160a047e5a03ec0cd1d7f6fcee7ac5a419ba9935375c2aa427"],
} as const;

describe("owned mobile branding assets", () => {
  it.each(Object.entries(expected))("serves approved mascot bytes and dimensions for %s", async (path, [size, hash]) => {
    const url = new URL(`https://registered.example${path}?v=segmentdock-four-v2`);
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
      expect(url.search).toBe("?v=segmentdock-four-v2");
      expect(Object.hasOwn(MOBILE_BRAND_ASSETS, url.pathname)).toBe(true);
    }
    for (const path of ["/icon-192.png?v=room", "/icon-192.png", "/api/private?v=segmentdock-four-v2", "/icon-arbitrary.png?v=segmentdock-four-v2"]) {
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
      expect(page).toContain("#F6821F");
      expect(page).toContain('https://segmentdock.com/brand/icon-192.png?v=segmentdock-four-v2');
      expect(page).toContain("https://segmentdock.com");
      expect(page).not.toContain("#bfff00");
    }
    expect(fallback).toContain('http-equiv="refresh" content="10"');
  });
});
