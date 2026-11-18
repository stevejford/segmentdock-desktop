# Codex account and model discovery

SegmentDock workspace sign-in and Codex provider sign-in are separate identities.
The Accounts settings show the computer's Codex email and the plan recorded in its
credentials. These labels do not grant or verify a paid subscription.

Model discovery on the primary computer authenticates its temporary Codex
app-server with the selected saved provider account before requesting models.
Choosing the terminal login omits managed credentials. Discovery never reassigns
existing chats. Remote hosts keep their own model-discovery authentication.

The catalog fingerprint includes a hash of the discovery credentials so changing
accounts or rotating tokens cannot reuse another account's catalog. Tokens remain
on the authenticated server/daemon channel and are not sent to the app UI or
persisted in catalog rows. The optional contributedEnv model-list field preserves
compatibility with older callers that omit it; server, daemon and Codex plugin
must be updated together to enable managed-account discovery.

Adding an account does not select it automatically. Use Set default for new chats;
existing chats retain their saved account. Automatic account selection is a
separate preference. Neither workspace login nor an account email is sufficient
to infer model access: the provider's model/list response remains authoritative.

## Installed Linux launcher profile mismatch (2026-10-31)

The local launcher still forced CODEX_HOME to the isolated acceptance-test
profile. Signing in through the normal Codex client correctly updated ~/.codex,
while SegmentDock continued reading the old test account. The installed launcher
now defaults to $HOME/.codex; SEGMENTDOCK_CODEX_HOME provides an explicit test
profile override. App data, chats and workspace credentials stay in their
existing profile. No provider credentials were copied or uploaded by this fix.

Verified against the actual installed app: native account/read and SegmentDock's
Accounts RPC identify Steve's account as Pro; model/list and the picker include
gpt-6.1-sol. A Local SegmentDock chat using that model completed the response
“SegmentDock Sol 6.1 connection verified.”

## Session recovery after changing CODEX_HOME

Changing the credential profile also changes the session index, paginated history
and named model-provider configuration. A new-chat smoke test does not validate
existing-chat continuity. Keep the original profile and back up both session
indexes and history databases before migration. Recover only missing thread IDs,
including their history projections and items; never overwrite active-profile
sessions or authentication. Copy rollouts without deleting originals and verify
file hashes before updating paths. Preserve named provider definitions needed by
old sessions without changing the user's current default provider.

The 2026-10-31 recovery restored 61 missing threads, 608 saved turns and 44,479
history items. The originally reported provider thread
01a182b2-442f-78e1-95f7-5939d89d179b successfully resumed through Codex after its
saved segmentdock_https provider definition was restored. Recovery snapshots,
scripts and readback receipts are kept in the dated local session-recovery output
directory with access restricted to the owner.

Resuming a thread must also preserve its provider at submission time. The Codex
bridge reads thread metadata with includeTurns=false before resume or fork and
passes the saved modelProvider explicitly. A successful resume response alone
is insufficient verification: an actual subsequent turn must be accepted and
complete. This keeps old segmentdock_https chats and native openai chats usable
without changing the global default or rewriting saved provider identity.
