# Cloud first-start quota recovery

The desktop enrolls an ordinary Codex cloud start only after Core returns the typed HTTP 409 `codex_usage_limit` refusal. The GUI thread must own its sandbox, have no accepted Core session, and retain its original unsent first command. Forks, `code_from`, teleports, shared parent sandboxes, other harnesses, unknown errors and quota errors after session acceptance do not use this path.

The paired website receives `POST /api/desktop/sandboxes` with:

```json
{"action":"startup-quota","thread":"thr_example","session":"cr_original-request","request":"original-request","model":"gpt-6.1-sol","intent":"<UUID>"}
```

`startup-quota-cancel` uses the same fields. Responses have `state` (`pending`, `restarted`, or `cancelled`) and a public `issue` string of at most 2,000 characters. The website must bind the authenticated owner, sandbox, Core IDs, model and intent; verify absence of acceptance itself; preserve workload/storage/credential fences; and deduplicate completed operations. Cancellation must persist before enrollment and affect only that intent. An old intent's cancellation must not cancel a newer explicit Retry.

The desktop stores non-secret recovery metadata in `threadPluginMetadata`. It binds the owner and website, request/session/model/reasoning, first-command fingerprint, intent, cancellation state and next poll time. The normal delivery timer polls the website before looking up or waking Core. Pending and lost replies preserve the first command as `sending`; completed-response backoff grows from 30 seconds to five minutes. Pending reasons use the existing Cloud thread status card.

After `restarted`, the desktop forgets the old connection and retries the exact original Core start ID. It sends the saved first prompt under its original command ID only after acceptance. Another quota refusal after that restart becomes a failed start, without another automatic handover for that intent. Explicit Retry can create a new intent while retaining both Core IDs, the prompt, model and reasoning.

Cancelled recovery replies also invalidate the owned sandbox connection: a cancelled handover may already have checkpointed or stopped it. After confirming any outstanding cancellation, an explicit Retry of an owned rejected start refreshes that sandbox through the normal website wake path before checking Core readiness. Other sandboxes and pending recoveries keep their existing behavior.

Stop is saved before asynchronous cancellation. A newer message cancels pending recovery and is rejected without appending another command, so the composer retains that input. Archive, ownership/settings changes and service epochs fence late replies. A late accepted empty session remains paused; explicit Resume may send its saved first prompt. Retry waits for uncertain cancellation to be acknowledged and respects a newer Stop while checking readiness.

This is desktop orchestration, not provider/model or deployed acceptance. Focused tests use a real migrated SQLite database, serialized database reopen, the actual typed HTTP client and synthetic website/Core responses. Native checkpoint/rebind/restore and remote first-start absence proof belong to the backend/Core implementation. No existing conversation's terminal quota proof is relaxed.
