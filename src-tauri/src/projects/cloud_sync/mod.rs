use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use crate::agents::provider_common::now_ms;
use crate::projects::profiles::{ProfileMeta, DEFAULT_PROFILE_ID};
use crate::system::paths::app_data_dir;
use crate::system::secure_store::{OsSecretStore, SecretKind, SecretStore};

mod commands;
pub use commands::*;

const USER_AGENT: &str = "Alethe";
const GITHUB_DEVICE_CODE_URL: &str = "https://github.com/login/device/code";
const GITHUB_ACCESS_TOKEN_URL: &str = "https://github.com/login/oauth/access_token";
const DEVICE_GRANT_TYPE: &str = "urn:ietf:params:oauth:grant-type:device_code";
const DEV_SERVER_URL: &str = "http://127.0.0.1:8790";
const PRODUCTION_SERVER_URL: &str = "https://alethe-cloud.endman987.workers.dev";
const DEFAULT_GITHUB_CLIENT_ID: &str = "Ov23liE8HEZvJ3LGIbIp";
const CONFIG_FILE: &str = "cloud_sync.json";
const STATE_FILE: &str = "sync-state.json";
const MACHINE_ID_FILE: &str = "machine-id";
const SCOPES: &[&str] = &[
    "settings",
    "projects",
    "tooling",
    "workspace",
    "stats",
    "vault",
];

fn compiled_server_url() -> &'static str {
    match option_env!("ALETHE_SYNC_SERVER_URL") {
        Some(url) if !url.trim().is_empty() => url,
        _ if cfg!(debug_assertions) => DEV_SERVER_URL,
        _ => PRODUCTION_SERVER_URL,
    }
}

fn server_url() -> String {
    std::env::var("ALETHE_SYNC_SERVER")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| compiled_server_url().to_string())
        .trim_end_matches('/')
        .to_string()
}

fn github_client_id() -> String {
    std::env::var("ALETHE_SYNC_GITHUB_CLIENT_ID")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_GITHUB_CLIENT_ID.to_string())
}

fn http() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .user_agent(USER_AGENT)
            .timeout(Duration::from_secs(30))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    })
}

#[derive(Default, Clone, Serialize, Deserialize)]
struct CloudConfig {
    #[serde(default)]
    login: Option<String>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    avatar_url: Option<String>,
    #[serde(default)]
    plan: Option<String>,
    #[serde(default)]
    device_id: Option<String>,
}

#[derive(Default, Deserialize)]
struct StoredCloudConfig {
    #[serde(default)]
    token: String,
    #[serde(flatten)]
    metadata: CloudConfig,
}

#[derive(Serialize)]
pub struct CloudSyncStatus {
    pub connected: bool,
    pub login: Option<String>,
    pub name: Option<String>,
    pub avatar_url: Option<String>,
    pub plan: Option<String>,
    pub device_id: Option<String>,
}

#[derive(Serialize)]
pub struct CloudDeviceStart {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub interval: u64,
    pub expires_in: u64,
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CloudPutOutcome {
    Ok { version: u64 },
    Conflict { remote: Value },
}

struct Session {
    profile_id: String,
    dir: PathBuf,
    cfg: CloudConfig,
    token: Option<String>,
}

fn write_atomic(path: &Path, content: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension(format!("json.{}.tmp", nanoid::nanoid!(8)));
    fs::write(&tmp, content).map_err(|e| e.to_string())?;
    if let Err(error) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(error.to_string());
    }
    Ok(())
}

fn save_config_at(dir: &Path, cfg: &CloudConfig) -> Result<(), String> {
    let raw = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    write_atomic(&dir.join(CONFIG_FILE), &raw)
}

fn load_session_at(
    dir: &Path,
    profile_id: &str,
    store: &impl SecretStore,
) -> Result<(CloudConfig, Option<String>), String> {
    let stored = match fs::read_to_string(dir.join(CONFIG_FILE)) {
        Ok(raw) => serde_json::from_str::<StoredCloudConfig>(&raw).unwrap_or_default(),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => StoredCloudConfig::default(),
        Err(error) => return Err(error.to_string()),
    };
    let mut token = store
        .get(profile_id, SecretKind::CloudSyncToken)
        .map_err(|e| e.to_string())?
        .filter(|value| !value.trim().is_empty());

    if !stored.token.trim().is_empty() {
        if token.is_none() {
            store
                .set(profile_id, SecretKind::CloudSyncToken, &stored.token)
                .map_err(|e| e.to_string())?;
            let verified = store
                .get(profile_id, SecretKind::CloudSyncToken)
                .map_err(|e| e.to_string())?;
            if verified.as_deref() != Some(stored.token.as_str()) {
                return Err("secure_store_verification_failed".to_string());
            }
            token = verified;
        }
        save_config_at(dir, &stored.metadata)?;
    }
    Ok((stored.metadata, token))
}

fn active_profile_id(app: &AppHandle) -> Result<String, String> {
    Ok(crate::projects::profiles::ensure_profiles_index(app)?.active_profile_id)
}

fn load_session(app: &AppHandle) -> Result<Session, String> {
    let profile_id = active_profile_id(app)?;
    let dir = app_data_dir(app)?;
    let (cfg, token) = load_session_at(&dir, &profile_id, &OsSecretStore)?;
    Ok(Session {
        profile_id,
        dir,
        cfg,
        token,
    })
}

