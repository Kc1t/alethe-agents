//! Freeway: free models for OpenCode, turned on and off with one global OpenCode plugin file.
//!
//! The Freeway plugin of Alethe only says on, off and which model goes first. The code OpenCode
//! runs is the asset below, never something a plugin sends. It leaves `opencode.json` alone, so
//! deleting the file undoes everything.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::agents::opencode_bridge::{installed_opencode_version, major_version, plugin_dir};
use crate::agents::provider_common::run_blocking;

const PLUGIN_SOURCE: &str = include_str!("../../assets/opencode-plugins/alethe-freeway.js");
const PLUGIN_FILE_NAME: &str = "alethe-freeway.js";
const MANAGED_MARKER: &str = "// alethe-freeway: v";
const CONFIG_PREFIX: &str = "const CONFIG = ";
const STATE_FILE: &str = "freeway/state.json";
/// Plugins in the format of the asset load from OpenCode 2 on.
const MIN_OPENCODE_MAJOR: u32 = 2;
const MAX_ORDER: usize = 40;
const MAX_MODEL_LEN: usize = 160;

/// The `CONFIG` line of the plugin file.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct FreewayConfig {
    /// `provider/model` new sessions start on; the plugin ignores one that is not free.
    model: Option<String>,
    /// What to try next, best first.
    order: Vec<String>,
    /// Only `model` and `order` may be used, so nothing else ever receives the person's code.
    strict: bool,
    state_path: Option<PathBuf>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum OpencodeSupport {
    Ready,
    Outdated,
    Missing,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FreewayStatus {
    enabled: bool,
    opencode: OpencodeSupport,
    /// Read only while Freeway is off: asking OpenCode for it starts a process.
    opencode_version: Option<String>,
    model: Option<String>,
    strict: bool,
    /// What the OpenCode side last reported, passed through untouched. `None` until it runs once.
    state: Option<serde_json::Value>,
}

fn is_managed(source: &str) -> bool {
    source.starts_with(MANAGED_MARKER)
}

/// `provider/model`, where the model may have slashes of its own (`kilo/nvidia/name:free`).
fn is_model_reference(value: &str) -> bool {
    let allowed = |c: char| c.is_ascii_alphanumeric() || "-_.:/~@".contains(c);
    value.len() <= MAX_MODEL_LEN
        && value.chars().all(allowed)
        && value
            .split_once('/')
            .is_some_and(|(provider, model)| !provider.is_empty() && !model.is_empty())
}

fn render(config: &FreewayConfig) -> Result<String, String> {
    let json = serde_json::to_string(config).map_err(|e| e.to_string())?;
    let lines = PLUGIN_SOURCE.lines().map(|line| {
        if line.starts_with(CONFIG_PREFIX) {
            format!("{CONFIG_PREFIX}{json}\n")
        } else {
            format!("{line}\n")
        }
    });
    Ok(lines.collect())
}

fn read_config(source: &str) -> FreewayConfig {
    source
        .lines()
        .find_map(|line| line.strip_prefix(CONFIG_PREFIX))
        .and_then(|json| serde_json::from_str(json).ok())
        .unwrap_or_default()
}

/// The file Alethe wrote, or `None` when there is none. A file someone else put there is an error.
fn read_managed(path: &Path) -> Result<Option<String>, String> {
    match std::fs::read_to_string(path) {
        Ok(source) if is_managed(&source) => Ok(Some(source)),
        Ok(_) => Err("freeway_file_not_managed".to_string()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("read_failed:{error}")),
    }
}

/// Written aside and renamed: OpenCode watches this folder and would load a half-written file.
fn write_plugin(path: &Path, source: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("mkdir_failed:{e}"))?;
    }
    let partial = path.with_extension("tmp");
    std::fs::write(&partial, source).map_err(|e| format!("write_failed:{e}"))?;
    std::fs::rename(&partial, path).map_err(|e| {
        let _ = std::fs::remove_file(&partial);
        format!("write_failed:{e}")
    })
}

