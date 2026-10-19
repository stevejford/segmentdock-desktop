# Codex first-start quota recovery

`Manager::start` checks local receipts and saved history before applying the
Codex account readiness result. `codex_usage_limit` at this boundary precedes a
start receipt. It is not a terminal failed-turn proof. An accepted session,
uncertain response, fork, or teleport must not be reclassified as a first start.

The health response adds `startupQuotaRecovery: {version:1, revision}`. Existing
`quotaRecovery` and its strict terminal proof remain unchanged. All new routes
use the existing Core bearer gate:

- `POST /v1/accounts/codex/startup-quota` takes exactly
  `{session, request, model}`. The session must be `cr_` plus the original start
  request. It returns exactly `{version, revision, complete, safeToRestart,
  proof}`. The strict proof is `{kind:"startup", session, request, model,
  revision, nonce}`; nonce is 32 random bytes encoded as lowercase hexadecimal.
- `POST /v1/accounts/codex/startup-quota/prepare` takes that proof and returns
  `{prepared:true, proof, processes}`. Process entries use the existing
  root-controller `{pid,start}` identity contract.
- `POST /v1/accounts/codex/startup-quota/cancel` takes that proof and releases
  only its matching guard. A missing or stale guard is an idempotent no-op.

Observation and first preparation verify the real Codex account RPC afresh,
without the 15-second account-status cache or automatic continuation side
effect. Only structured `limited` status qualifies. A whole check has a
20-second timeout. Unavailable history, an empty page with `more:true`, any
saved record, any local target session, or a newer journal record refuses the
proof. Error bodies use fixed messages; they contain no account identifiers,
provider response text, credentials, or user prompt.

Unprepared proofs expire after 60 seconds. Re-observation of a still-current
proof does not extend that deadline. Preparation rechecks the existing
`quota_restart_safe` guard, including all sessions, PTYs, recent terminal
activity and known harness process counts. It takes the local admission lock
while recording the owned drain and collecting process identities. New terminal
opens share that lock; automatic account-switch continuation respects the
drain. The root controller must still reject untracked UID processes and verify
the accepted native auth before freezing; Core's process list alone does not
prove absence of arbitrary background processes.

A prepared identical proof can be retried without fresh provider I/O while its
owned drain remains held. Local absence, the journal epoch, idle safety and
process identities are checked again. Cancellation, a general drain release,
or Core restart clears the ephemeral guard. Cancellation does not depend on
provider/history availability. There is no timer-driven release of a prepared
guard. The website's durable recovery journal must preserve uncertain prepare
and freeze outcomes, and must explicitly cancel before replacing an uncertain
proof. It may obtain a fresh proof only before preparation.

The website must bind recovery to the exact sandbox generation, accepted native
account and frozen initial configuration, checkpoint the existing workspace,
confirm physical stop, and install the selected replacement account using its
stopped-rebind transaction. Normal wake follows. Only then may the desktop retry
the same **unaccepted** create request and deliver its existing queued prompt
once through the normal receipt path. These APIs neither create a session nor
submit a prompt, replay an accepted turn, or change account credentials.

`tests/startup_quota.py` runs the real Core HTTP server and child process
supervision with deterministic local Codex/Pi protocol fixtures and a fake
history server. It covers absence, fresh status, credits/auth failures,
cancellation/new-input races, terminal blocking, strict proof separation,
restart and exactly-once first prompt dispatch. Rust tests cover proof expiry,
epoch/nonce/revision boundaries and stopping. These are local contract tests;
they do not establish live account replacement, provider inference, deployment,
or root-controller archive/restore acceptance.
