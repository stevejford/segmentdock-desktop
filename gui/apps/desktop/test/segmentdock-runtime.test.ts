import { expect, it, vi } from "vitest";
import {
  applySegmentDockChromium,
  applySegmentDockRuntime,
} from "../src/segmentdock-runtime.js";

it("uses SegmentDock services and a separate profile on a clean install", () => {
  const env: NodeJS.ProcessEnv = {};
  applySegmentDockRuntime(env, "/Users/tester");
  expect(env).toEqual({
    CLOUDROOM_WEBSITE_URL: "https://segmentdock.com",
    CLOUDROOM_CONNECT_URL: "https://www.segmentdock.com",
    BB_DESKTOP_AUTO_UPDATE: "0",
    BB_DATA_DIR: "/Users/tester/.segmentdock",
  });
});
it("preserves explicitly configured services and an existing profile", () => {
  const env = {
    CLOUDROOM_WEBSITE_URL: "https://custom.example",
    CLOUDROOM_CONNECT_URL: "https://relay.example",
    BB_DESKTOP_AUTO_UPDATE: "0",
    BB_DATA_DIR: "/existing/profile",
  };
  const before = { ...env };
  applySegmentDockRuntime(env, "/Users/tester");
  expect(env).toEqual(before);
});

it("uses X11 capture on Linux while preserving an explicit platform selection", () => {
  const appendSwitch = vi.fn();
  const hasSwitch = vi.fn().mockReturnValue(false);
  applySegmentDockChromium({
    platform: "linux",
    env: { DISPLAY: ":0", WAYLAND_DISPLAY: "wayland-1" },
    commandLine: { appendSwitch, hasSwitch },
  });
  expect(appendSwitch).toHaveBeenCalledWith("ozone-platform", "x11");
  appendSwitch.mockClear();
  hasSwitch.mockReturnValue(true);
  applySegmentDockChromium({
    platform: "linux",
    env: { DISPLAY: ":0" },
    commandLine: { appendSwitch, hasSwitch },
  });
  expect(appendSwitch).not.toHaveBeenCalled();
  hasSwitch.mockReturnValue(false);
  applySegmentDockChromium({
    platform: "linux",
    env: {},
    commandLine: { appendSwitch, hasSwitch },
  });
  applySegmentDockChromium({
    platform: "darwin",
    env: { DISPLAY: ":0" },
    commandLine: { appendSwitch, hasSwitch },
  });
  expect(appendSwitch).not.toHaveBeenCalled();
});
