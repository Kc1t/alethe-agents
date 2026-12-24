//! ai-memory: long-term memory for the agents Alethe launches.
//!
//! Two halves. The older one answers queries: `ai_memory_detect` finds the binary and health-checks
//! its loopback endpoint, and the three config writers register its MCP server per agent — Claude
//! through an ephemeral `--mcp-config` so nothing is left pointing at a dead endpoint, Codex and
//! OpenCode through config files in the repository. `useXtermSession` calls them at launch.
//!
//! The newer one manages the service itself — which release to fetch for this machine, and the
//! `serve` child — shaped after `router9.rs`, which does the same job for 9router.

use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::Mutex;

use serde::Serialize;
use serde_json::Value;
use tauri::AppHandle;

use crate::git::control::repository_root;
use crate::plugins::package::{download_bounded, extract_zip_bounded, verify_sha256};

mod archive;
mod binary;
mod hooks;
mod mcp;
mod probe;
mod release;

use archive::cleanup_on_extract_failure;
pub use archive::{extract_tar_gz, extract_tar_gz_bounded};
pub(crate) use binary::{base_command, command_for};
pub use binary::{binary_name, install_dir, managed_binary, pick_command};
use binary::{installed_binary, managed_data_dir_in};
pub(crate) use hooks::{claude_hooks, invalidate_hook_config_cache};
use mcp::{codex_mcp_block, mcp_server_spec, mcp_transport, opencode_mcp_entry, short_hash};
use probe::{endpoint_alive, probe_version, remember_major};
pub use release::{
    parse_sha256_file, release_asset, MAX_DOWNLOAD_BYTES, MAX_ENTRIES, MAX_UNPACKED_BYTES,
};

/// Used for the "is it running" health-check.
const DEFAULT_ENDPOINT: &str = "127.0.0.1:49374";

const MCP_KEY: &str = "ai-memory";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiMemoryStatus {
    installed: bool,
    /// The server answers on the loopback endpoint.
    running: bool,
    command: String,
    endpoint: String,
    version: Option<String>,
    /// This is the copy Alethe installed, not one found on `PATH`.
    managed: bool,
    /// Upstream publishes a build for this machine. False on Windows ARM64.
    supported: bool,
    /// The server behind `endpoint`, if one is running, is the child Alethe itself started.
    ///
    /// This has to come from the tracked child handle, not from anything a screen remembers: the
    /// handle outlives any particular window being open, while a frontend flag does not survive the
    /// panel unmounting. Without it, reopening Preferences after starting ai-memory and closing the
    /// dialog would forget that Alethe owns the process and hide the Stop button for a server it is
    /// still running.
    ours: bool,
}

/// Detects whether ai-memory is installed and reachable, and what kind of copy it is.
///
/// `installed` comes from running `--version`; `running` from the loopback health check below, so a
/// copy that is installed but not started yet is reported as exactly that, not as a detection
/// failure.
#[tauri::command(async)]
pub fn ai_memory_detect(
    app: AppHandle,
    state: tauri::State<'_, AiMemoryProcess>,
    command: Option<String>,
) -> Result<AiMemoryStatus, String> {
    let managed = managed_binary(&app);
    let cmd = pick_command(managed.clone(), command, installed_binary());

    let detected = probe_version(&cmd);
    let installed = detected.is_some();
    let version = detected.filter(|version| !version.is_empty());
    // A copy upgraded outside Alethe is picked up the next time Preferences looks.
    remember_major(&cmd, version.as_deref());

    let running = endpoint_alive(DEFAULT_ENDPOINT);
    // Same aliveness check `ai_memory_start` uses to decide a tracked child is still running. A
    // poisoned lock means we cannot claim the server is ours, so `false`.
    let ours = managed_running(state.inner());

    Ok(AiMemoryStatus {
        installed,
        running,
        managed: managed.as_deref() == Some(cmd.as_str()),
        supported: release_asset(std::env::consts::OS, std::env::consts::ARCH).is_some(),
        command: cmd,
        endpoint: DEFAULT_ENDPOINT.to_string(),
        version,
        ours,
    })
}

