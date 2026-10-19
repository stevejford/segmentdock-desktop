//! Exact, metadata-only recovery of a terminal Codex subscription limit.
//! Credentials remain the host's stopped-provisioning responsibility. This API
//! never imports an account, replays the failed request, or resumes other sessions.
use super::*;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct QuotaProof {
    pub session: String,
    pub sequence: u64,
    pub request: String,
    pub user_epoch: u64,
    pub model: String,
    pub parent: Option<String>,
    pub revision: String,
}

impl QuotaProof {
    pub fn continuation_id(&self) -> String {
        format!("quota_{}_{}", self.sequence, self.user_epoch)
    }
}

impl Session {
    /// A historical quota event alone is insufficient. The exact request must
    /// have terminated and no later user command may have changed its intent.
    fn current_quota(&self) -> Option<&QuotaProof> {
        let proof = self.quota_limit.as_ref()?;
        let receipt = self.receipts.get(&proof.request)?;
        (self.harness == runtime::Kind::Codex
            && self.usage_limited
            && proof.session == self.session_id
            && proof.revision == crate::COMMIT
            && proof.user_epoch == self.quota_user_epoch
            && self.model.as_ref() == Some(&proof.model)
            && self.parent_session == proof.parent
            && receipt.state == "failed"
            && self.current_request.is_none()
            && self.queue.is_empty()
            && !self.queue_paused
            && !self.storage_paused
            && !self.compacting
            && !self.archived
            && self.close_request.is_none()
            && self.rewind_request.is_none()
            && !self.interrupt_pending()
            && matches!(self.state.as_str(), "idle" | "sleeping" | "suspended"))
        .then_some(proof)
    }
}

impl Manager {
    /// This is advertised by the running binary, never by a website feature flag.
    pub fn quota_recovery_capability() -> Value {
        json!({"version":1,"revision":crate::COMMIT})
    }

    pub(super) fn quota_restart_safe(&self, local: &Local) -> bool {
        if self.is_stopping()
            || self.storage.blocks()
            || !local.journal.writable()
            || self.teleports.busy()
            || super::relay::report_pending(local)
        {
            return false;
        }
        let terminals = self.terminals.summary();
        if terminals["open"] != 0
            || terminals["lastActivity"]
                .as_u64()
                .is_some_and(|at| now_ms().saturating_sub(at) < 60_000)
        {
            return false;
        }
        local.sessions.values().all(|s| {
            if s.handle.is_some() {
                // Missing process observations are uncertainty, not proof that
                // no background child would be interrupted by a checkpoint.
                local.can_sleep(&s.session_id)
                    && s.awake
                        .and_then(|a| a.processes)
                        .zip(s.handle.as_ref().and_then(|h| h.process_count()))
                        .is_some_and(|(baseline, current)| current <= baseline)
            } else {
                !s.busy()
                    && !s.compacting
                    && s.rewind_request.is_none()
                    && !s.interrupt_pending()
                    && (s.close_request.is_none() || s.state == "closed")
            }
        })
    }

    pub fn codex_quota(&self) -> Value {
        let local = self.local.lock().unwrap();
        let limits: Vec<_> = local
            .sessions
            .values()
            .filter_map(Session::current_quota)
            .take(33)
            .collect();
        // A bounded complete set. Never silently select from a truncated list.
        let complete = limits.len() <= 32;
        json!({"version":1,"revision":crate::COMMIT,"complete":complete,
            "safeToRestart":complete && self.quota_restart_safe(&local),
            "limits":if complete { limits } else { Vec::new() }})
    }

    pub fn prepare_codex_quota(&self, proof: &QuotaProof) -> Result<Value> {
        let mut local = self.local.lock().unwrap();
        let session = local.sessions.get(&proof.session).ok_or(Error::NotFound)?;
        if session.current_quota() != Some(proof) {
            return Err(Error::Conflict("quota recovery proof changed"));
        }
        if (local.draining && local.quota_preparing.as_ref() != Some(proof))
            || !self.quota_restart_safe(&local)
        {
            return Err(Error::Conflict("quota recovery must wait for other work"));
        }
        let processes = self.quota_processes(&local)?;
        // Ordinary stop/close/cancel commands remain permitted. Their durable
        // user epoch invalidates continuation after the checkpoint is restored.
        local.draining = true;
        local.quota_preparing = Some(proof.clone());
        local.save_snapshot();
        Ok(json!({"prepared":true,"proof":proof,"processes":processes}))
    }

