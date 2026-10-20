# SegmentDock activity mascots and platform copy

Mode: Operate. Ordinary extension of the existing application.

The user wants the cyan, coral, orange and violet rounded square characters from the finished pricing page to perform actions matching real agent activity, in the main conversation. The thread sidebar uses laptop icons for Local and branded cloud icons for Cloud, including child agents. Preserve the current app composition, orange action color, provider logos, Local/Cloud distinctions, approvals, imports, and saved workspace. Do not infer tests, research or subagent work from arbitrary prose or command strings.

## Direction contract

- Use the approved pricing character face geometry and exact four colors. The mascot identity is stable per thread. Keep the app name and text still.
- Thinking, reading, searching, typing commands, editing, painting images, delegating, planning, cloud transfers, compaction and waiting have distinct props and gestures. Failed and interrupted outcomes override optimistic provider wording. Unknown tools remain a generic working action.
- Active operations may loop. Historical rows retain their native icons. Existing provider-owned glyphs/tints remain alongside a live character. Recovery cards show terminal poses without loops. Sidebar mascots are removed at the user’s request. Preserve all visible status text and interaction controls.
- Share a single IntersectionObserver for live characters. Pause offscreen and when the document is hidden. Respect prefers-reduced-motion. No new animation dependency, model requests or cloud containers.
- The gallery uses the real app components and is labelled an interactive component preview. Its first viewport shows the four colors performing one chosen action, with selectable activity states. It is not a replacement app layout.
- Mobile selection controls remain readable and touch sized. The four-character group fits 320px without clipping.

## Platform copy

Replace generic Mac wording with computer/Local or remove redundant device nouns. Preserve actual platform checks, internal mac protocol/API identifiers, user-defined machine names and macOS-specific features. Keychain guidance only appears on macOS. CLI installation guidance must work from both computer and phone views. Mac downloads remain correctly named. Published Windows/Linux installers are not available yet; website source must not offer a Mac download as their recommendation.

## Earlier extension (3cfd9e4b, superseded by user correction below)