#[tauri::command(async)]
pub fn ai_memory_mcp_config_path(app: AppHandle, repo: String) -> Result<String, String> {
    let root = repository_root(&repo)?;
    let config = serde_json::json!({
        "mcpServers": { (MCP_KEY): mcp_server_spec(DEFAULT_PORT, &mcp_transport(&app)) }
    });
    let file_name = format!(
        "alethe-ai-memory-mcp-{}.json",
        short_hash(&root.to_string_lossy())
    );
    let path = std::env::temp_dir().join(file_name);
    let body = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    std::fs::write(&path, body).map_err(|e| format!("write_failed:{e}"))?;
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command(async)]
pub fn ai_memory_opencode_config_write(app: AppHandle, repo: String) -> Result<(), String> {
    let _guard = crate::agents::provider_common::opencode_json_lock()
        .lock()
        .map_err(|_| "opencode.json lock poisoned".to_string())?;
    let root = repository_root(&repo)?;
    let path = root.join("opencode.json");

    let mut config: serde_json::Map<String, Value> = if path.is_file() {
        let raw = std::fs::read_to_string(&path).map_err(|e| format!("read_failed:{e}"))?;
        match serde_json::from_str::<Value>(&raw) {
            Ok(Value::Object(map)) => map,

            _ => return Ok(()),
        }
    } else {
        let mut map = serde_json::Map::new();
        map.insert(
            "$schema".to_string(),
            Value::String("https://opencode.ai/config.json".to_string()),
        );
        map
    };

    let mcp = config
        .entry("mcp".to_string())
        .or_insert_with(|| Value::Object(serde_json::Map::new()));
    if let Value::Object(mcp_map) = mcp {
        mcp_map.insert(
            MCP_KEY.to_string(),
            opencode_mcp_entry(DEFAULT_PORT, &mcp_transport(&app)),
        );
    }

    let body = serde_json::to_string_pretty(&Value::Object(config)).map_err(|e| e.to_string())?;
    std::fs::write(&path, body).map_err(|e| format!("write_failed:{e}"))
}

#[tauri::command(async)]
pub fn ai_memory_codex_config_write(app: AppHandle, repo: String) -> Result<(), String> {
    let root = repository_root(&repo)?;
    let codex_dir = root.join(".codex");
    std::fs::create_dir_all(&codex_dir).map_err(|e| format!("mkdir_failed:{e}"))?;
    let path = codex_dir.join("config.toml");

    let existing = if path.is_file() {
        std::fs::read_to_string(&path).map_err(|e| format!("read_failed:{e}"))?
    } else {
        String::new()
    };

    let header = format!("[mcp_servers.{MCP_KEY}]");
    // The pre-fix writer quoted the key (`[mcp_servers."ai-memory"]`), which is unnecessary — a bare
    // `ai-memory` is a valid TOML key — but still has to be recognised and stripped here too, so an
    // upgrade replaces the old `command`/`args` section instead of leaving it behind next to the new
    // `url` one.
    let legacy_header = format!("[mcp_servers.\"{MCP_KEY}\"]");
    let mut kept_lines: Vec<&str> = Vec::new();
    let mut skipping = false;
    for line in existing.lines() {
        let trimmed = line.trim();
        if trimmed == header || trimmed == legacy_header {
            skipping = true;
            continue;
        }
        if skipping && trimmed.starts_with('[') {
            skipping = false;
        }
        if !skipping {
            kept_lines.push(line);
        }
    }
    let mut body = kept_lines.join("\n");
    if !body.is_empty() && !body.ends_with('\n') {
        body.push('\n');
    }

    body.push('\n');
    body.push_str(&codex_mcp_block(DEFAULT_PORT, &mcp_transport(&app)));

    std::fs::write(&path, body).map_err(|e| format!("write_failed:{e}"))
}