    pub(super) fn quota_processes(&self, local: &Local) -> Result<Vec<Value>> {
        // Linux-only root-controller proof: every UID process must still be one
        // of Core or the idle contained harnesses. Untracked VM commands, preview
        // servers and escaped children are rejected by the root controller.
        let mut pids = vec![std::process::id() as i32];
        for s in local.sessions.values() {
            if let Some(handle) = &s.handle {
                pids.extend(
                    handle
                        .process_ids()
                        .ok_or(Error::Conflict("workload identity unavailable"))?,
                );
            }
        }
        pids.sort_unstable();
        pids.dedup();
        pids.into_iter()
            .map(|pid| {
                let raw = std::fs::read_to_string(format!("/proc/{pid}/stat"))
                    .map_err(|_| Error::Conflict("workload identity unavailable"))?;
                let start = raw
                    .rsplit_once(')')
                    .and_then(|(_, tail)| tail.split_whitespace().nth(19))
                    .and_then(|v| v.parse::<u64>().ok())
                    .ok_or(Error::Conflict("workload identity unavailable"))?;
                Ok(json!({"pid":pid,"start":start}))
            })
            .collect::<Result<_>>()
    }

    pub fn cancel_codex_quota(&self, proof: &QuotaProof) -> Value {
        let mut local = self.local.lock().unwrap();
        if local.quota_preparing.as_ref() == Some(proof) {
            local.quota_preparing = None;
            local.draining = false;
        }
        json!({"released":true})
    }

    pub fn continue_codex_quota(self: &Arc<Self>, proof: QuotaProof) -> Result<Receipt> {
        let id = proof.session.clone();
        self.command(
            &id,
            proof.continuation_id(),
            "prompt",
            json!({
                "text":"keep working", "quota_recovery":proof
            }),
        )
    }