fn status_from(session: &Session) -> CloudSyncStatus {
    CloudSyncStatus {
        connected: session.token.is_some(),
        login: session.cfg.login.clone(),
        name: session.cfg.name.clone(),
        avatar_url: session.cfg.avatar_url.clone(),
        plan: session.cfg.plan.clone(),
        device_id: session.cfg.device_id.clone(),
    }
}

fn clear_session(session: &mut Session) -> Result<(), String> {
    OsSecretStore
        .delete(&session.profile_id, SecretKind::CloudSyncToken)
        .map_err(|e| e.to_string())?;
    session.token = None;
    session.cfg = CloudConfig::default();
    save_config_at(&session.dir, &session.cfg)?;
    let state = session.dir.join(STATE_FILE);
    if state.exists() {
        fs::remove_file(state).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn require_token(session: &Session) -> Result<String, String> {
    session
        .token
        .clone()
        .ok_or_else(|| "not_connected".to_string())
}

fn validate_scope(scope: &str) -> Result<(), String> {
    if SCOPES.contains(&scope) {
        Ok(())
    } else {
        Err("unknown_scope".to_string())
    }
}

fn error_code(status: u16, code: Option<&str>) -> String {
    match (status, code) {
        (401, _) => "session_expired".to_string(),
        (402, Some("profile_limit")) => "profile_limit".to_string(),
        (402, _) => "plan_required".to_string(),
        (404, Some("no_customer")) => "no_customer".to_string(),
        (413, _) => "payload_too_large".to_string(),
        (429, _) => "rate_limited".to_string(),
        (503, Some("billing_unavailable")) => "billing_unavailable".to_string(),
        (_, Some(code)) => format!("server_error:{code}"),
        _ => format!("server returned {status}"),
    }
}

async fn send(
    session: &mut Session,
    request: reqwest::RequestBuilder,
) -> Result<reqwest::Response, String> {
    let token = require_token(session)?;
    let resp = request
        .header("Authorization", format!("Bearer {token}"))
        .send()
        .await
        .map_err(|e| format!("request failed: {e}"))?;
    if resp.status().as_u16() == 401 {
        clear_session(session)?;
    }
    Ok(resp)
}

async fn into_json(resp: reqwest::Response) -> Result<Value, String> {
    let status = resp.status().as_u16();
    let body: Value = resp.json().await.unwrap_or(Value::Null);
    if (200..300).contains(&status) {
        return Ok(body);
    }
    Err(error_code(
        status,
        body.get("error").and_then(|value| value.as_str()),
    ))
}

fn user_field(user: &Value, name: &str) -> Option<String> {
    user.get(name)
        .and_then(|value| value.as_str())
        .map(|value| value.to_string())
}

fn device_name() -> String {
    sysinfo::System::host_name()
        .filter(|name| !name.trim().is_empty())
        .unwrap_or_else(|| "Unknown device".to_string())
}

#[tauri::command(async)]
pub fn cloud_sync_state_read(app: AppHandle) -> Result<Value, String> {
    match fs::read_to_string(app_data_dir(&app)?.join(STATE_FILE)) {
        Ok(raw) => Ok(serde_json::from_str(&raw).unwrap_or(Value::Null)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Value::Null),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
pub fn cloud_sync_state_write(app: AppHandle, state: Value) -> Result<(), String> {
    let raw = serde_json::to_string(&state).map_err(|e| e.to_string())?;
    write_atomic(&app_data_dir(&app)?.join(STATE_FILE), &raw)
}

#[derive(Serialize, Debug, PartialEq)]
pub struct CloudMachine {
    id: String,
    name: String,
}

fn load_or_create_machine_id(root: &Path) -> Result<String, String> {
    let path = root.join(MACHINE_ID_FILE);
    if let Ok(raw) = fs::read_to_string(&path) {
        let id = raw.trim();
        if !id.is_empty() {
            return Ok(id.to_string());
        }
    }
    let id = nanoid::nanoid!();
    write_atomic(&path, &id)?;
    Ok(id)
}

fn machine_for_profile(
    machine_id: &str,
    host: &str,
    profile: Option<&ProfileMeta>,
) -> CloudMachine {
    match profile {
        Some(profile) if profile.id != DEFAULT_PROFILE_ID => CloudMachine {
            id: format!("{machine_id}:{}", profile.id),
            name: format!("{host} · {}", profile.name),
        },
        _ => CloudMachine {
            id: machine_id.to_string(),
            name: host.to_string(),
        },
    }
}

#[tauri::command]
pub fn cloud_sync_machine(app: AppHandle) -> Result<CloudMachine, String> {
    let root = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    let machine_id = load_or_create_machine_id(&root)?;
    let index = crate::projects::profiles::ensure_profiles_index(&app)?;
    let profile = index
        .profiles
        .iter()
        .find(|profile| profile.id == index.active_profile_id);
    Ok(machine_for_profile(&machine_id, &device_name(), profile))
}

pub fn delete_profile_session(profile_id: &str) -> Result<(), String> {
    OsSecretStore
        .delete(profile_id, SecretKind::CloudSyncToken)
        .map_err(|e| e.to_string())
}

pub fn reset_sync_state(dir: &Path) -> Result<(), String> {
    let state = dir.join(STATE_FILE);
    if state.exists() {
        fs::remove_file(state).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests;
