# Delegation compatibility

This selectively restores the child spawning and relay subsystem from upstream
`c72d6992244b0b56b04a39a0f8ad23872093c2b9` onto the self-hosted Core base
`010d35ee37c05a0f08e8711b0b9314a169ebd905`. It is not a full Core 0.1.64
upgrade. The package version, dependency lock, provider catalog extension,
terminal quota proof and first-start quota recovery remain in place. It does
not change container admission, spending limits, credentials or model policy.

## Child spawning

By default, `room-cli thread spawn` writes the original `child_request` record
and waits up to 60 seconds for the desktop app's answer. A confirmed child gets
its own sandbox; an explicit refusal is returned without creating a local
child. If no answer arrives, Core starts the child in the parent's sandbox and
folder. For five minutes after that miss, new default spawns use the same shared
fallback immediately. `--shared-sandbox` remains the explicit shared path.
These timing values and the process-memory cooldown/outcome retention match
upstream. A late or conflicting app confirmation is rejected so the desktop
can cancel its duplicate own-sandbox attempt.

A shared child uses the existing managed child admission and immutable start
receipt, inherits the parent's guards and folder, and does not acquire another
container. The existing six configured child harnesses remain the advertised
set. Provider discovery does not assert authentication or available quota.
The upstream service-tier and CLI flag validation is included; unsupported
providers are not advertised merely because an upstream help string names them.

One narrow restart safeguard checks for an already accepted shared child with
the exact parent and request before requesting another desktop child. It then
uses the normal start-receipt comparison: the same input returns the original
child, changed input conflicts. The cooldown remains process-memory state.

## Relay boundary

Core advertises `relay: true` in `/v1/capabilities` only when its history API is
configured. Local-only and older cloud bindings without that API return false,
so the desktop retains completion-report delivery. A normal session start may
include `parent_thread: "thr_…"`; it is incompatible with `parent_session` or
`fork`. The parent is persisted in the immutable start receipt. No prompt is
submitted by that field.

Outgoing calls use the existing API URL, bearer token, store and instance
headers, never agent-supplied credentials or a redirect. The website is
responsible for proving owner identity, saved parent/descendant links, exact
target session, generation, admission and budget before delivering a call.
The existing 60-second wake bound fits within Core's 70-second relay HTTP limit.

| Call | Contract |
| --- | --- |
| `GET /api/core/children?archived=0\|1` | `{children:[{id,title,state,parent}]}` for own-sandbox descendants |
| `POST /api/core/relay`, command | `{action:"tell"\|"stop"\|"archive",thread,request_id,text?}` |
| `POST /api/core/relay`, report | `{action:"report",request_id,state,error,reply}`; website supplies saved child identity/title |
| `POST /v1/sessions/{session}/relay` | Authenticated Core target; `{request_id,action,text?,child?,title?,state?,error?,reply?}` |

Relay request IDs are 1–58 ASCII letters, digits, underscores or hyphens, leaving
room for Core's `_steer` suffix. Tell text is nonblank and at most 32,768 UTF-8
bytes; the HTTP body limit remains 64 KiB. Reports use `completed`, `failed`,
`interrupted`, `unknown` or `unknown_after_restart`. Outgoing reply text is
limited to 4,001 Unicode characters, error text to 2,000. Child IDs have the
`thr_` prefix and 1–60 ASCII letters, digits, underscores or hyphens. The website
uses its saved title (at most 200 characters).

Successful target responses contain `{id: savedCoreSession, state}` and may
include `note`. The website must bind an idempotency identifier to the exact
original delivery body and target before waking them. Core's steer/prompt
receipts prevent a retry from delivering a second notification. `stop` pauses
the queue; `archive` retires the harness and descendants without waiting for
the ordinary 30-minute harness idle timer. Archived crashed children stay down.

## Reports and recovery

The upstream report loop retries after 5 seconds with exponential backoff up to
300 seconds. Successful responses and permanent HTTP 400/403/410 refusals are
acknowledged in the journal. Other errors retain the report. A website must
therefore return 503 for transient generation, checkpoint, admission, budget or
provider uncertainty; 410 is reserved for a permanently unavailable relation.

Pending reports block ordinary drain and both quota recovery preparations.
The dashboard exposes the same hold as `runtime.pendingReports: boolean`, so
the host can treat reports as active before attempting an idle checkpoint.
After 30 minutes of continuous report failure, the upstream drain hold ends;
the dashboard flag becomes false, but the report is still retained and retries
on the next wake. This does not extend
the host lease or spending policy.

An additional restart safeguard journals the first outgoing report body as
`parent_report_pending` **before** its first POST. The completed-reply cache is
volatile upstream; rebuilding a report after restart otherwise changes its
body and conflicts with the website's durable request binding. Every retry
uses the saved body. `parent_report` acknowledges it and clears its pending
payload. Neither record counts as new activity. Replay snapshot version 3
retains these payloads as private derived state together with the existing
quota fields; older snapshots replay their journal. A failed journal write
does not authorize a remote report attempt.

No maintenance action should erase a pending payload merely to unblock a
delivery. Recover the exact saved relation/receipt or let a proven permanent
relation refusal terminate it. No accepted user turn is replayed by relay or
quota recovery.

## Validation boundary

The required Rust formatting, strict all-target Clippy and all-target test
commands are run with the locked dependencies. `tests/delegation.py` uses the
real Core HTTP server and process supervision with deterministic fixture
harnesses and a local website stand-in. It checks authentication and input
bounds, parent binding, shared child admission, reply loss, interrupted Core,
identical report replay, one parent notification, ordinary restart, permanent
versus retryable failures, API-dependent capability, pending-report activity,
stop/archive and drain fencing. Rust tests cover the
60/300-second constants, app-answer races with an injected short wait, original
shared-child recovery, report size bounds and the 30-minute drain hold.
`tests/startup_quota.py` rechecks the existing first-start recovery boundaries.

These are local protocol/process tests, not provider inference, a real desktop
delegation run, deployed container wake, Git transport or live billing proof.
No model call, provider write, deployment or image publication is part of this
Core tranche. The desktop and website adapters must be reviewed together before
the capability is shipped.
