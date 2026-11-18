# Cloud follow-up and account connection recovery — 19 November 2026

This is a current-release backport, independent of the larger GUI v157 migration. It does not change provider subscriptions, cloud admission limits, owner exemptions, device pairing or the selected account policy.

## Result

An existing cloud chat with a saved model/capability catalog can save a follow-up while its sandbox is reconnecting, including after Stop paused its queue. A newly saved prompt is acknowledged locally before the wake completes. Delivery still checks the live Core and uses the original request ID. Error-state retries retain their existing validation requirements.

A codeless Core 401, 404 or 410 can mean that the sandbox's saved address or token expired. Delivery forgets that address and asks the authenticated website for it again, up to three times, rather than repeatedly sending to the same dead endpoint. Pending commands are not marked refused during those bounded retries. A new explicit send permits another recovery attempt.

The periodic delivery timer does not enqueue additional attempts behind an already-running one. New user commands still schedule delivery, so coalescing idle timer ticks does not drop messages.

Changing the platform account, website or desktop token invalidates cached sandbox connections before and after saving the new connection. Requests verify the current account and connection generation after their response arrives. A late response is discarded even after A → B → A. A stale wake cannot replace a new wake's bookkeeping or publish its old address into the new connection.

The sign-in callback retains its SegmentDock return action and omits the server implementation footer.

## Verification

- 52 server regressions pass across delivery recovery, original-prompt quota recovery, catalog freshness, account pairing/callback, delegation and admission retries.
- Three added regressions exercise an outstanding delivery across timer ticks; a paused message saved before its held wake, followed by two stale-address replies and one successful delivery, then a token renewal; and a delayed account response across A → B → A.
- Combined app build/typecheck passed 57 tasks. The final server and packaged-app bundle build/typecheck passed four tasks after the final source changes.
- Requests use disposable profiles and synthetic credentials. No real user conversation is copied into a preview.

The Linux package passed isolated Electron startup/preload and offline npm install/update smoke checks. Commit `27440c00` is staged at `releases/107-27440c00-cloud-recovery-20261119/AppDir`; the stable launcher selects it for the next normal launch. The current desktop remains on `54a9c0ab` because it has active/pending chats. Installation hashes and the rollback target are recorded in the parent project’s `outputs/browser-crash-recovery-20261119/recovery-install.json`. The physical phone is offline in both Mobile CLI and Tailscale at the last check; this is not a claim of phone reconnection acceptance.

The separate v157 candidate has resolved merge conflicts and passing Core/Codex suites, but its broader cloud regression, backend/Core composed acceptance and native packaging gates are separate. Do not describe this backport as the full v157 upgrade.
