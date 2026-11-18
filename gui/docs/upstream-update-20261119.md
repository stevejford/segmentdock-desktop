# Cloudroom upstream update audit, 19 November 2026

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