`AgentMascot.tsx` and `.css` retain the pricing source's face paths, 27% body corners and cyan (#08d5ee), coral (#ff6085), orange (#ff941f) and violet (#ad82ff). They add action props without changing the app's Inter typography, theme tokens, shared buttons, row composition or orange action color (#f6821f). Live timeline rows, sidebar rows including children, CLI installation, project copy, teleport and account recovery use the component. Historical completed rows retain native icons; provider-owned glyphs/tints, Local/Cloud marks, status text and controls remain visible.

The typed activity resolver handles pending work, denied approvals, errors and interruptions before optimistic labels. Unknown tools stay generic. Thread IDs select a stable color. The finish review's identity correction is in place: account recovery, cloud usage, disk-full and local-transfer notices require the current thread ID. One shared observer pauses live motion offscreen and on document hiding; reduced motion disables animation. Idle, success, error and paused poses cannot loop.

The platform-copy diff covers the app, desktop shell, CLI, Connect, server notices and bundled plugin source. Keep Awake host wording and both package descriptions now use computers and SegmentDock. macOS platform handling remains specific, including conditional Keychain guidance.

## Earlier verification and scope (3cfd9e4b)

Turbo's app/server/desktop build and typecheck passed (54 tasks) after the identity corrections. The focused activity, account recovery, provider-presentation and timeline checks passed (19 tests). Desktop menu and Connect worker tests passed before the final copy-only corrections. The repository-wide required scripts gate has existing missing CI helper files and a stale provider-literal baseline; no new provider-ID branches were introduced.

All six changed plugins passed `prepare:bundled`; built Keep Awake JavaScript and metadata were read back with the corrected computer wording. Browser checks verified action controls, no console errors, offscreen pause and no horizontal overflow at viewport widths 1280, 1110, 390 and 320px. Reduced motion is source-verified, not OS-emulated. Cross-OS execution was not tested. Packaging remains a separate delivery check; this record does not establish an installed build or deployed website.

Captures in `../review/`: `desktop.png` (1280px viewport), `user-1110.png`, `mobile.png` (390px viewport), `phone-320.png` and `sidebar.png`. All five were opened and checked for content and clipping. The gallery is a labelled interactive preview using the real mascot, working indicator and recovery components; the sidebar capture uses actual row-component fixtures, including parent/child states. These establish component appearance and responsive fit, not a full production conversation or phone-device session. No layout changes followed the final captures.

The documenter compared `AgentMascot.tsx/.css`, the typed activity resolver, timeline/sidebar and notice integrations, theme/type tokens and the platform-copy diff with the approved pricing `public/brand/characters.js/.css`. The extension follows the incumbent Operate conventions. Existing dense caption sizing and the absence of desktop `PRODUCT.md`, `DESIGN.md` and a design sidecar are pre-existing drift; they are not promoted to new rules or repaired during this ordinary extension.

The fresh finish review requested the thread-identity and remaining Keep Awake wording corrections. Its verdict passes returned `ship`, scoring those corrections resolved. That verdict does not establish popup clearance or cross-OS runtime behavior.

The Impeccable context loader and detector were attempted once and could not execute (launcher permission denied). Existing source and approved pricing characters were read directly; the launchers were not rerun or changed.

## Popup investigation

A stale native-looking Claude upgrade window appears over the ChatGPT host app when the desktop rail is hovered. Full-screen captures confirm it persists after closing the expired setup tab, clicking its close control and hiding/reopening the browser panel. SegmentDock is not the host window. The website setup-preview signup code no longer requests popup=yes; it opens a standard tab. This prevents that explicit floating-window request but does not prove the existing orphan is cleared. Automatic browser review rejected inspection and closure of the expired tab because it uses an unsupported internal data error page. The user closed it manually, with no change to the popup. Do not report the popup fixed or restart ChatGPT without arranging the handoff.

## User correction: readable actions and navigation

The user rejected the earlier sidebar mascots and tiny corner props. Their screenshot `/tmp/codex-clipboard-a2e4ebec-15f0-4930-8122-523479e985ae.png` supersedes the earlier review. Use full 18px laptop/cloud location icons in every sidebar row. The latest user correction moves the four-character logo out of the sidebar to replace the Dev/version mark. Remove that visible version text, retain update actions, keep the compact header logo centered, and preserve the original sidebar/toggle/history/native traffic-light spacing.

Live activity uses an eight-frame SVG sprite strip with the same four colors and face paths. Main working indicators are 56px; live timeline work and recovery notices use 44px characters. Hands, faces and foreground objects change within each frame; no tiny watch or corner status badge. Keep the provider’s actual label beside the character at a readable size. Pause when offscreen/hidden, stop on terminal states, and use a legible static pose for reduced motion. The billing button says “Top up your usage” and opens SegmentDock billing directly, without submitting the obsolete request-for-more-usage form.

Motion thesis: show the current action through a readable pose and object. Continuity comes from stable per-thread color; feedback comes from explicit activity text and settled expressions. Only live activity loops, clipped to its 44–56px square; no new runtime dependency or background timers.

Current correction checks: frozen install passed; final Turbo app/server/desktop build and typecheck passed (54 tasks); 37 focused activity, layout, header-menu, root-compose and timeline tests passed. The required scripts suite has the same five inherited failures recorded above. Current component captures are in `../review/readable-activity/` at 1280, 873, 390 and 320px; all were opened and checked, with no horizontal overflow or console errors. Live sprite transforms and offscreen pause were verified through rendered DOM/CSS. The gallery intentionally uses a stub desktop API, so clicking its billing button does not establish an external-browser navigation. Installed application and native menu verification are separate delivery checks.

User’s final logo placement correction: remove sidebar/capsule logos and restore their original spacing. Replace the desktop Dev/version watermark with a centered full logo in a reserved footer row; use the full logo in the compact home’s centered header too. The icon scales from 36px to 32px, and the wordmark from 22px to 20px on mobile. The word Dev is removed. No branding overlays the composer. Keep update availability/restart behavior and diagnostics elsewhere.

The notice label correction uses1rem explicitly: the app’s text-base token renders at15px in the current theme, so its former use did not establish16px. Native menu/toggle checks passed on the installed intermediate build; final full-wordmark placement supersedes the earlier top-left capture. The final source build/typecheck and37 focused tests passed before this final size-token correction; the final size-token correction also passed the full54-task build/typecheck.

Final full-logo metrics: desktop icon36px/wordmark22px/full width194.7px;390px and320px mobile icon32px/wordmark20px/full width177.0px. The billing CTA is16px with44px height. No horizontal overflow was observed in the1280/873/390/320 captures. Final installed footer/logo and native-navigation evidence is delivered separately in the ignored review directory.

## User correction: clean mascot backgrounds and neutral progress

The project-copy error character must have no orange warning backdrop. Transfer connectors and progress bars use the existing neutral foreground color, white on the dark theme. The latest user correction makes completed steps a plain green checkmark, without the white circle or black tick. Primary actions in mascot notices use a solid neutral white fill with dark text, including retry, billing/storage and CLI installation. Keep secondary actions outlined. Preserve the character palette, general app orange action color outside mascot notices, wording, controls and transfer behavior.

The quality pass inspects all 15 activity actions in all four character colors, including active playback and static terminal states. The action gallery and transfer notices are checked at 1280, 873, 390 and 320px for wrapping, readable labels, clipped artwork and stray backgrounds. Current screenshots and DOM/CSS readbacks live in `../review/activity-quality/`; these establish component appearance and playback, not new model runs or physical phone testing.

## Latest user correction: compact activity indicators

The user rejected the enlarged icons. Halve every activity mascot: ordinary rows, notices and the component default use22px; the main working indicator and gallery poses use28px. The four-color gallery scales from20px on narrow screens to34px on desktop. Keep activity labels at16px, matching the Project notice label, and reduce the working row height to28px. Preserve the logo, touch targets, white notice buttons, green completed checks and animation behavior. Local laptop icons in every sidebar thread row use the existing blue400 palette color; Cloud icons retain orange.

## Latest logo placement correction

The full SegmentDock logo belongs at the top centre of the main content area. Move its reserved desktop row before the page header and remove its footer instance. Keep the existing compact header, native menu, sidebar and history controls. Preserve the full logo sizes, update actions and composer space; no bottom logo or Dev label.

## Provider accounts correction

Keep complete provider names and versions on their own line. Put account/settings navigation below. The account-help action matches adjacent controls and disappears for a verified connected provider. Use the available settings width to stack the connection columns on narrower layouts. Preserve provider order, default selection, installation, login, Cloud connection, auto-update and version actions.

Account settings use compact rows with visible defaults, multiple accounts, allowance, bonus-reset data when available, rename/remove and Codex automatic allocation. Keep Local logins distinct from managed accounts. A remembered email alone never establishes a live connection; local rows use canonical provider health and show Connect when sign-in is missing. Unknown health remains unknown. Account mutations refresh their readback, and provider overview refreshes after account signals and on entry. No automatic sign-in, account switch, removal or model request is used for visual QA.