pub const DEFAULT_PORT: u16 = 49374;

#[derive(Debug, Default, Clone, Copy, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Counts {
    pub sessions: u64,
    pub observations: u64,
    pub pages: u64,
}

/// Reads the counts out of `ai-memory status`.
///
/// Anything unrecognised stays zero: an empty store prints no count lines, and that is a healthy
/// service with nothing in it, not a failure to report.
pub fn parse_counts(stdout: &str) -> Counts {
    let mut counts = Counts::default();
    for line in stdout.lines() {
        let Some((label, rest)) = line.trim().split_once(':') else {
            continue;
        };
        let Some(value) = rest.split_whitespace().next().and_then(|v| v.parse().ok()) else {
            continue;
        };
        match label.trim() {
            "sessions" => counts.sessions = value,
            "observations" => counts.observations = value,
            "pages" => counts.pages = value,
            _ => {}
        }
    }
    counts
}

/// The `ai-memory serve` child Alethe started, if any.
///
/// This is process-global — one child for the whole app — while the data directory it was launched
/// with (`managed_data_dir`) is per-profile and stays recorded beside it, so profile deletion can
/// tell which profile the child serves. The profile commands stop it when the active profile changes;
/// after the window reloads, the auto-start hook launches it again when the new profile has ai-memory
/// enabled.
struct ManagedAiMemory {
    child: Child,
    data_dir: Option<PathBuf>,
}

#[derive(Default)]
pub struct AiMemoryProcess {
    child: Mutex<Option<ManagedAiMemory>>,
}

/// Downloads the asset for this platform, checks it against the hash the release publishes, and
/// unpacks it into the profile folder. Returns the path to the binary.
#[tauri::command]
pub async fn ai_memory_install(app: AppHandle) -> Result<String, String> {
    let asset = release_asset(std::env::consts::OS, std::env::consts::ARCH)
        .ok_or_else(|| "ai_memory_unsupported_platform".to_string())?;

    // The hash file is a line of text; the asset is tens of megabytes. Both go through the bounded
    // helpers with ai-memory's own caps — the plugin ones would refuse this download.
    let expected = parse_sha256_file(&String::from_utf8_lossy(
        &download_bounded(&asset.sha256_url, 4 * 1024).await?,
    ))
    .ok_or_else(|| "ai_memory_bad_hash_file".to_string())?;
    let bytes = download_bounded(&asset.url, MAX_DOWNLOAD_BYTES).await?;
    verify_sha256(&bytes, &expected)?;

    let dir = install_dir(&app)?;
    let extract_dir = dir.clone();
    let is_zip = asset.file.ends_with(".zip");
    crate::agents::provider_common::run_blocking("ai_memory_install", move || {
        let _ = std::fs::remove_dir_all(&extract_dir);
        let extraction = if is_zip {
            extract_zip_bounded(&bytes, &extract_dir, MAX_ENTRIES, MAX_UNPACKED_BYTES)
        } else {
            extract_tar_gz(&bytes, &extract_dir)
        };
        cleanup_on_extract_failure(&extract_dir, extraction)
    })
    .await?;

    let binary = dir.join(binary_name());
    if !binary.is_file() {
        let _ = std::fs::remove_dir_all(&dir);
        return Err("ai_memory_binary_missing".to_string());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut perms = std::fs::metadata(&binary)
            .map_err(|e| format!("stat_failed:{e}"))?
            .permissions();
        perms.set_mode(perms.mode() | 0o755);
        std::fs::set_permissions(&binary, perms).map_err(|e| format!("chmod_failed:{e}"))?;
    }
    // The cached hook config names the binary it was generated from. An install changes which copy
    // `pick_command` resolves to, and its data directory with it, so the old entries would send
    // capture to a store the panel is no longer reading.
    invalidate_hook_config_cache();
    Ok(binary.to_string_lossy().to_string())
}

