//! Agent-only discovery for providers configured in this sandbox, not a login or quota assertion.
use super::{
    Manager,
    children::CHILD_HARNESSES,
    thread::{Failure, caller, fail},
};
use crate::{
    preview::Peer,
    runtime::{Kind, Model},
};
use axum::{
    Json, Router,
    extract::{ConnectInfo, Path, State},
    http::StatusCode,
    routing::get,
};
use serde_json::{Value, json};
use std::{io, sync::Arc};

const USAGE: &str = "room-cli provider list [--json]
room-cli provider models [PROVIDER_ID] [--json]
Lists only providers configured for cloud children in this sandbox. Models default to the current thread's provider.
Configured does not mean signed in or quota available. Authentication is reported as unknown; model catalogs can be unavailable.
Output is JSON. Discovery never signs in, switches accounts, or starts an agent turn.";

#[derive(Debug, PartialEq, Eq)]
enum Command {
    Help,
    List,
    Models(Option<Kind>),
}

fn kind(id: &str) -> Option<Kind> {
    serde_json::from_value(json!(id))
        .ok()
        .filter(|kind| CHILD_HARNESSES.contains(kind))
}

fn parse(args: &[String]) -> Result<Command, &'static str> {
    let Some(action) = args.first().map(String::as_str) else {
        return Ok(Command::Help);
    };
    if args.len() == 1 && matches!(action, "--help" | "-h" | "help") {
        return Ok(Command::Help);
    }
    if !matches!(action, "list" | "models") {
        return Err("Expected provider list or models");
    }
    let (mut provider, mut json, mut help) = (None, false, false);
    for arg in &args[1..] {
        match arg.as_str() {
            "--json" if !json => json = true,
            "--help" | "-h" if !help => help = true,
            id if !id.starts_with('-') && action == "models" && provider.is_none() => {
                provider = Some(kind(id).ok_or("Unknown or unsupported cloud child provider")?);
            }
            _ => return Err("Unsupported or repeated provider argument"),
        }
    }
    Ok(if help {
        Command::Help
    } else if action == "list" {
        Command::List
    } else {
        Command::Models(provider)
    })
}

fn configured(m: &Manager) -> Value {
    let providers: Vec<_> = m
        .config
        .harnesses
        .iter()
        .filter(|(kind, _)| CHILD_HARNESSES.contains(kind))
        .map(|(kind, profile)| {
            json!({"id":kind,"configured":true,"authentication":"unknown",
            "defaultModel":profile.model,"catalogState":"not_requested"})
        })
        .collect();
    json!({"scope":"current_sandbox","providers":providers})
}

fn catalog(kind: Kind, models: Option<&[Model]>) -> Value {
    let visible = models.map(|models| {
        models
            .iter()
            .filter(|model| !model.hidden)
            .collect::<Vec<_>>()
    });
    json!({"scope":"current_sandbox","provider":kind,"authentication":"unknown",
        "catalogState":if visible.is_some() {"available"} else {"unavailable"},"models":visible})
}

pub(crate) fn agent_routes() -> Router<Arc<Manager>> {
    Router::new()
        .route("/providers", get(list))
        .route("/providers/models", get(current_models))
        .route("/providers/{id}/models", get(provider_models))
}

async fn list(
    State(m): State<Arc<Manager>>,
    ConnectInfo(peer): ConnectInfo<Peer>,
) -> Result<Json<Value>, Failure> {
    caller(&m, peer, "provider list")?;
    Ok(Json(configured(&m)))
}

async fn current_models(
    State(m): State<Arc<Manager>>,
    ConnectInfo(peer): ConnectInfo<Peer>,
) -> Result<Json<Value>, Failure> {
    let session = caller(&m, peer, "provider models")?;
    let kind = m
        .local
        .lock()
        .unwrap()
        .sessions
        .get(&session)
        .map(|s| s.harness)
        .ok_or_else(|| fail(StatusCode::NOT_FOUND, "Current thread is unavailable"))?;
    read_models(&m, kind).await
}

