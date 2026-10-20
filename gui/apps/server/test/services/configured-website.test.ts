import { afterEach, expect, it, vi } from "vitest";
import {
  configuredWebsite,
  trustedWebsite,
  HOSTED_WEBSITE,
} from "../../src/services/cloudroom/commands.js";
afterEach(() => vi.unstubAllEnvs());
it("starts fresh SegmentDock sign-in on SegmentDock while preserving explicitly saved legacy website trust", () => {
  vi.stubEnv("CLOUDROOM_WEBSITE_URL", "");
  expect(configuredWebsite()).toBe("https://segmentdock.com");
  expect(trustedWebsite("https://segmentdock.com")).toBe(true);
  expect(trustedWebsite(HOSTED_WEBSITE)).toBe(true);
  expect(trustedWebsite("https://evil.invalid")).toBe(false);
});
it("keeps configured self-hosted sign-in addresses and rejects unsafe defaults", () => {
  vi.stubEnv("CLOUDROOM_WEBSITE_URL", "https://owned.example/");
  expect(configuredWebsite()).toBe("https://owned.example");
  vi.stubEnv("CLOUDROOM_WEBSITE_URL", "http://evil.invalid");
  expect(() => configuredWebsite()).toThrow();
});
