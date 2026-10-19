//! A rejected first start has no session, receipt, turn, or prompt to continue.
//! This short-lived proof permits only an idle checkpoint and stopped rebind.
use super::*;
use std::io::Read;

const PROOF_LIFETIME: Duration = Duration::from_secs(60);
const CHECK_TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StartupQuotaInput {
    pub session: String,
    pub request: String,
    pub model: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum StartupQuotaKind {
    #[serde(rename = "startup")]
    Startup,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StartupQuotaProof {
    pub kind: StartupQuotaKind,
    pub session: String,
    pub request: String,
    pub model: String,
    pub revision: String,
    pub nonce: String,
}

pub(super) struct StartupQuota {
    proof: StartupQuotaProof,
    sequence: u64,
    observed: Instant,
    prepared: bool,
}

impl StartupQuotaInput {
    fn valid(&self) -> bool {
        crate::workspace::valid_id(&self.request).is_ok()
            && crate::workspace::valid_id(&self.session).is_ok()
            && self.session == format!("cr_{}", self.request)
            && !self.model.is_empty()
            && self.model.len() <= 200
            && !self.model.chars().any(char::is_control)
    }
}

impl StartupQuotaProof {
    fn input(&self) -> StartupQuotaInput {
        StartupQuotaInput {
            session: self.session.clone(),
            request: self.request.clone(),
            model: self.model.clone(),
        }
    }

    fn valid(&self) -> bool {
        self.input().valid()
            && self.revision == crate::COMMIT
            && self.nonce.len() == 64
            && self
                .nonce
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    }
}

impl StartupQuota {
    fn current(&self, proof: &StartupQuotaProof, sequence: u64) -> bool {
        self.proof == *proof
            && self.sequence == sequence
            && (self.prepared || self.observed.elapsed() < PROOF_LIFETIME)
    }
}

impl Manager {
    pub fn startup_quota_capability() -> Value {
        json!({"version":1,"revision":crate::COMMIT})
    }

    fn startup_quota_local(&self, local: &Local, input: &StartupQuotaInput) -> Result<()> {
        if self.is_stopping() {
            return Err(Error::Conflict("service is stopping"));
        }
        if local.sessions.contains_key(&input.session) {
            return Err(Error::Conflict("startup quota session already exists"));
        }
        if !self.config.harnesses.contains_key(&runtime::Kind::Codex) {
            return Err(Error::Conflict("harness is not configured"));
        }
        Ok(())
    }

    async fn startup_quota_fresh(&self, input: &StartupQuotaInput) -> Result<()> {
        // verify bypasses the UI's 15-second account cache and does not call
        // continue_limited. A read must never enqueue work as a side effect here.
        let (history, status) = tokio::time::timeout(CHECK_TIMEOUT, async {
            tokio::join!(
                self.history.absent(&input.session),
                self.codex_auth.verify(&self.config),
            )
        })
        .await
        .map_err(|_| Error::Conflict("startup quota check timed out"))?;
        if !history.map_err(|_| Error::Conflict("startup quota history unavailable"))? {
            return Err(Error::Conflict("startup quota session already exists"));
        }
        if status.state != "limited" {
            return Err(Error::Conflict("startup quota limit is not confirmed"));
        }
        Ok(())
    }

    pub async fn codex_startup_quota(&self, input: StartupQuotaInput) -> Result<Value> {
        if !input.valid() {
            return Err(Error::Conflict("invalid startup quota proof"));
        }
        let sequence = {
            let local = self.local.lock().unwrap();
            self.startup_quota_local(&local, &input)?;
            if local.draining {
                return Err(Error::Conflict("service is draining"));
            }
            local.journal.last()
        };
        self.startup_quota_fresh(&input).await?;
        let mut bytes = [0u8; 32];
        std::fs::File::open("/dev/urandom")?.read_exact(&mut bytes)?;
        let mut local = self.local.lock().unwrap();
        self.startup_quota_local(&local, &input)?;
        if local.draining || local.journal.last() != sequence {
            return Err(Error::Conflict("startup quota proof changed"));
        }
        let previous = local
            .startup_quota
            .as_ref()
            .filter(|saved| saved.proof.input() == input && saved.current(&saved.proof, sequence))
            .map(|saved| (saved.proof.clone(), saved.observed));
        let (proof, observed) = previous.unwrap_or_else(|| {
            (
                StartupQuotaProof {
                    kind: StartupQuotaKind::Startup,
                    session: input.session,
                    request: input.request,
                    model: input.model,
                    revision: crate::COMMIT.into(),
                    nonce: bytes.iter().map(|b| format!("{b:02x}")).collect(),
                },
                Instant::now(),
            )
        });
        local.startup_quota = Some(StartupQuota {
            proof: proof.clone(),
            sequence,
            observed,
            prepared: false,
        });
        Ok(json!({"version":1,"revision":crate::COMMIT,"complete":true,
            "safeToRestart":self.quota_restart_safe(&local),"proof":proof}))
    }

    fn check_startup_quota(&self, local: &Local, proof: &StartupQuotaProof) -> Result<()> {
        self.startup_quota_local(local, &proof.input())?;
        let saved = local
            .startup_quota
            .as_ref()
            .filter(|saved| saved.current(proof, local.journal.last()))
            .ok_or(Error::Conflict("startup quota proof changed"))?;
        if (local.draining && !saved.prepared) || !self.quota_restart_safe(local) {
            return Err(Error::Conflict("quota recovery must wait for other work"));
        }
        Ok(())
    }

    pub async fn prepare_codex_startup_quota(&self, proof: &StartupQuotaProof) -> Result<Value> {
        if !proof.valid() {
            return Err(Error::Conflict("invalid startup quota proof"));
        }
        {
            let local = self.local.lock().unwrap();
            self.check_startup_quota(&local, proof)?;
            if local
                .startup_quota
                .as_ref()
                .is_some_and(|saved| saved.prepared)
            {
                return Ok(json!({"prepared":true,"proof":proof,
                    "processes":self.quota_processes(&local)?}));
            }
        }
        self.startup_quota_fresh(&proof.input()).await?;
        let mut local = self.local.lock().unwrap();
        // The same mutex protects accepted session commands and terminal opens.
        // New work, cancellation, or a different observation during I/O wins.
        self.check_startup_quota(&local, proof)?;
        let processes = self.quota_processes(&local)?;
        local.draining = true;
        local.startup_quota.as_mut().unwrap().prepared = true;
        local.save_snapshot();
        Ok(json!({"prepared":true,"proof":proof,"processes":processes}))
    }

    pub fn cancel_codex_startup_quota(&self, proof: &StartupQuotaProof) -> Result<Value> {
        if !proof.valid() {
            return Err(Error::Conflict("invalid startup quota proof"));
        }
        let mut local = self.local.lock().unwrap();
        if local
            .startup_quota
            .as_ref()
            .is_some_and(|saved| saved.proof == *proof)
            && local.startup_quota.take().unwrap().prepared
        {
            local.draining = false;
        }
        // No history/auth call: cancellation must release its exact owned drain
        // even when the network fails, credentials change, or new Stop wins.
        Ok(json!({"released":true}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn proof() -> StartupQuotaProof {
        StartupQuotaProof {
            kind: StartupQuotaKind::Startup,
            session: "cr_first".into(),
            request: "first".into(),
            model: "fixture".into(),
            revision: crate::COMMIT.into(),
            nonce: "a".repeat(64),
        }
    }

    #[test]
    fn expired_unprepared_proof_cannot_authorize_later_checkpoint() {
        let proof = proof();
        let mut saved = StartupQuota {
            proof: proof.clone(),
            sequence: 3,
            observed: Instant::now() - PROOF_LIFETIME,
            prepared: false,
        };
        assert!(!saved.current(&proof, 3));
        saved.observed = Instant::now();
        assert!(saved.current(&proof, 3));
        assert!(!saved.current(&proof, 4));
    }

    #[test]
    fn prepared_guard_has_no_timer_release_and_newer_commands_still_invalidate_it() {
        let proof = proof();
        let saved = StartupQuota {
            proof: proof.clone(),
            sequence: 3,
            observed: Instant::now() - PROOF_LIFETIME,
            prepared: true,
        };
        assert!(saved.current(&proof, 3));
        assert!(!saved.current(&proof, 4));
        let mut other = proof.clone();
        other.nonce = "b".repeat(64);
        assert!(!saved.current(&other, 3));
    }

    #[test]
    fn proof_requires_exact_start_identity_revision_and_nonce() {
        let proof = proof();
        assert!(proof.valid());
        for mut bad in [proof.clone(), proof.clone(), proof.clone(), proof.clone()]
            .into_iter()
            .enumerate()
        {
            match bad.0 {
                0 => bad.1.session = "first".into(),
                1 => bad.1.revision = "other-build".into(),
                2 => bad.1.nonce = "A".repeat(64),
                _ => bad.1.nonce = "a".repeat(63),
            }
            assert!(!bad.1.valid());
        }
    }

    #[tokio::test]
    async fn stopping_refuses_current_proof_and_process_admission() {
        let root = std::env::temp_dir().join(format!(
            "startup-quota-stop-{}-{}",
            std::process::id(),
            now_ms()
        ));
        std::fs::create_dir_all(&root).unwrap();
        let config = Config {
            listen: "127.0.0.1:0".parse().unwrap(),
            token: String::new(),
            state_dir: root.join("state"),
            repository: root.clone(),
            api_url: None,
            store: "fixture".into(),
            instance: None,
            account_home: root.clone(),
            default_harness: runtime::Kind::Codex,
            harnesses: [(
                runtime::Kind::Codex,
                crate::config::HarnessConfig {
                    binary: "/bin/false".into(),
                    home: root.clone(),
                    model: "fixture".into(),
                    provider: None,
                },
            )]
            .into(),
            storage: None,
            rpc_timeout: Duration::from_secs(1),
            diagnostic_upload: Duration::from_secs(1),
        };
        let manager = Manager::open(config).unwrap();
        let proof = proof();
        {
            let mut local = manager.local.lock().unwrap();
            local.startup_quota = Some(StartupQuota {
                proof: proof.clone(),
                sequence: local.journal.last(),
                observed: Instant::now(),
                prepared: false,
            });
            assert!(manager.check_startup_quota(&local, &proof).is_ok());
            manager.stopping.store(true, Ordering::Relaxed);
            assert!(matches!(
                manager.check_startup_quota(&local, &proof),
                Err(Error::Conflict("service is stopping"))
            ));
        }
        assert!(
            manager
                .admit_work(|| -> io::Result<()> { panic!("work started while stopping") })
                .is_err()
        );
        manager.shutdown().await;
        drop(manager);
        std::fs::remove_dir_all(root).unwrap();
    }
}
