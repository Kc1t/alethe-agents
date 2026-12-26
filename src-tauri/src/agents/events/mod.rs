// Receives agent hooks and orchestration requests over authenticated local HTTP.

use crate::agents::provider_common::run_blocking;

pub mod canvas_mirror;
mod hook_payload;
use tauri::{AppHandle, Manager};

mod hook_files;
pub use hook_files::cleanup_settings_files;
use hook_files::hook_settings_files;
pub use hook_files::release_terminal_hooks;

mod codex;
mod hook_settings;
mod listener;
mod permissions;
mod voice_hooked;

use codex::{codex_hooks_config_write_inner, codex_mcp_config_write_inner};
use hook_settings::{
    add_remote_hooks, claude_hooks_settings, hook_settings_dir, write_private_file,
};
pub use listener::start_listener;
use listener::{init_token, listener_endpoint, wait_for_listener_port};
pub use permissions::release_all_permissions;
pub(crate) use permissions::PermissionBehavior;
use permissions::{emit_released, pending_permissions, require_main_window};
use voice_hooked::voice_hooked_ptys;

// What the test modules below reach through `super::`.
#[cfg(test)]
use codex::{
    codex_mcp_server_block, strip_legacy_codex_hooks, toml_string, write_codex_mcp_bridge,
    CODEX_MCP_BRIDGE_SCRIPT,
};
#[cfg(all(test, unix))]
use hook_settings::ensure_private_dir;
#[cfg(test)]
use hook_settings::{build_hooks, hook_log_line, PERMISSION_HOOK_TIMEOUT_SECS};
#[cfg(test)]
use listener::{accept_hook_request, hook_route, HookRoute};
#[cfg(test)]
use permissions::{
    permission_decision_body, PendingPermissions, PermissionResponder, PERMISSION_HOLD,
};
#[cfg(test)]
use voice_hooked::VoiceHookedPtys;

#[tauri::command(async)]
pub fn agent_hooks_endpoint() -> Result<String, String> {
    let port = wait_for_listener_port()
        .ok_or_else(|| "the agent listener is not available yet".to_string())?;
    Ok(listener_endpoint(port))
}

#[tauri::command]
pub fn agent_hooks_token() -> String {
    init_token().to_string()
}

#[tauri::command]
pub fn agent_permission_decide(
    webview: tauri::WebviewWindow,
    request_id: String,
    behavior: String,
    message: Option<String>,
) -> Result<(), String> {
    require_main_window(webview.label())?;
    let behavior = PermissionBehavior::parse(&behavior)?;
    pending_permissions().decide(&request_id, behavior, message.as_deref())
}

/// Answers a permission request held for remote control v2. `body` is the hook's JSON reply;
/// `None` hands the request back to Claude's own prompt. Fails when nothing is held under `id`
/// (it was settled meanwhile).
pub(crate) fn remote_permission_answer(id: &str, body: Option<String>) -> Result<(), String> {
    pending_permissions().answer(id, body)
}

/// Stops offering held requests to phones (the last one went away, or the person came back).
/// One the voice panel also shows stays held for it; the rest go back to Claude's own prompt.
pub(crate) fn remote_permission_release(app: &AppHandle, ids: &[String]) {
    let released = pending_permissions().release_remote(ids);
    emit_released(app, &released, "remote");
}

#[tauri::command]
pub fn voice_set_targets(
    app: AppHandle,
    webview: tauri::WebviewWindow,
    pty_ids: Vec<String>,
) -> Result<(), String> {
    require_main_window(webview.label())?;
    let released = pending_permissions().set_targets(pty_ids);
    emit_released(&app, &released, "untargeted");
    Ok(())
}

#[tauri::command]
pub fn agent_voice_hooked_ptys() -> Vec<String> {
    voice_hooked_ptys().list()
}