fn enable_at(path: &Path, config: &FreewayConfig) -> Result<(), String> {
    let references = config.model.iter().chain(&config.order);
    if config.order.len() > MAX_ORDER || !references.clone().all(|r| is_model_reference(r)) {
        return Err("freeway_invalid_model".to_string());
    }
    let current = read_managed(path)?;
    let source = render(config)?;
    if current.as_deref() == Some(source.as_str()) {
        return Ok(());
    }
    write_plugin(path, &source)
}

fn disable_at(path: &Path) -> Result<(), String> {
    if read_managed(path)?.is_none() {
        return Ok(());
    }
    std::fs::remove_file(path).map_err(|e| format!("remove_failed:{e}"))
}

fn support_for(version: Option<&str>) -> OpencodeSupport {
    match version {
        None => OpencodeSupport::Missing,
        // An unreadable version is treated as current, like the status bridge does.
        Some(version) if major_version(version).is_some_and(|major| major < MIN_OPENCODE_MAJOR) => {
            OpencodeSupport::Outdated
        }
        Some(_) => OpencodeSupport::Ready,
    }
}

fn status_at(
    path: &Path,
    probe_version: impl FnOnce() -> Option<String>,
) -> Result<FreewayStatus, String> {
    let source = read_managed(path)?;
    let (opencode, opencode_version) = match source {
        Some(_) => (OpencodeSupport::Ready, None),
        None => {
            let version = probe_version();
            (support_for(version.as_deref()), version)
        }
    };
    let config = source.as_deref().map(read_config).unwrap_or_default();
    let state = config
        .state_path
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|raw| serde_json::from_str(&raw).ok());
    Ok(FreewayStatus {
        enabled: source.is_some(),
        opencode,
        opencode_version,
        model: config.model,
        strict: config.strict,
        state,
    })
}

fn plugin_path() -> Result<PathBuf, String> {
    plugin_dir()
        .map(|dir| dir.join(PLUGIN_FILE_NAME))
        .ok_or_else(|| "home_dir_not_found".to_string())
}

/// Brings a file written by an older Alethe up to date, keeping the person's choices.
pub fn refresh_installed() {
    let refreshed = plugin_path().and_then(|path| match read_managed(&path)? {
        Some(source) => enable_at(&path, &read_config(&source)),
        None => Ok(()),
    });
    if let Err(error) = refreshed {
        eprintln!("[opencode_freeway] could not refresh the plugin: {error}");
    }
}

#[tauri::command]
pub async fn opencode_freeway_status() -> Result<FreewayStatus, String> {
    run_blocking("opencode_freeway_status", || {
        status_at(&plugin_path()?, installed_opencode_version)
    })
    .await
}

#[tauri::command]
pub async fn opencode_freeway_enable(
    app: AppHandle,
    model: Option<String>,
    order: Vec<String>,
    strict: bool,
) -> Result<FreewayStatus, String> {
    run_blocking("opencode_freeway_enable", move || {
        let version = installed_opencode_version();
        match support_for(version.as_deref()) {
            OpencodeSupport::Ready => {}
            OpencodeSupport::Outdated => return Err("opencode_outdated".to_string()),
            OpencodeSupport::Missing => return Err("opencode_missing".to_string()),
        }
        let state_path = Some(crate::system::paths::app_data_dir(&app)?.join(STATE_FILE));
        let path = plugin_path()?;
        enable_at(
            &path,
            &FreewayConfig {
                model,
                order,
                strict,
                state_path,
            },
        )?;
        status_at(&path, || version)
    })
    .await
}

#[tauri::command]
pub async fn opencode_freeway_disable() -> Result<FreewayStatus, String> {
    run_blocking("opencode_freeway_disable", || {
        let path = plugin_path()?;
        disable_at(&path)?;
        status_at(&path, installed_opencode_version)
    })
    .await
}

#[cfg(test)]
#[path = "opencode_freeway_tests.rs"]
mod tests;
