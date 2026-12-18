use serde_json::Value;
use tauri::{AppHandle, Manager};

use super::{prepare, OrchestratorState};
use crate::agents::events::canvas_mirror::ORCHESTRATION_WINDOW_PREFIX;
use crate::orchestrator_core::Core;

/// The label of the detached board window for one orchestration pane. The frontend reads the pane
/// back from it, and `capabilities/orchestration-window.json` covers exactly `orchestration-*`.
pub(super) fn orchestration_window_label(terminal_id: &str) -> String {
    let safe: String = terminal_id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    format!("{ORCHESTRATION_WINDOW_PREFIX}{safe}")
}

/// Opens an orchestration pane's board in its own window, or brings back the one already open.
/// Async on purpose: building a window from a synchronous command can deadlock on Windows.
#[tauri::command]
pub async fn open_orchestration_window(app: AppHandle, terminal_id: String) -> Result<(), String> {
    let label = orchestration_window_label(&terminal_id);
    if let Some(window) = app.get_webview_window(&label) {
        let _ = window.unminimize();
        return window.set_focus().map_err(|error| error.to_string());
    }
    tauri::WebviewWindowBuilder::new(&app, &label, tauri::WebviewUrl::App("index.html".into()))
        .title("Alethe")
        .inner_size(1180.0, 780.0)
        .min_inner_size(640.0, 420.0)
        .build()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

/// Lets the pane talk to one worker without going through the lead. A worker mid-turn is steered so
/// the correction lands on what it is doing now; an idle one gets the message as a new turn.
#[tauri::command]
pub fn orchestrator_message(
    state: tauri::State<'_, OrchestratorState>,
    job_id: String,
    message: String,
    steer: bool,
) -> Result<Value, String> {
    let mut arguments = serde_json::Map::new();
    arguments.insert("jobId".into(), Value::String(job_id));
    arguments.insert("message".into(), Value::String(message));
    let tool = if steer { "alethe_steer" } else { "alethe_send" };
    crate::orchestrator_core::call_tool(&state.core, tool, &arguments, None)
}

/// The board's shell controls. Stopping waits up to five seconds for Ctrl+C to land, so the work
/// runs off the thread that received the command.
async fn on_shells<F>(app: AppHandle, work: F) -> Result<Value, String>
where
    F: FnOnce(&Core) -> Result<Value, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<OrchestratorState>();
        prepare(&app, &state);
        work(state.core())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn orchestrator_shell_output(
    app: AppHandle,
    shell_id: String,
    lines: usize,
) -> Result<Value, String> {
    on_shells(app, move |core| core.shell_output(&shell_id, lines)).await
}

#[tauri::command]
pub async fn orchestrator_shell_stop(app: AppHandle, shell_id: String) -> Result<Value, String> {
    on_shells(app, move |core| core.stop_shell(&shell_id)).await
}

#[tauri::command]
pub async fn orchestrator_shell_restart(app: AppHandle, shell_id: String) -> Result<Value, String> {
    on_shells(app, move |core| core.restart_shell(&shell_id)).await
}

#[tauri::command]
pub async fn orchestrator_shell_remove(app: AppHandle, shell_id: String) -> Result<Value, String> {
    on_shells(app, move |core| core.remove_shell(&shell_id)).await
}
