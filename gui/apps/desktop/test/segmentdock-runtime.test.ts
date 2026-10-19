import { expect, it } from "vitest";
import { applySegmentDockRuntime } from "../src/segmentdock-runtime.js";

it("uses SegmentDock services and a separate profile on a clean install", () => {
  const env: NodeJS.ProcessEnv = {};
  applySegmentDockRuntime(env, "/Users/tester");
  expect(env).toEqual({ CLOUDROOM_WEBSITE_URL: "https://segmentdock.com", CLOUDROOM_CONNECT_URL: "https://www.segmentdock.com", BB_DESKTOP_AUTO_UPDATE: "0", BB_DATA_DIR: "/Users/tester/.segmentdock" });
});
it("preserves explicitly configured services and an existing profile", () => {
  const env = { CLOUDROOM_WEBSITE_URL: "https://custom.example", CLOUDROOM_CONNECT_URL: "https://relay.example", BB_DESKTOP_AUTO_UPDATE: "0", BB_DATA_DIR: "/existing/profile" };
  const before = { ...env };
  applySegmentDockRuntime(env, "/Users/tester");
  expect(env).toEqual(before);
});