    /// Called under command()'s existing journal lock, before the one durable
    /// prompt receipt is appended. retry() runs first and never appends twice.
    pub(super) fn check_quota_continuation(
        session: &Session,
        request: &str,
        input: &Value,
    ) -> Result<()> {
        let Some(value) = input.get("quota_recovery") else {
            return Ok(());
        };
        let proof: QuotaProof = serde_json::from_value(value.clone())
            .map_err(|_| Error::Conflict("invalid quota recovery proof"))?;
        if request != proof.continuation_id() || session.current_quota() != Some(&proof) {
            return Err(Error::Conflict("quota recovery proof changed"));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(0);
    fn local() -> (std::path::PathBuf, Local) {
        let path = std::env::temp_dir().join(format!(
            "quota-proof-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        (path.clone(), Local::open(&path).unwrap())
    }
    fn receipt(id: &str, command: &str, state: &str, input: Value) -> Value {
        json!({"request_id":id,"command":command,"state":state,"input":input,"model":"fixed-model"})
    }
    fn failed(local: &mut Local, terminal: bool) -> Option<QuotaProof> {
        local
            .append(
                "session",
                "receipt",
                receipt("start", "start", "accepted", json!({"harness":"codex"})),
                None,
            )
            .unwrap();
        local
            .append(
                "session",
                "receipt",
                receipt(
                    "original",
                    "prompt",
                    "accepted",
                    json!({"text":"synthetic task"}),
                ),
                None,
            )
            .unwrap();
        local
            .append(
                "session",
                "state",
                json!({"state":"running","request_id":"original","turn_id":"turn"}),
                None,
            )
            .unwrap();
        local
            .append(
                "session",
                if terminal {
                    "codex_quota_terminal"
                } else {
                    "usage_limited"
                },
                json!({"harness":"codex","quotaRevision":crate::COMMIT}),
                None,
            )
            .unwrap();
        local
            .append(
                "session",
                "receipt",
                receipt(
                    "original",
                    "prompt",
                    if terminal { "failed" } else { "completed" },
                    json!({"text":"synthetic task"}),
                ),
                None,
            )
            .unwrap();
        local
            .append("session", "state", json!({"state":"idle"}), None)
            .unwrap();
        local.sessions["session"].current_quota().cloned()
    }
    #[test]
    fn advisory_usage_limit_then_success_is_not_terminal_quota() {
        let (path, mut local) = local();
        assert!(failed(&mut local, false).is_none());
        drop(local);
        fs::remove_dir_all(path).unwrap();
    }
    #[test]
    fn terminal_proof_survives_snapshot_restart_without_original_replay() {
        let (path, mut local) = local();
        let proof = failed(&mut local, true).unwrap();
        local.save_snapshot();
        drop(local);
        let recovered = Local::open(&path).unwrap();
        assert_eq!(recovered.sessions["session"].current_quota(), Some(&proof));
        assert!(recovered.sessions["session"].queue.is_empty());
        drop(recovered);
        fs::remove_file(path.join("snapshot.json")).unwrap();
        assert_eq!(
            Local::open(&path).unwrap().sessions["session"].current_quota(),
            Some(&proof)
        );
        fs::remove_dir_all(path).unwrap();
    }
    #[test]
    fn newer_stop_resume_prompt_and_model_change_fence_old_proof() {
        for command in ["stop", "resume", "prompt"] {
            let (path, mut local) = local();
            let proof = failed(&mut local, true).unwrap();
            local
                .append(
                    "session",
                    "receipt",
                    receipt("newer", command, "accepted", json!({"text":"new intent"})),
                    None,
                )
                .unwrap();
            assert!(
                Manager::check_quota_continuation(
                    &local.sessions["session"],
                    &proof.continuation_id(),
                    &json!({"quota_recovery":proof})
                )
                .is_err()
            );
            drop(local);
            fs::remove_dir_all(path).unwrap();
        }
        let (path, mut local) = local();
        let proof = failed(&mut local, true).unwrap();
        local.sessions.get_mut("session").unwrap().model = Some("different".into());
        assert!(local.sessions["session"].current_quota().is_none());
        drop(local);
        fs::remove_dir_all(path).unwrap();
        assert_eq!(proof.model, "fixed-model");
    }
    #[test]
    fn exact_continuation_receipt_retries_before_changed_proof_and_never_requeues() {
        let (path, mut local) = local();
        let proof = failed(&mut local, true).unwrap();
        let id = proof.continuation_id();
        let input = json!({"text":"keep working","quota_recovery":proof});
        assert!(Manager::check_quota_continuation(&local.sessions["session"], &id, &input).is_ok());
        local
            .append(
                "session",
                "receipt",
                receipt(&id, "prompt", "accepted", input.clone()),
                None,
            )
            .unwrap();
        assert!(local.sessions["session"].current_quota().is_none());
        assert!(
            Manager::retry(&local.sessions["session"], &id, "prompt", &input)
                .unwrap()
                .is_some()
        );
        assert_eq!(local.sessions["session"].queue, vec![id.clone()]);
        assert!(
            Manager::retry(
                &local.sessions["session"],
                &id,
                "prompt",
                &json!({"text":"original replay"})
            )
            .is_err()
        );
        drop(local);
        fs::remove_dir_all(path).unwrap();
    }
    #[test]
    fn legacy_or_different_binary_terminal_record_does_not_invent_current_proof() {
        let (path, mut local) = local();
        failed(&mut local, true);
        local
            .append(
                "session",
                "state",
                json!({"state":"running","request_id":"original"}),
                None,
            )
            .unwrap();
        local
            .append(
                "session",
                "codex_quota_terminal",
                json!({"harness":"codex","quotaRevision":"old-build"}),
                None,
            )
            .unwrap();
        local
            .append("session", "state", json!({"state":"idle"}), None)
            .unwrap();
        assert!(local.sessions["session"].current_quota().is_none());
        drop(local);
        fs::remove_dir_all(path).unwrap();
    }
}
