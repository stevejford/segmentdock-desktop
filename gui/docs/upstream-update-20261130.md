# Cloudroom v176 update audit

Cloudroom v176 and Core 0.1.133 are published at upstream commit 3a76642c. The installed SegmentDock desktop is based on GUI v107 at 55804978, with the Antigravity error fix at 12ab125a. A read-only merge preview against v176 reported 156 conflicted paths, including account selection, Cloud admission and retry, desktop navigation, onboarding, and mobile pairing. The v157 integration worktree already holds unpublished changes and was left available for future integration.

This backport brings over Antigravity's native local compaction outcomes and complete quota-notice handling. It recognizes the individual and third-party quota reply formats while preserving the existing structured ACP error classification. An empty or failed compaction leaves the context meter intact. The configured agy 1.5.14 completed /compact in a fresh, isolated session through the packaged provider worker. The 362-test ACP bridge suite and its typecheck passed.

SegmentDock uses its own integrated Cloud backend. Use Cloudroom v176 as a source for fixes. For live Antigravity context reporting and Cloud compaction, compare the upstream event and command paths with SegmentDock's backend and port the pieces that fit its protocol. Validate the desktop and SegmentDock's Cloud backend together in staging, including existing account routing, admission, and recovery. The verified ACP backport covers local threads.

[Cloudroom v176 release](https://github.com/davidondrej/cloudroom/releases/tag/gui-v176)

## SegmentDock Cloud compatibility candidate

The desktop now accepts Antigravity when the connected Core advertises the harness and an exact model catalog. It uses that catalog for model and effort selection and checks the awake sandbox again before launching. Cloud compaction requires the Antigravity capability. If Cloud is the default and the backend does not offer Antigravity, Neon can still use its local catalog. An explicit Cloud selection requires the Cloud catalog. Core usage records update the context meter during a turn, and the quota failure is shown with its original reset detail.

An isolated test used the published Core 0.1.133 Linux release with a synthetic ACP agent and temporary SegmentDock database. It exercised the thread creation, prompt and compaction API, observed live context before turn completion, verified the lower post-compaction count, and checked the usage-limit message. Eight catalog-gate tests cover OMP and Antigravity. The 37 app tests and 54 combined app, server and desktop build/typecheck tasks passed.

The live SegmentDock Cloud catalog currently includes OMP and does not advertise Antigravity. Its custom Core has OMP, provider-catalog, delegation and Codex startup recovery changes that cannot be applied mechanically to v176. Keep those behaviors under regression tests before replacing the hosted Core. A second desktop merge preview, using a separate snapshot of tracked v157 integration changes, reduced the v176 conflicts to 56. That snapshot excludes the original worktree's untracked files. No hosted containers, accounts or billing policies were changed.

Core candidate `b8904267` preserves structured ACP quota and context details when Antigravity labels the error as authentication, and keeps a real sign-in prompt actionable. The synthetic reply with ACP code `-32000` and a nested HTTP 429 reproduced the missing quota notice with the published Core. The candidate showed the quota notice and preserved the reset detail through SegmentDock's server. The integration test takes the Core executable path through `SEGMENTDOCK_TEST_CORE_BINARY` and exercises the structured reply with `SEGMENTDOCK_TEST_CORE_STRUCTURED_QUOTA=1`.

The three focused Core tests passed. The full Core library run passed 101 tests and failed the Linux disk-writer detection test, which also failed when run alone. The Core candidate is based on upstream v176 and still needs integration with SegmentDock's hosted Core customizations. The hosted native provisioning contract also needs an Antigravity sign-in and credential lifecycle before advertising the provider.

## Hosted Core comparison

The private SegmentDock repository now has the local ACP changes in [pull request #2](https://github.com/stevejford/segmentdock-desktop/pull/2). The branch for the v176 Core candidate restores OMP and passed all six native catalog and restart tests. A disposable container using SegmentDock's actual hosted image showed that v176 omits both Codex quota-recovery capabilities the live Worker calls.

The dedicated hosted backport at `05c6628` starts from the deployed Core revision `0be07e0`. A disposable image verified health, the existing provider list, both Codex quota-recovery capabilities, and Antigravity discovery together. The SegmentDock server integration passed against this Core for live Neon context, compaction, the plain quota banner and the structured ACP authentication error with a nested HTTP 429 and reset detail.

All 24 Codex startup recovery, delegation, and OMP HTTP regressions passed against both the deployed binary and the hosted backport after supplying Node in the disposable test agents' PATH. The built hosted backport also returned the expected sign-in-required error for a signed-out Antigravity profile.

The official Antigravity CLI emitted a Google authorization URL and code prompt in the isolated image. Hosted Google sign-in and credential provisioning still require a decision on whether the credential belongs to the Cloud account or to each sandbox. Production remains on its current image.

### Google Cloud setup candidate

SegmentDock Cloud environment settings and `room-cli cloud google-cloud` manage a separate Google Cloud connection for each account. Connect once with a dedicated service account JSON file from an eligible Google Cloud project. The hosted Antigravity CLI uses Application Default Credentials and bills that Google Cloud project.

The CLI accepts the credential through standard input.

```sh
room-cli cloud google-cloud connect < service-account.json
room-cli cloud google-cloud status
room-cli cloud google-cloud disconnect
```

Disconnect applies when a sandbox next starts. Revoke the dedicated key in Google Cloud for immediate provider-side revocation. Google verifies enterprise project eligibility for Gemini 4 Neon. Packaging and synthetic acceptance are separate from the live provider check and production release.
