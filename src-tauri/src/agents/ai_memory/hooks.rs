use serde_json::Value;
use std::collections::HashMap;
use std::io::Read;
use std::process::Stdio;
use std::sync::{mpsc, Mutex, OnceLock};
use std::time::Duration;
use tauri::AppHandle;

use std::path::PathBuf;

use super::binary::{base_command, command_for};
use super::probe::version_cache;

/// One 3-second budget for waiting on `install-hooks` to answer.
const HOOK_CONFIG_TIMEOUT: Duration = Duration::from_secs(3);

/// `hook_config`'s answer per (command, data directory, port) — everything it actually depends on.
/// None of the three changes between terminal launches on their own, so it is safe to compute once
/// and reuse rather than shelling out to the CLI again on every capture-enabled launch.
///
/// Keying by port alone used to conflate two profiles that both use the default port: the resolved
/// command and `managed_data_dir` are per-profile, but switching profiles does not restart Alethe, so
/// a cache keyed only by port would keep handing a newly-opened terminal in profile B the hooks
/// generated for profile A — silently recording captures into the wrong store.
pub(super) type HookConfigKey = (String, Option<String>, u16);

pub(super) fn hook_config_cache() -> &'static Mutex<HashMap<HookConfigKey, Value>> {
    static CACHE: OnceLock<Mutex<HashMap<HookConfigKey, Value>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Drops every cached `hook_config` answer.
///
/// An install changes which binary `pick_command` resolves to, and its data directory with it, so a
/// cached entry generated from the old copy would keep sending capture to a store the panel is no
/// longer reading. Clears the whole map rather than one entry: the binary changed, so every entry is
/// stale regardless of which key it was stored under.
pub(crate) fn invalidate_hook_config_cache() {
    if let Ok(mut cache) = hook_config_cache().lock() {
        cache.clear();
    }
    // The same install may swap a 2.x copy for a 3.x one, which registers MCP differently.
    if let Ok(mut cache) = version_cache().lock() {
        cache.clear();
    }
}

/// The `hooks` object `install-hooks` prints for claude-code.
///
/// Never `--apply`: Alethe writes these into its own per-terminal file, not into the person's
/// settings. `Command::output()` cannot time out, and a wedged or very slow binary must not hang a
/// terminal launch, so the wait happens on its own thread with a fixed budget; the child is killed
/// either way once that budget is up.
pub fn hook_config(app: &AppHandle, port: u16) -> Result<Value, String> {
    let (cmd, data_dir) = command_for(app, None);
    let key: HookConfigKey = (cmd.clone(), data_dir.clone(), port);
    if let Some(cached) = hook_config_cache()
        .lock()
        .ok()
        .and_then(|cache| cache.get(&key).cloned())
    {
        return Ok(cached);
    }

    let mut child = base_command(&cmd, data_dir.as_deref())
        .arg("install-hooks")
        .arg("--agent")
        .arg("claude-code")
        .arg("--server-url")
        .arg(format!("http://127.0.0.1:{port}"))
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("ai_memory_install_hooks:{e}"))?;
    let mut child_stdout = child
        .stdout
        .take()
        .ok_or_else(|| "ai_memory_hooks_no_stdout".to_string())?;

    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = child_stdout.read_to_end(&mut bytes);
        let _ = tx.send(bytes);
    });
    let received = rx.recv_timeout(HOOK_CONFIG_TIMEOUT);
    // Reap the child whether it answered in time or not — a timed-out read must not leave it
    // running forever.
    let _ = child.kill();
    let _ = child.wait();
    let bytes = received.map_err(|_| "ai_memory_install_hooks_timeout".to_string())?;

    let stdout = String::from_utf8_lossy(&bytes);
    // The command prints comment lines before the JSON body.
    let start = stdout
        .find('{')
        .ok_or_else(|| "ai_memory_hooks_no_json".to_string())?;
    let parsed: Value = serde_json::from_str(stdout[start..].trim())
        .map_err(|e| format!("ai_memory_hooks_bad_json:{e}"))?;
    let hooks = parsed
        .get("hooks")
        .cloned()
        .ok_or_else(|| "ai_memory_hooks_missing_key".to_string())?;

    if let Ok(mut cache) = hook_config_cache().lock() {
        cache.insert(key, hooks.clone());
    }
    Ok(hooks)
}

// Read user Claude settings to avoid adding duplicate capture events.
fn user_claude_settings() -> Option<Value> {
    let dir = std::env::var_os("CLAUDE_CONFIG_DIR")
        .filter(|dir| !dir.is_empty())
        .map(PathBuf::from)
        .or_else(|| crate::agents::provider_common::provider_home_dir(&[".claude"]))?;
    let body = std::fs::read_to_string(dir.join("settings.json")).ok()?;
    serde_json::from_str(&body).ok()
}

/// The hooks to merge, or `None` when consent is off or the binary is not there.
///
/// A failure here is not worth failing a terminal launch over: no hooks means no capture, and the
/// panel is where a person finds out why.
pub(crate) fn claude_hooks(app: &AppHandle, enabled: bool, port: u16) -> Option<Value> {
    if !enabled {
        return None;
    }
    let ours = hook_config(app, port).ok()?;
    let captured = user_claude_settings()
        .map(|settings| crate::agents::ai_memory_hooks::events_already_captured(&settings))
        .unwrap_or_default();
    Some(crate::agents::ai_memory_hooks::without_events(
        &ours, &captured,
    ))
}