/// Reports the store's counts, or `None` when ai-memory could not answer.
///
/// `status` fetches `/admin/status` over HTTP: with the server unreachable it writes to stderr and
/// exits non-zero with empty stdout, which `parse_counts` cannot tell apart from a real, empty store.
/// The exit status is the only signal that distinguishes them, so it has to be checked here rather
/// than left for the parser — an unreachable server must read as "could not ask", not as zero.
#[tauri::command(async)]
pub fn ai_memory_counts(app: AppHandle, command: Option<String>) -> Result<Option<Counts>, String> {
    let (cmd, data_dir) = command_for(&app, command);
    let output = base_command(&cmd, data_dir.as_deref())
        .arg("status")
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .output()
        .map_err(|e| format!("ai_memory_status:{e}"))?;
    if !output.status.success() {
        return Ok(None);
    }
    Ok(Some(parse_counts(&String::from_utf8_lossy(&output.stdout))))
}

fn inspect_running<T>(
    state: &AiMemoryProcess,
    inspect: impl FnOnce(&ManagedAiMemory) -> T,
) -> Option<T> {
    let Ok(mut guard) = state.child.lock() else {
        return None;
    };
    match guard.as_mut() {
        Some(managed) => match managed.child.try_wait() {
            Ok(None) => Some(inspect(managed)),
            Ok(Some(_)) => {
                *guard = None;
                None
            }
            Err(_) => None,
        },
        None => None,
    }
}

pub(crate) fn managed_running(state: &AiMemoryProcess) -> bool {
    inspect_running(state, |_| true).unwrap_or(false)
}

pub(crate) fn serves_profile(state: &AiMemoryProcess, profile_dir: &Path) -> bool {
    let expected = managed_data_dir_in(profile_dir);
    inspect_running(state, |managed| {
        managed.data_dir.as_deref() == Some(expected.as_path())
    })
    .unwrap_or(false)
}

pub(crate) fn start_managed(
    app: &AppHandle,
    state: &AiMemoryProcess,
    port: Option<u16>,
) -> Result<(), String> {
    let port = port.unwrap_or(DEFAULT_PORT);
    let (cmd, data_dir) = command_for(app, None);

    let mut guard = state
        .child
        .lock()
        .map_err(|_| "ai_memory_lock".to_string())?;
    if let Some(managed) = guard.as_mut() {
        if matches!(managed.child.try_wait(), Ok(None)) {
            return Ok(());
        }
    }
    // Something else holds the endpoint — most likely the person's own instance. Starting anyway
    // would fail the bind and leave a dead child behind.
    if endpoint_alive(&format!("127.0.0.1:{port}")) {
        return Err("ai_memory_port_in_use".to_string());
    }

    let child = base_command(&cmd, data_dir.as_deref())
        .arg("serve")
        .arg("--transport")
        .arg("http")
        .arg("--bind")
        .arg(format!("127.0.0.1:{port}"))
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("ai_memory_spawn:{e}"))?;
    *guard = Some(ManagedAiMemory {
        child,
        data_dir: data_dir.as_deref().map(PathBuf::from),
    });
    Ok(())
}

#[tauri::command(async)]
pub fn ai_memory_start(
    app: AppHandle,
    state: tauri::State<'_, AiMemoryProcess>,
    port: Option<u16>,
) -> Result<(), String> {
    start_managed(&app, state.inner(), port)
}

/// Kills the child Alethe started, if there is one. Shared by the command and by app exit, so
/// quitting never leaves a server holding the port.
pub fn stop_managed(state: &AiMemoryProcess) {
    if let Ok(mut guard) = state.child.lock() {
        if let Some(mut managed) = guard.take() {
            let _ = managed.child.kill();
            let _ = managed.child.wait();
        }
    }
}

#[tauri::command]
pub fn ai_memory_stop(state: tauri::State<'_, AiMemoryProcess>) -> Result<(), String> {
    stop_managed(state.inner());
    Ok(())
}

#[cfg(test)]
mod archive_tests;
#[cfg(test)]
mod tests;
