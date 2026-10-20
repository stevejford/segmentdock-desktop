# SegmentDock activity mascots and platform copy

Mode: Operate. Ordinary extension of the existing application.

The user wants the cyan, coral, orange and violet rounded square characters from the finished pricing page to perform actions matching real agent activity, in the main conversation and sidebar including child agents. Preserve the current app composition, orange action color, provider logos, Local/Cloud distinctions, approvals, imports, and saved workspace. Do not infer tests, research or subagent work from arbitrary prose or command strings.

## Direction contract

- Use the approved pricing character face geometry and exact four colors. The mascot identity is stable per thread. Keep the app name and text still.
- Thinking, reading, searching, typing commands, editing, painting images, delegating, planning, cloud transfers, compaction and waiting have distinct props and gestures. Failed and interrupted outcomes override optimistic provider wording. Unknown tools remain a generic working action.
- Active operations may loop. Historical rows retain their native icons. Existing provider-owned glyphs/tints remain alongside a live character. Sidebar and recovery cards show terminal poses without loops. Preserve all visible status text and interaction controls.
- Share a single IntersectionObserver for live characters. Pause offscreen and when the document is hidden. Respect prefers-reduced-motion. No new animation dependency, model requests or cloud containers.
- The gallery uses the real app components and is labelled an interactive component preview. Its first viewport shows the four colors performing one chosen action, with selectable activity states. It is not a replacement app layout.
- Mobile selection controls remain readable and touch sized. The four-character group fits 320px without clipping.

## Platform copy

Replace generic Mac wording with computer/Local or remove redundant device nouns. Preserve actual platform checks, internal mac protocol/API identifiers, user-defined machine names and macOS-specific features. Keychain guidance only appears on macOS. CLI installation guidance must work from both computer and phone views. Mac downloads remain correctly named. Published Windows/Linux installers are not available yet; website source must not offer a Mac download as their recommendation.

## Implemented extension

`AgentMascot.tsx` and `.css` retain the pricing source's face paths, 27% body corners and cyan (#08d5ee), coral (#ff6085), orange (#ff941f) and violet (#ad82ff). They add action props without changing the app's Inter typography, theme tokens, shared buttons, row composition or orange action color (#f6821f). Live timeline rows, sidebar rows including children, CLI installation, project copy, teleport and account recovery use the component. Historical completed rows retain native icons; provider-owned glyphs/tints, Local/Cloud marks, status text and controls remain visible.

The typed activity resolver handles pending work, denied approvals, errors and interruptions before optimistic labels. Unknown tools stay generic. Thread IDs select a stable color. The finish review's identity correction is in place: account recovery, cloud usage, disk-full and local-transfer notices require the current thread ID. One shared observer pauses live motion offscreen and on document hiding; reduced motion disables animation. Idle, success, error and paused poses cannot loop.

The platform-copy diff covers the app, desktop shell, CLI, Connect, server notices and bundled plugin source. Keep Awake host wording and both package descriptions now use computers and SegmentDock. macOS platform handling remains specific, including conditional Keychain guidance.

## Verification and scope

Turbo's app/server/desktop build and typecheck passed (54 tasks) after the identity corrections. The focused activity, account recovery, provider-presentation and timeline checks passed (19 tests). Desktop menu and Connect worker tests passed before the final copy-only corrections. The repository-wide required scripts gate has existing missing CI helper files and a stale provider-literal baseline; no new provider-ID branches were introduced.

All six changed plugins passed `prepare:bundled`; built Keep Awake JavaScript and metadata were read back with the corrected computer wording. Browser checks verified action controls, no console errors, offscreen pause and no horizontal overflow at viewport widths 1280, 1110, 390 and 320px. Reduced motion is source-verified, not OS-emulated. Cross-OS execution was not tested. Packaging remains a separate delivery check; this record does not establish an installed build or deployed website.

Captures in `../review/`: `desktop.png` (1280px viewport), `user-1110.png`, `mobile.png` (390px viewport), `phone-320.png` and `sidebar.png`. All five were opened and checked for content and clipping. The gallery is a labelled interactive preview using the real mascot, working indicator and recovery components; the sidebar capture uses actual row-component fixtures, including parent/child states. These establish component appearance and responsive fit, not a full production conversation or phone-device session. No layout changes followed the final captures.

The documenter compared `AgentMascot.tsx/.css`, the typed activity resolver, timeline/sidebar and notice integrations, theme/type tokens and the platform-copy diff with the approved pricing `public/brand/characters.js/.css`. The extension follows the incumbent Operate conventions. Existing dense caption sizing and the absence of desktop `PRODUCT.md`, `DESIGN.md` and a design sidecar are pre-existing drift; they are not promoted to new rules or repaired during this ordinary extension.

The fresh finish review requested the thread-identity and remaining Keep Awake wording corrections. Its verdict passes returned `ship`, scoring those corrections resolved. That verdict does not establish popup clearance or cross-OS runtime behavior.

The Impeccable context loader and detector were attempted once and could not execute (launcher permission denied). Existing source and approved pricing characters were read directly; the launchers were not rerun or changed.

## Popup investigation

A stale native-looking Claude upgrade window appears over the ChatGPT host app when the desktop rail is hovered. Full-screen captures confirm it persists after closing the expired setup tab, clicking its close control and hiding/reopening the browser panel. SegmentDock is not the host window. The website setup-preview signup code no longer requests popup=yes; it opens a standard tab. This prevents that explicit floating-window request but does not prove the existing orphan is cleared. Automatic browser review rejected inspection and closure of the expired tab because it uses an unsupported internal data error page. The user closed it manually, with no change to the popup. Do not report the popup fixed or restart ChatGPT without arranging the handoff.
