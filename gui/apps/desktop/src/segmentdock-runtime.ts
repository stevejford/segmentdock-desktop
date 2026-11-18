import { join } from "node:path";

export function applySegmentDockRuntime(
  env: NodeJS.ProcessEnv,
  home: string,
): void {
  env.CLOUDROOM_WEBSITE_URL ??= "https://segmentdock.com";
  env.CLOUDROOM_CONNECT_URL ??= "https://www.segmentdock.com";
  env.BB_DESKTOP_AUTO_UPDATE ??= "0";
  env.BB_DATA_DIR ??= join(home, ".segmentdock");
}

export function applySegmentDockChromium(args: {
  commandLine: {
    hasSwitch(name: string): boolean;
    appendSwitch(name: string, value: string): void;
  };
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
}): void {
  if (
    args.platform === "linux" &&
    args.env.DISPLAY &&
    !args.commandLine.hasSwitch("ozone-platform")
  )
    args.commandLine.appendSwitch("ozone-platform", "x11");
}
