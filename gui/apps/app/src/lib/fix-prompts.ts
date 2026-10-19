const CLI_PATH =
  "/Applications/Cloudroom.app/Contents/Resources/app.asar.unpacked/node_modules/bb-app/host-daemon/dist/room-cli";
const RELEASES_URL = "https://github.com/davidondrej/cloudroom-gui/releases";

const said = (text?: string | null) =>
  text?.trim() ? `: "${text.trim().replace(/\s+/g, " ").slice(0, 400)}".` : ".";

const fixPrompt = (problem: string, look: string) =>
  `${problem} ${look} Find the root cause and fix it without losing any work, then tell me what was wrong. If \`room-cli\` is not on your PATH, use ${CLI_PATH}.`;

export const cloudThreadFixPrompt = (threadId: string, agent: string, error?: string | null) =>
  fixPrompt(
    `My SegmentDock Cloud thread ${threadId} (${agent}) failed${said(error)}`,
    `Investigate with \`room-cli thread show ${threadId}\` and \`room-cli vm run '<command>'\` on my cloud VM.`,
  );

export const syncFixPrompt = (state: string, issue?: string | null) =>
  fixPrompt(
    `SegmentDock's automatic sync between this computer and my cloud VM is not working (state: ${state})${said(issue)}`,
    "Check `room-cli cloud status --json`, ~/.gui-cloudroom/cloudroom-sync/, and the logs in ~/.gui-cloudroom/logs/.",
  );

export const projectFilesFixPrompt = (threadId: string, error?: string | null) =>
  fixPrompt(
    `SegmentDock could not move my work to the cloud for thread ${threadId}${said(error)}`,
    `Check \`room-cli thread show ${threadId}\` and \`room-cli cloud thread-workspace ${threadId}\`, then copy any missing project files with \`room-cli vm push\`.`,
  );

export const cloudUnavailableFixPrompt = (error?: string | null) =>
  fixPrompt(
    `My SegmentDock desktop app cannot reach my cloud VM${said(error)}`,
    "Check `room-cli cloud status --json`, then run `room-cli vm run 'systemctl status cloudroom --no-pager; df -h'` if the VM answers.",
  );

export const crashFixPrompt = (error: string) =>
  fixPrompt(
    `The SegmentDock desktop app crashed${said(error)}`,
    "Check the logs in ~/.gui-cloudroom/logs/ and `room-cli status --json`.",
  );

export const appUpdateFixPrompt = (current: string, latest: string | null) =>
  `Update my SegmentDock desktop app from version ${current} to ${latest ?? "the newest configured version"}. Check this installation's configured SegmentDock release source first. ${RELEASES_URL} contains upstream Cloudroom releases, so do not replace this app from there. If no SegmentDock release is configured, report that limitation. Preserve the existing app data and history, and confirm the installed version when finished.`;
