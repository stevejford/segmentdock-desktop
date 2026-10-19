# OMP Cloud adapter

This additive adapter targets the installed Oh My Pi 18.5.0 CLI, alongside the
existing Core delegation, relay, startup quota and process isolation features.
It does not upgrade another harness or choose a provider account.

## Pinned evidence and launch contract

The local Linux x86-64 CLI inspected on 2026-10-19 has SHA-256
`b8413e6e085a423c7a9b1d7bc025c2af794923b6b6c57330a309639b6176c8a1`.
Only its help commands were executed, in a disposable Docker container with
network disabled and an empty home. Its bundled JavaScript supplies the remaining
contract evidence: `DMu` at byte 176368224 projects the native model registry;
`zko` at 176372338 implements the models command; the ACP implementation occupies
bytes 175980000–176140000; `MAs` at 162722559 writes the 256-byte title JSON line,
followed by the native session header. No existing profile or credentials were read.

Core discovers `omp` when both an executable at `<account>/.local/bin/omp` (or
`/usr/local/bin/omp`) and `<account>/.omp/agent` exist. It launches exactly
`omp acp`, using protocol version 1 and requiring `loadSession`. Managed settings
are `PI_CONFIG_DIR=.omp` and `PI_CODING_AGENT_DIR=<account>/.omp/agent`.
`OMP_PROFILE`, `PI_PROFILE`, `PI_CONFIG_FILES`, `PI_CODING_AGENT_SESSION_DIR` and
the XDG data/state/cache overrides are removed for this process. These variables
can otherwise relocate native data even when the default agent directory is set.
The shipped binary extracts its native addon into `~/.omp/natives/18.5.0`; the
image must allow execution there. The first help fixture using a noexec tmpfs
failed to map that addon; the executable-tmpfs help fixture passed.

The image/provisioning layer owns installation and stopped credential import.
OMP stores authentication in the managed `agent.db` SQLite database, not
`auth.json`; this Core adapter neither opens nor copies credential rows. Native
configuration and refreshed credentials remain native files in the durable account
home. Merely discovering the binary or models does not establish successful
authentication or inference.

## Models, turns and restoration

`omp models ls --json` supplies the available catalog, bounded to 30 seconds,
1 MiB and 4,096 entries under the existing workload/storage guard. Core projects
only exact `provider/id` selectors and actual supported thinking levels. ACP's
`off` is exposed as desktop `none`; `auto` is omitted because the desktop reasoning
schema has no such value. No fallback model or effort list is invented. An empty
native catalog stays empty; an invalid/unavailable catalog becomes `models:null`.
The normal 60-second Core catalog cache applies.

ACP startup checks the requested model and thinking value against its offered
options, sends `session/set_config_option` only when needed, and requires the
native response to confirm the selection before a prompt can run. An omitted
model may use the native default; the concrete native selection is then journaled
so restoration does not substitute another default. Follow-up reasoning follows
the existing fixed-selection ACP contract. Per-turn fast service tiers, compaction,
rewind, native subagent APIs, usage totals and context-only notices are not claimed.
Core's own child-thread lifecycle and relay remain available, including OMP as a
child provider.

Native files use `<timestamp>_<UUID>.jsonl` inside an encoded cwd directory under
`<account>/.omp/agent/sessions`. Core resolves the existing unique regular file,
checks its bounded JSON header under the agent identity and verifies the saved
native ID. Missing, duplicated, symlinked or mismatched history fails closed.
`session/load` must return the same identity; replayed native history is ignored
because Core already stores the ACP stream. These checks never create a substitute
session or resend an accepted prompt.

## Validation and remaining acceptance

`tests/omp_http.py` runs the real Core HTTP service and owned child processes with
a deterministic OMP 18.5 protocol fixture. It covers catalog projection and limits,
relocation-variable removal, exact selection/confirmation, absent-catalog behavior,
native identity preservation across restart, prompt receipt idempotency, drain
gating, and missing/mismatched/symlinked native history. The fixture does not make
provider calls or establish real OMP authentication/inference success.

Run the repository fmt, strict Clippy and Rust tests with `--locked --offline`,
then the focused HTTP fixture with `python3 tests/omp_http.py -v`. Existing
delegation and startup-quota process regressions remain applicable. Release builds
must embed the exact committed source revision and preserve the prior Core binary
receipt. Image provisioning, actual installed-CLI startup/catalog checks, desktop
picker integration and an explicitly authorized real provider-backed turn are
separate acceptance steps; no publication or deployment is performed by this
Core-only change.
