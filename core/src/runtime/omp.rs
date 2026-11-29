//! Oh My Pi 18.5 over ACP. Catalogs and native sessions belong to the pinned CLI.
use super::{Handle, Model, Resume, command as child_command, cursor};
use crate::{
    config::{Config, HarnessConfig},
    workspace::storage::Guard,
};
use serde_json::{Value, json};
use std::{
    collections::BTreeSet,
    fs,
    io::{self, BufRead, Read},
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::{io::AsyncReadExt, process::Command};

pub(super) const OMP: cursor::Flavor = cursor::Flavor {
    harness: "omp",
    name: "omp",
    native_path: |home, _| home.join("sessions"),
    valid_id: cursor::valid_id,
    capture: false,
    notices: &[],
    replay: false,
    explain_stops: true,
    empty_turn: None,
    cumulative_text: false,
};

fn invalid(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, message)
}

fn base_command(config: &Config, profile: &HarnessConfig) -> io::Result<Command> {
    if profile.home.canonicalize()? != config.account_home.join(".omp/agent").canonicalize()? {
        return Err(invalid(
            "omp home must belong to the configured agent account",
        ));
    }
    let mut command = child_command(&profile.binary, config);
    // OMP can relocate even its default agent directory through XDG or named profiles.
    // Cloud's imported credential DB and durable sessions have one fixed managed home.
    for name in [
        "OMP_PROFILE",
        "PI_PROFILE",
        "XDG_DATA_HOME",
        "XDG_STATE_HOME",
        "XDG_CACHE_HOME",
        "PI_CODING_AGENT_SESSION_DIR",
        "PI_CONFIG_FILES",
    ] {
        command.env_remove(name);
    }
    command
        .env("PI_CONFIG_DIR", ".omp")
        .env("PI_CODING_AGENT_DIR", &profile.home);
    Ok(command)
}

pub(super) fn command(config: &Config, profile: &HarnessConfig) -> io::Result<Command> {
    let mut command = base_command(config, profile)?;
    command.arg("acp");
    Ok(command)
}

fn offered(state: &Value, option: &str, value: &str) -> bool {
    state["configOptions"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|entry| entry["id"] == option)
        .and_then(|entry| entry["options"].as_array())
        .is_some_and(|options| options.iter().any(|entry| entry["value"] == value))
}

async fn select(
    handle: &Handle,
    id: &str,
    options: Value,
    key: &str,
    value: &str,
) -> io::Result<Value> {
    if !offered(&options, key, value) {
        return Err(invalid(
            "omp does not offer the requested model or thinking level",
        ));
    }
    if cursor::option_value(&options, key) == Some(value) {
        return Ok(options);
    }
    let result = handle
        .call(
            "session/set_config_option",
            json!({"sessionId":id,"configId":key,"value":value}),
        )
        .await?;
    if cursor::option_value(&result, key) != Some(value) {
        return Err(invalid(
            "omp did not confirm the requested model or thinking level",
        ));
    }
    Ok(result)
}

pub(super) async fn start(handle: &Handle) -> io::Result<String> {
    let (id, mut options) = cursor::open(handle, "omp").await?;
    let model = handle.profile.model.as_str();
    if model != "default" {
        options = select(handle, &id, options, "model", model).await?;
    }
    if cursor::option_value(&options, "model").is_none() {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "omp has no available Cloud model; configure its provider credentials in Cloud settings",
        ));
    }
    if let Some(reasoning) = handle.reasoning.as_deref() {
        let value = if reasoning == "none" {
            "off"
        } else {
            reasoning
        };
        select(handle, &id, options, "thinking", value).await?;
    }
    validate_file(
        &handle.profile.home,
        &id,
        &native_path(&handle.profile.home, &id)?,
        handle.file_identity,
    )?;
    Ok(id)
}

fn model_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 256
        && !value.chars().any(|c| c.is_control() || c.is_whitespace())
}

/// `omp models ls --json` returns only the native registry's available models.
fn parse_models(value: Value) -> io::Result<Vec<Model>> {
    let entries = value["models"]
        .as_array()
        .filter(|entries| entries.len() <= 4096)
        .ok_or_else(|| invalid("invalid omp model catalog"))?;
    let mut models = Vec::new();
    let mut seen = BTreeSet::new();
    for entry in entries {
        let provider = entry["provider"]
            .as_str()
            .filter(|s| model_id(s) && !s.contains('/'))
            .ok_or_else(|| invalid("invalid omp provider"))?;
        let id = entry["id"]
            .as_str()
            .filter(|s| model_id(s))
            .ok_or_else(|| invalid("invalid omp model"))?;
        let model = format!("{provider}/{id}");
        if !model_id(&model) || entry["selector"] != model || !seen.insert(model.clone()) {
            return Err(invalid("invalid omp model selector"));
        }
        // ACP always offers Off. Auto is not a desktop reasoning enum; never invent a model's efforts.
        let mut reasoning_levels = vec!["none".to_owned()];
        if let Some(thinking) = entry["thinking"].as_array() {
            for level in thinking {
                let level = level
                    .as_str()
                    .ok_or_else(|| invalid("invalid omp thinking level"))?;
                if ["minimal", "low", "medium", "high", "xhigh", "max", "ultra"].contains(&level)
                    && !reasoning_levels.iter().any(|old| old == level)
                {
                    reasoning_levels.push(level.to_owned());
                }
            }
        } else if !entry["thinking"].is_null() {
            return Err(invalid("invalid omp thinking catalog"));
        }
        models.push(Model {
            model,
            reasoning_levels,
            service_tiers: Vec::new(),
        });
    }
    Ok(models)
}

