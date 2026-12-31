//! Freeway: free models for OpenCode, turned on and off with one global OpenCode plugin file.
//!
//! The Freeway plugin of Alethe only says on, off and which models to use in which order. The code
//! OpenCode runs is the asset below, never something a plugin sends. It leaves `opencode.json`
//! alone, so deleting the file undoes everything.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::agents::opencode_bridge::{
    installed_opencode_version, major_version, plugin_dir, write_plugin,
};
use crate::agents::provider_common::run_blocking;

#[path = "opencode_freeway_report.rs"]
mod report;
pub(crate) use report::free_models;

pub(super) const PLUGIN_SOURCE: &str =
    include_str!("../../assets/opencode-plugins/alethe-freeway.js");
const PLUGIN_FILE_NAME: &str = "alethe-freeway.js";
const MANAGED_MARKER: &str = "// alethe-freeway: v";
const CONFIG_PREFIX: &str = "const CONFIG = ";
const STATE_FILE: &str = "freeway/state.json";
/// Plugins in the format of the asset load from OpenCode 2 on.
const MIN_OPENCODE_MAJOR: u32 = 2;
const MAX_COMBOS: usize = 50;
const MAX_ORDER: usize = 400;
const MAX_MODEL_LEN: usize = 160;
const MAX_COMBO_ID_LEN: usize = 40;
const MAX_COMBO_NAME_LEN: usize = 60;
/// In seconds. Less would cut off models that are only slow to start.
const COMBO_WAIT: std::ops::RangeInclusive<u32> = 5..=600;

/// Models to go through in order. OpenCode lists each combo as a model of its own.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FreewayCombo {
    id: String,
    name: String,
    /// `provider/model`, best first. The plugin skips one that is not free.
    order: Vec<String>,
    /// Only `order` may be used, so nothing else ever receives the person's code.
    strict: bool,
    /// The seconds a model may take to start before the next one gets the task. Without it, what
    /// the plugin allows each provider.
    #[serde(skip_serializing_if = "Option::is_none")]
    wait: Option<u32>,
}

/// The `CONFIG` line of the plugin file.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct FreewayConfig {
    /// `provider/model` that new sessions start on, before what the active combo has.
    model: Option<String>,
    combos: Vec<FreewayCombo>,
    /// The id of the combo that sessions follow when they picked none.
    active: Option<String>,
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
    combos: Vec<FreewayCombo>,
    active: Option<String>,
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

fn is_combo(combo: &FreewayCombo) -> bool {
    let id = &combo.id;
    let name = &combo.name;
    (1..=MAX_COMBO_ID_LEN).contains(&id.len())
        && id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        && !name.trim().is_empty()
        && name.chars().count() <= MAX_COMBO_NAME_LEN
        && !name.chars().any(char::is_control)
        && combo.wait.is_none_or(|wait| COMBO_WAIT.contains(&wait))
}

fn validate(config: &FreewayConfig) -> Result<(), String> {
    let combos = &config.combos;
    let is_known = |id: &String| combos.iter().any(|combo| &combo.id == id);
    if combos.len() > MAX_COMBOS
        || !combos.iter().all(is_combo)
        || !config.active.as_ref().is_none_or(is_known)
    {
        return Err("freeway_invalid_combo".to_string());
    }
    let mut references = config
        .model
        .iter()
        .chain(combos.iter().flat_map(|combo| &combo.order));
    if combos.iter().any(|combo| combo.order.len() > MAX_ORDER)
        || !references.all(|reference| is_model_reference(reference))
    {
        return Err("freeway_invalid_model".to_string());
    }
    Ok(())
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

fn enable_at(path: &Path, config: &FreewayConfig) -> Result<(), String> {
    validate(config)?;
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
        combos: config.combos,
        active: config.active,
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

fn in_use_at(path: &Path) -> Result<Option<FreewayStatus>, String> {
    let status = status_at(path, || None)?;
    Ok(status.enabled.then_some(status))
}

/// What a chat goes by, or nothing while Freeway is off. A chat asks before each message, so this
/// never starts OpenCode to learn its version, as the status for the panel does.
#[tauri::command]
pub async fn opencode_freeway_in_use() -> Result<Option<FreewayStatus>, String> {
    run_blocking("opencode_freeway_in_use", || in_use_at(&plugin_path()?)).await
}

#[tauri::command]
pub async fn opencode_freeway_enable(
    app: AppHandle,
    model: Option<String>,
    combos: Vec<FreewayCombo>,
    active: String,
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
                combos,
                active: Some(active),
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
