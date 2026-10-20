# Optional provider connection help

This feature extends the existing Sign in → Connect an agent → Connect GitHub → Import your work setup. It does not replace workspace sign-in, invitation acceptance, explicit desktop approval, or existing GitHub/import services. Saved connections are detected before offering a new login. Setup stays mounted while imports create projects, and users explicitly continue to the workspace afterward.

The agent step and provider settings offer account help for ChatGPT, Claude and Cursor. Signup and optional plan selection use official pages in the external browser. Returning checks existing connection services; it never marks a payment or login successful. Explicit external-link fallbacks handle blocked browser launches. Fresh sign-in defaults to SegmentDock; saved legacy website bindings and the registered desktop return protocol remain compatible.

Installation uses the existing host CLI installer, progress/error state and retry controls. Login uses the existing provider command or Claude connection UI. More ways to connect combines the real provider catalog with installable providers, their logos and local/cloud support. Selecting an additional provider requires successful model discovery. A local-only provider remains Local when setup opens a project. Existing computer-access and credential-copy choices are retained rather than enabled by the new help UI.

Imports still use existing Claude Code, Codex, Pi and Hermes importers. Individual chat selection and refresh are added. Codex source-account identity remains recorded, duplicate exclusion and attachment import remain in the backend, and originals remain untouched. Hermes remains text-only. Codex reimport still creates a new copy; this change does not invent in-place refresh or importers for other providers. Phone setup links to existing pairing/install instructions and stays optional.

## Verification and release status

- App/server/desktop builds and typechecks run through Turbo.
- 18 targeted app tests cover real installer dispatch, model checks, multi-account selection, account-help return/retry, blocked browser recovery and setup visibility during import.
- 20 server tests cover native pairing, credential-safe status, reconnect/logout, source-preserving multi-account imports, attachments and the branded callback page.
- Live acceptance used a new app-data profile on localhost:6231, explicitly approved through SegmentDock/GitHub. A bubblewrap host with its own home/npm directories installed Codex through the actual UI, recovered from a test-environment DNS failure, and reused the approved account for model discovery. The normal desktop and provider CLI sessions were not restarted or logged out.
- The original GitHub/import steps remained present. One selected chat from each recorded Codex account was imported locally into the disposable app profile. Their original folders are intentionally not mounted inside the disposable CLI host; missing-folder warnings there are expected. The normal app's threads were not changed.
- The broad scripts/config check is not green: four CI-workflow checks depend on missing archived workflow helpers, and the provider-literal architectural ratchet reports existing baseline debt plus provider-specific onboarding references. These are not suppressed. This remains a draft feature until these gates are resolved and customer rollout is approved.
- No paid Claude account was available for a real Claude subscription/login acceptance run. Additional-provider installation/login and a fresh paid first-chat trial are not universally proved by the Codex test. No customer payments or new cloud-agent workload were started for this feature.