async fn provider_models(
    State(m): State<Arc<Manager>>,
    ConnectInfo(peer): ConnectInfo<Peer>,
    Path(id): Path<String>,
) -> Result<Json<Value>, Failure> {
    caller(&m, peer, "provider models")?;
    let kind = kind(&id).ok_or_else(|| {
        fail(
            StatusCode::BAD_REQUEST,
            "Unknown or unsupported cloud child provider",
        )
    })?;
    read_models(&m, kind).await
}

async fn read_models(m: &Manager, kind: Kind) -> Result<Json<Value>, Failure> {
    if !CHILD_HARNESSES.contains(&kind) || !m.config.harnesses.contains_key(&kind) {
        return Err(fail(
            StatusCode::NOT_FOUND,
            "Provider is not configured for cloud children in this sandbox",
        ));
    }
    let models = m.model_catalog(kind).await.ok();
    Ok(Json(catalog(kind, models.as_deref())))
}

pub async fn cli(args: &[String]) -> io::Result<i32> {
    let command = match parse(args) {
        Ok(command) => command,
        Err(error) => {
            eprintln!("{error}\n{USAGE}");
            return Ok(2);
        }
    };
    let path = match command {
        Command::Help => {
            println!("{USAGE}");
            return Ok(0);
        }
        Command::List => "/providers".to_owned(),
        Command::Models(None) => "/providers/models".to_owned(),
        Command::Models(Some(provider)) => format!(
            "/providers/{}/models",
            serde_json::to_value(provider).unwrap().as_str().unwrap()
        ),
    };
    let answer = crate::mac::request(crate::mac::SOCKET, "GET", &path, None).await?;
    println!("{answer}");
    Ok(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::{Config, HarnessConfig};
    use std::{
        fs,
        path::PathBuf,
        time::{Duration, SystemTime},
    };

    fn words(args: &[&str]) -> Vec<String> {
        args.iter().map(|arg| (*arg).into()).collect()
    }

    #[test]
    fn provider_arguments_reject_unsupported_flags_and_extra_values() {
        assert_eq!(parse(&words(&["list", "--json"])), Ok(Command::List));
        assert_eq!(parse(&words(&["models"])), Ok(Command::Models(None)));
        assert_eq!(
            parse(&words(&["models", "--json", "codex"])),
            Ok(Command::Models(Some(Kind::Codex)))
        );
        assert_eq!(
            parse(&words(&["models", "claude-code", "--help"])),
            Ok(Command::Help)
        );
        for args in [
            vec!["list", "codex"],
            vec!["list", "--json", "--json"],
            vec!["models", "codex", "pi"],
            vec!["models", "--restart"],
            vec!["models", "cursor"],
            vec!["models", "made-up"],
            vec!["list", "--machine", "cloud"],
        ] {
            assert!(parse(&words(&args)).is_err(), "{args:?}");
        }
    }

    #[test]
    fn model_projection_hides_internal_entries_and_preserves_unknown_catalogs() {
        let models = [
            Model {
                model: "visible".into(),
                reasoning_levels: vec!["low".into()],
                hidden: false,
            },
            Model {
                model: "hidden".into(),
                reasoning_levels: vec![],
                hidden: true,
            },
        ];
        let visible = catalog(Kind::Codex, Some(&models));
        assert_eq!(
            visible["models"],
            json!([{"model":"visible","reasoning_levels":["low"]}])
        );
        assert_eq!(visible["authentication"], "unknown");
        assert_eq!(catalog(Kind::Pi, None)["models"], Value::Null);
        assert_eq!(catalog(Kind::Pi, None)["catalogState"], "unavailable");
        assert_eq!(catalog(Kind::Codex, Some(&[]))["models"], json!([]));
        assert_eq!(
            serde_json::to_value(&models[1]).unwrap()["hidden"],
            Value::Null
        );
    }

    struct Directory(PathBuf);
    impl Drop for Directory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[tokio::test]
    async fn provider_routes_require_agent_uid_and_thread_identity_before_discovery() {
        let dir = Directory(std::env::temp_dir().join(
            format!("cloudroom-provider-{}-{}",std::process::id(),
            SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap().as_nanos()),
        ));
        fs::create_dir_all(dir.0.join("state/previews")).unwrap();
        fs::write(
            dir.0.join("state/previews/setup.json"),
            serde_json::to_vec(&json!({
                "socket":dir.0.join("preview.sock"),"host":null,"agent_uid":12345,"tunnel":true,
            }))
            .unwrap(),
        )
        .unwrap();
        let profile = HarnessConfig {
            binary: "must-not-run".into(),
            home: dir.0.clone(),
            model: "configured-only".into(),
            provider: None,
        };
        let m = Manager::open(Config {
            listen: "127.0.0.1:0".parse().unwrap(),
            token: String::new(),
            state_dir: dir.0.join("state"),
            repository: dir.0.clone(),
            api_url: None,
            store: "fixture".into(),
            instance: None,
            account_home: dir.0.clone(),
            default_harness: Kind::Codex,
            harnesses: [(Kind::Codex, profile.clone()), (Kind::Cursor, profile)].into(),
            storage: None,
            rpc_timeout: Duration::from_secs(1),
            diagnostic_upload: Duration::from_secs(1),
        })
        .unwrap();
        assert_eq!(configured(&m)["providers"].as_array().unwrap().len(), 1);
        assert_eq!(configured(&m)["providers"][0]["authentication"], "unknown");
        let pid = i32::try_from(std::process::id()).unwrap();
        for peer in [Peer(None, None), Peer(Some(0), Some(pid))] {
            assert_eq!(
                list(State(m.clone()), ConnectInfo(peer))
                    .await
                    .unwrap_err()
                    .0,
                StatusCode::FORBIDDEN
            );
            assert_eq!(
                current_models(State(m.clone()), ConnectInfo(peer))
                    .await
                    .unwrap_err()
                    .0,
                StatusCode::FORBIDDEN
            );
            assert_eq!(
                provider_models(State(m.clone()), ConnectInfo(peer), Path("codex".into()))
                    .await
                    .unwrap_err()
                    .0,
                StatusCode::FORBIDDEN
            );
        }
        for peer in [Peer(Some(12345), None), Peer(Some(12345), Some(pid))] {
            assert_eq!(
                list(State(m.clone()), ConnectInfo(peer))
                    .await
                    .unwrap_err()
                    .0,
                StatusCode::CONFLICT
            );
            assert_eq!(
                current_models(State(m.clone()), ConnectInfo(peer))
                    .await
                    .unwrap_err()
                    .0,
                StatusCode::CONFLICT
            );
            assert_eq!(
                provider_models(State(m.clone()), ConnectInfo(peer), Path("codex".into()))
                    .await
                    .unwrap_err()
                    .0,
                StatusCode::CONFLICT
            );
        }
        assert!(m.codex_models.lock().await.is_none());
        assert!(m.local.lock().unwrap().sessions.is_empty());
        assert_eq!(
            read_models(&m, Kind::Pi).await.unwrap_err().0,
            StatusCode::NOT_FOUND
        );
        *m.codex_models.lock().await = Some((
            std::time::Instant::now(),
            vec![
                Model {
                    model: "cached-visible".into(),
                    reasoning_levels: vec![],
                    hidden: false,
                },
                Model {
                    model: "cached-hidden".into(),
                    reasoning_levels: vec![],
                    hidden: true,
                },
            ],
        ));
        let response = read_models(&m, Kind::Codex).await.unwrap();
        assert_eq!(
            response.0["models"],
            json!([{"model":"cached-visible","reasoning_levels":[]}])
        );
        assert!(m.local.lock().unwrap().sessions.is_empty());
    }
}