pub(crate) async fn models(config: &Config, storage: &Guard) -> io::Result<Vec<Model>> {
    let profile = config
        .harnesses
        .get(&super::Kind::Omp)
        .ok_or_else(|| invalid("omp is not configured"))?;
    let mut command = base_command(config, profile)?;
    command
        .args(["models", "ls", "--json"])
        .current_dir(&config.account_home)
        .stdin(Stdio::null())
        .stderr(Stdio::null());
    let (mut child, _workload) = storage.spawn_writer(&mut command)?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| io::Error::other("omp catalog stdout unavailable"))?;
    tokio::time::timeout(Duration::from_secs(30), async {
        let mut bytes = Vec::new();
        stdout.take(1024 * 1024 + 1).read_to_end(&mut bytes).await?;
        if bytes.len() > 1024 * 1024 {
            return Err(invalid("omp model catalog exceeds limit"));
        }
        if !child.wait().await?.success() {
            return Err(io::Error::other("omp model catalog unavailable"));
        }
        parse_models(serde_json::from_slice(&bytes)?)
    })
    .await
    .map_err(|_| io::Error::other("omp model catalog timed out"))?
}

/// OMP names files `<timestamp>_<UUIDv7>.jsonl`, inside one encoded cwd directory.
/// Resolve the existing file; an absent or ambiguous identity never creates a replacement.
pub(super) fn native_path(home: &Path, id: &str) -> io::Result<PathBuf> {
    if !cursor::valid_id(id) {
        return Err(invalid("invalid omp session identity"));
    }
    let root = home.join("sessions");
    if !fs::symlink_metadata(&root)?.file_type().is_dir() {
        return Err(invalid("invalid omp sessions directory"));
    }
    let suffix = format!("_{id}.jsonl");
    let mut found = None;
    let mut count = 0;
    for directory in fs::read_dir(&root)? {
        let directory = directory?;
        count += 1;
        if count > 32768 {
            return Err(invalid("omp session inventory exceeds limit"));
        }
        if !directory.file_type()?.is_dir() {
            continue;
        }
        for entry in fs::read_dir(directory.path())? {
            let entry = entry?;
            count += 1;
            if count > 32768 {
                return Err(invalid("omp session inventory exceeds limit"));
            }
            if entry
                .file_name()
                .to_str()
                .is_some_and(|name| name.ends_with(&suffix))
            {
                if !entry.file_type()?.is_file() || found.is_some() {
                    return Err(invalid("ambiguous or unsafe omp session file"));
                }
                found = Some(entry.path());
            }
        }
    }
    found.ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "omp saved session is missing"))
}

fn validate_file(
    home: &Path,
    id: &str,
    path: &Path,
    identity: super::files::Identity,
) -> io::Result<()> {
    if !cursor::valid_id(id) || native_path(home, id)? != path {
        return Err(invalid("omp native path does not match its session"));
    }
    let file = super::files::open(&home.join("sessions"), path, identity)?;
    // A fixed-width title metadata entry precedes the native session header in 18.5.
    for line in io::BufReader::new(Read::take(file, 64 * 1024))
        .lines()
        .take(3)
    {
        let value: Value = serde_json::from_str(&line?)?;
        if value["type"] == "session" {
            return if value["id"] == id
                && value["cwd"]
                    .as_str()
                    .is_some_and(|cwd| Path::new(cwd).is_absolute())
            {
                Ok(())
            } else {
                Err(invalid("omp session header identity mismatch"))
            };
        }
    }
    Err(invalid("omp native session header is missing"))
}

pub(super) fn validate(
    profile: &HarnessConfig,
    saved: &Resume,
    identity: super::files::Identity,
) -> io::Result<()> {
    validate_file(&profile.home, &saved.id, &saved.path, identity)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ambiguous_native_files_are_never_selected() {
        let home = std::env::temp_dir().join(format!("cloudroom-omp-path-{}", std::process::id()));
        let first = home.join("sessions/first");
        let second = home.join("sessions/second");
        fs::create_dir_all(&first).unwrap();
        fs::create_dir_all(&second).unwrap();
        let id = "01981bc1-1234-7123-8123-123456789abc";
        let name = format!("2026-10-19T00-00-00-000Z_{id}.jsonl");
        fs::write(first.join(&name), b"{}").unwrap();
        assert_eq!(native_path(&home, id).unwrap(), first.join(&name));
        fs::write(second.join(&name), b"{}").unwrap();
        assert!(native_path(&home, id).is_err());
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn catalog_uses_exact_native_selectors_and_supported_efforts() {
        let models = parse_models(json!({"models":[{"provider":"fixture","id":"model","selector":"fixture/model","thinking":["off","auto","high","max"],"private":"not projected"}]})).unwrap();
        assert_eq!(
            serde_json::to_value(models).unwrap(),
            json!([{"model":"fixture/model","reasoning_levels":["none","high","max"]}])
        );
        assert!(parse_models(json!({"models":[]})).unwrap().is_empty());
        for entry in [
            json!({"provider":"a","id":"b","selector":"other/b","thinking":null}),
            json!({"provider":"a","id":"b","selector":"a/b","thinking":true}),
        ] {
            assert!(parse_models(json!({"models":[entry]})).is_err());
        }
    }
}