#[tauri::command(async)]
pub fn agent_hooks_settings_path(
    app: AppHandle,
    planner_id: String,
    orchestrator: Option<bool>,
    ai_memory_enabled: Option<bool>,
    ai_memory_port: Option<u16>,
    voice: Option<bool>,
) -> Result<String, String> {
    let orchestrator = orchestrator.unwrap_or(true);
    let port = wait_for_listener_port()
        .ok_or_else(|| "the agent listener is not available yet".to_string())?;
    let endpoint = listener_endpoint(port);
    // Namespaced by port and planner so each Claude terminal gets its own file and its hooks carry
    // the id back, the same way the orchestrator MCP config does per terminal.
    let safe_planner: String = planner_id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect();
    let voice = voice.unwrap_or(false);
    let remote = crate::remote::v2::approvals_enabled();
    let variant = match (orchestrator, voice) {
        (true, false) => "full",
        (true, true) => "full-voice",
        (false, false) => "session",
        (false, true) => "session-voice",
    };
    let remote_suffix = if remote { "-remote" } else { "" };
    let path = hook_settings_dir()?.join(format!(
        "alethe-agent-hooks-{port}-{variant}{remote_suffix}-{safe_planner}.json"
    ));
    let mut settings =
        claude_hooks_settings(&endpoint, init_token(), &planner_id, orchestrator, voice);
    if remote {
        if let Some(hooks) = settings
            .get_mut("hooks")
            .and_then(|value| value.as_object_mut())
        {
            add_remote_hooks(hooks, &endpoint, init_token(), &planner_id);
        }
    }
    // Capture rides in the same file, so one writer owns it and the scope is this terminal.
    // `merge_hooks` refuses an unfamiliar shape rather than writing a broken file.
    let ai_port = ai_memory_port.unwrap_or(crate::agents::ai_memory::DEFAULT_PORT);
    let ai_on = ai_memory_enabled.unwrap_or(false);
    if let Some(theirs) = crate::agents::ai_memory::claude_hooks(&app, ai_on, ai_port) {
        if let Some(hooks) = settings
            .get_mut("hooks")
            .and_then(|value| value.as_object_mut())
        {
            if let Err(error) = crate::agents::ai_memory_hooks::merge_hooks(hooks, &theirs) {
                eprintln!("[ai_memory] hooks not merged: {error}");
            }
        }
    }
    let body = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    hook_settings_files()
        .lock()
        .map_err(|_| "the agent hook settings lock is poisoned".to_string())?
        .write(&path, &planner_id, body.as_bytes())?;
    voice_hooked_ptys().note(&planner_id, voice);
    eprintln!(
        "[agent_events] hooks settings written to {}",
        path.display()
    );
    Ok(path.to_string_lossy().to_string())
}

/// Writes (idempotently, replacing its own prior block) the `[mcp_servers.alethe]` section that
/// registers this Codex terminal as an orchestrator planner — so a Codex-driven session can call
/// `alethe_delegate` too, same as a Claude terminal already can.
#[tauri::command]
pub async fn codex_mcp_config_write(
    app: tauri::AppHandle,
    repo: String,
    planner_id: String,
    planner_label: String,
    planner_agent: String,
) -> Result<(), String> {
    let state = app.state::<crate::orchestrator::OrchestratorState>();
    state
        .core()
        .register_planner(crate::orchestrator_core::Planner {
            id: planner_id.clone(),
            label: planner_label,
            agent: planner_agent,
            cwd: Some(repo.clone()),
        });
    run_blocking("codex_mcp_config_write", move || {
        codex_mcp_config_write_inner(repo, planner_id)
    })
    .await
}

/// Writes (idempotently, replacing its own prior block) the `[hooks]` section that reports this
/// Codex terminal's own subagents back to Alethe, tagged with `planner_id` so the orchestrator
/// canvas can hang them off the terminal that spawned them.
#[tauri::command]
pub async fn codex_hooks_config_write(repo: String, planner_id: String) -> Result<(), String> {
    run_blocking("codex_hooks_config_write", move || {
        codex_hooks_config_write_inner(repo, planner_id)
    })
    .await
}

#[cfg(test)]
mod permission_tests;
#[cfg(all(test, unix))]
mod private_file_tests;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod voice_hooked_tests;
