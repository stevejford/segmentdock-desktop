# Cloudroom upstream update audit, 19 November 2026

## Current checkpoint

The isolated v157 merge now has no textual conflicts. Its Core suite (106 tests), Codex provider suite (332 tests), and combined build/typecheck pass; broader Cloud and composed backend/Core acceptance are still release gates. No full v157 upgrade is installed.

The current-release branch now also contains the independently tested recovery backport documented in [cloud-followup-recovery-20261119.md](cloud-followup-recovery-20261119.md): 52 server regressions pass, with the final server/package build checked. Packaging and next-launch installation are recorded separately. Existing active chats remain on the running release.

The notes below describe earlier audit checkpoints and are not the current unresolved-conflict count.

The archived upstream `davidondrej/cloudroom-gui` stops at the repository move. The replacement repository is `davidondrej/cloudroom`; latest inspected main is `a2badf84`, GUI v157/core 0.1.114, published 17 November 2026. The SegmentDock base is GUI v107 at `a5c0ea36`.

A merge-tree analysis against v157 reports 126 conflicts. The upstream-side change spans 2,467 files. Conflicts overlap branding, account/settings UI, Cloud billing and admission, onboarding, thread execution, and provider integrations. This audit is not an assertion that v157 has been integrated.

The live Cloud access blocker was repaired first; see cloud-owner-access-recovery.md. Existing custom provider/account changes remain untouched in the working tree.

First imported upstream fixes, adapted from `5f7a5f9ef553149d28347c696a209aa8fcd84166`:
- Windows saved connections no longer reject NTFS metadata for lacking POSIX permission bits. POSIX checks remain enforced elsewhere.
- Plugin manifest containment uses the native path separator, preserving path traversal rejection while accepting Windows entries.

Remaining integration batches, in order:
1. Provider-account switching and stalled-thread recovery; preserve subscription-family routing and explicit workspace ownership.
2. Local/Cloud reconnection and queued-message reliability; preserve the separately deployed phone recovery changes.
3. Fork/worktree isolation and preservation of uncommitted files.
4. Security, memory/crash protection, and safe Codex executable selection, including dependent SDK changes.
5. Mobile interactions, voice prompts, and account/settings usability.

Do not replace the deployed website, phone relay, billing configuration, or active desktop with upstream artifacts as part of a blind GUI merge. Each batch needs its dependency closure, regression checks and a reviewed local build.

Recovery batch `0283a8d2` imports Electron 44.11.2, fresh controlled-page screenshots, personal/automation browser separation, original browser-lease grant checks and idempotent closure. It also adds cross-platform crash metadata and fixes the observed SQLite-busy disconnect timer crash. See browser-crash-recovery-20261119.md. Native account/model and saved-provider fixes are preserved in `024b06dc`.

The next source batch adds upstream app-window navigation guards, main-frame/origin checks for privileged IPC, default-session permission restrictions and the Windows occlusion-tracker mitigation. Browser IPC accepts an explicit trusted-sender check, including rejection tests. It also adapts the v157 phone voice-composer fix to this branch's existing PromptBoxInternal: changing editability must not emit a stale draft update. Verification: desktop 380 passed/six skipped with typecheck; composer/voice 151 passed.

These are selective, verified imports. The full v157 integration remains in `../desktop-v157-integration` on `codex/segmentdock-v157-integration-20261119`, with the preserved account patch committed before the merge and 130 unresolved conflicts. The current installed recovery build is not a full v157 migration.

Continuation batch:
- Queue cancellation now rejects first/current turns and teleport handoffs, verifies workspace ownership, deletes unstarted follow-ups locally, delivers pending deletes before prompts, and rechecks after attachment uploads. A rejected delete cannot cause an unconfirmed prompt to be sent. A prompt already accepted by Core reports a conflict rather than silently disappearing. Custom instructions remain attached to each prompt on this branch.
- Fork file copies preserve empty destinations' existing clones, nested repositories, and symlink boundaries. Git snapshots retain staged/unstaged work without modifying the source index or branch, exclude untracked dependency caches while retaining tracked edits there, and refuse to reset over destination changes. Failed file packs remove their partial archive.
- Codex session initialization waits at most five seconds for optional rate-limit hydration. A late reply still reaches the current session, and cannot replace a newer live usage update. Saved-provider selection remains intact.

Validation: all 292 Codex provider tests pass, including a real scripted child process with a 12-second delayed usage reply. Server and Codex typechecks pass. Eight real Git/filesystem fork-copy tests and four HTTP/Core queue cancellation/reconnect cases pass. A concurrent broad Cloud run hit an existing five-second login-test deadline; the single-worker rerun with a 15-second test timeout passed all 34 tests. No runtime timeout was increased by that test invocation.

The isolated v157 merge now has 64 unresolved files after 66 reviewed resolutions. It is not deployable. Its non-conflicting changes and resolutions have not replaced the installed recovery build.

Continuation build: 55 build/typecheck tasks passed. Packaged desktop startup and offline bundled npm checks passed. Release `107-63c8cb52-cloud-reliability-20261119` is staged in the launcher for the next launch; the running app remains on the previously verified `54a9c0ab` build. No second interruption was triggered. Full-merge status and pending backports are recorded in `outputs/upstream-integration-20261119/progress.json` outside the source tree.
