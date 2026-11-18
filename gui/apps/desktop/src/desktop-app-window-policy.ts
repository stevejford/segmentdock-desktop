const EXTERNALLY_OPENABLE_SCHEME = /^(https?|mailto):/iu;

export function isHttpOrigin(origin: string | null | undefined): boolean {
  return (
    origin !== null &&
    origin !== undefined &&
    (origin.startsWith("http://") || origin.startsWith("https://"))
  );
}

export interface AppNavigationDecision {
  allow: boolean;
  openExternally: boolean;
}

export interface DecideAppWindowNavigationArgs {
  kind: "navigate" | "redirect";
  isMainFrame: boolean;
  targetUrl: string;
  committedUrl: string;
}

export function decideAppWindowNavigation(
  args: DecideAppWindowNavigationArgs,
): AppNavigationDecision {
  if (!args.isMainFrame) {
    return { allow: true, openExternally: false };
  }
  if (args.kind === "redirect" || args.targetUrl === args.committedUrl) {
    return { allow: true, openExternally: false };
  }
  return {
    allow: false,
    openExternally: EXTERNALLY_OPENABLE_SCHEME.test(args.targetUrl),
  };
}

export interface AppSenderIdentity {
  isAppWindow: boolean;
  isMainFrame: boolean;
  senderOrigin: string | null;
}

export function isAppWindowMainFrame(
  identity: Pick<AppSenderIdentity, "isAppWindow" | "isMainFrame">,
): boolean {
  return identity.isAppWindow && identity.isMainFrame;
}

export function isSensitiveAppSender(identity: AppSenderIdentity): boolean {
  return (
    identity.isAppWindow &&
    identity.isMainFrame &&
    isHttpOrigin(identity.senderOrigin)
  );
}

const ALLOWED_APP_PERMISSIONS = new Set([
  "clipboard-sanitized-write",
  "notifications",
  "fullscreen",
  "screen-wake-lock",
  "local-network",
  "local-network-access",
  "loopback-network",
]);

export interface AllowedAppPermissionArgs {
  permission: string;
  isAppWindowMainFrame: boolean;
  originIsHttp: boolean;
  mediaAudioOnly: boolean;
}

export function isAllowedAppPermission(
  args: AllowedAppPermissionArgs,
): boolean {
  if (!args.isAppWindowMainFrame || !args.originIsHttp) {
    return false;
  }
  if (args.permission === "media") {
    return args.mediaAudioOnly;
  }
  return ALLOWED_APP_PERMISSIONS.has(args.permission);
}

export const WINDOWS_OCCLUSION_FEATURE = "CalculateNativeWinOcclusion";

export function withDisabledFeature(current: string, feature: string): string {
  const others = current
    .split(",")
    .map((entry) => entry.trim())
    .filter(
      (entry) =>
        entry.length > 0 &&
        entry.replace(/^\*/u, "").split(/[<:]/u)[0] !== feature,
    );
  return [feature, ...others].join(",");
}
