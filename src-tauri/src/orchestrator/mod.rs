//! Tauri glue for the delegation core in `orchestrator_core`.
//!
//! The MCP server is hosted in-process over HTTP on the `agent_events` listener, so worker state
//! lives next to the UI instead of in a sidecar.

mod board;
mod command;
mod provider_catalog;
pub(crate) mod setup;
pub(crate) mod shell_host;
mod skill_playbooks;
mod skill_policy;
mod skill_usage;
#[cfg(test)]
mod tests;

use std::sync::{atomic::AtomicBool, Arc};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

use crate::agents::cli_resolver;
use crate::orchestrator_core::{Core, Launcher, OrchestrationSettings, Planner};
use skill_policy::write_skill_policy;

pub use board::*;
pub use command::*;
pub use provider_catalog::*;
pub use skill_playbooks::*;
pub use skill_usage::*;

const JOBS_EVENT: &str = "orchestrator://jobs";
const JOB_ACTIVITY_EVENT: &str = "orchestrator://job-activity";

#[derive(Default)]
pub struct OrchestratorState {
    core: Core,
    prepared: AtomicBool,
    restored: AtomicBool,
}

impl OrchestratorState {
    pub fn core(&self) -> &Core {
        &self.core
    }

    /// The board as `orchestrator_jobs` returns it, for the remote control view.
    pub(crate) fn board(&self) -> Value {
        self.core.snapshot()
    }
}

// Cheap enough for app start, unlike resolving the launchers: settings applied at load need it.
fn restore(app: &AppHandle, state: &OrchestratorState) {
    let Some(_setup) = crate::orchestrator::setup::claim(&state.restored) else {
        return;
    };
    let core = state.core.clone();
    // History outlives the app: what each worker was asked and reported is kept, and Codex keeps
    // the thread itself, so a worker can be started again with its context intact.
    if let Ok(path) = crate::system::paths::orchestrator_store_path(app) {
        core.set_store(path);
        core.restore();
    }
    let handle = app.clone();
    core.set_observer(Arc::new(move |snapshot: Value| {
        let _ = handle.emit(JOBS_EVENT, snapshot);
    }));
    let handle = app.clone();
    core.set_activity_observer(Arc::new(move |activity: Value| {
        let _ = handle.emit(JOB_ACTIVITY_EVENT, activity);
    }));
}

/// Resolving the launcher lazily keeps a missing Codex install from blocking app start; the
/// failure then surfaces as a delivery on the job that needed it. Resolving it scans PATH, so it
/// happens once rather than on every request.
fn prepare(app: &AppHandle, state: &OrchestratorState) {
    restore(app, state);
    let Some(_setup) = crate::orchestrator::setup::claim(&state.prepared) else {
        return;
    };
    let core = state.core.clone();
    if let Some(program) = cli_resolver::find_windows_cli_launcher("codex") {
        let mut launcher = Launcher::codex_app_server(program);
        #[cfg(windows)]
        launcher.env.push((
            "Path".to_string(),
            crate::orchestrator_core::path_without_store_aliases(&cli_resolver::rebuilt_path()),
        ));
        core.set_launcher(launcher);
    }
    if let Some(program) = cli_resolver::find_windows_cli_launcher("claude") {
        core.set_launcher(Launcher::claude_headless(program));
    }
    if let Some(program) = cli_resolver::find_windows_cli_launcher("opencode") {
        core.set_launcher(Launcher::opencode_run(program));
    }
    if let Some(program) = cli_resolver::find_windows_cli_launcher("antigravity") {
        core.set_launcher(Launcher::antigravity_headless(program));
    }
    core.set_free_models(Arc::new(crate::agents::opencode_freeway::free_models));
    core.set_shell_host(Arc::new(
        crate::orchestrator::shell_host::PtyShellHost::new(app.clone()),
    ));
}

pub fn handle_mcp_body(
    app: Option<&AppHandle>,
    state: &OrchestratorState,
    body: &str,
    planner: Option<&str>,
) -> Option<String> {
    if let Some(app) = app {
        prepare(app, state);
    }
    crate::orchestrator_core::handle_mcp_body(&state.core, body, planner)
}

#[tauri::command(async)]
pub fn orchestrator_mcp_config_path(
    app: AppHandle,
    planner_id: String,
    planner_label: String,
    planner_agent: String,
    planner_cwd: Option<String>,
    orchestrate: Option<bool>,
) -> Result<String, String> {
    let state = app.state::<OrchestratorState>();
    prepare(&app, &state);
    state.core.register_planner(Planner {
        id: planner_id.clone(),
        label: planner_label,
        agent: planner_agent,
        cwd: planner_cwd,
        orchestrate: orchestrate.unwrap_or_default(),
    });
    let endpoint = crate::agents::events::agent_hooks_endpoint()?;
    let token = crate::agents::events::agent_hooks_token();
    let config = json!({
        "mcpServers": {
            "alethe": {
                "type": "http",
                "url": format!("{endpoint}/mcp"),
                "headers": {
                    "X-Alethe-Token": token,
                    // One config per terminal, so a request says which session it came from.
                    "X-Alethe-Planner": planner_id
                }
            }
        }
    });
    // Namespaced by port, like the agent hooks file: two instances writing one shared path would
    // leave whichever started last owning it, pointing the other one's terminals at the wrong app.
    let port = endpoint.rsplit(':').next().unwrap_or("0");
    let safe: String = planner_id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let path = std::env::temp_dir().join(format!("alethe-orchestrator-mcp-{port}-{safe}.json"));
    let body = serde_json::to_string_pretty(&config).map_err(|error| error.to_string())?;
    std::fs::write(&path, body).map_err(|error| format!("write_failed:{error}"))?;
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command(async)]
pub fn orchestrator_jobs(app: AppHandle, state: tauri::State<'_, OrchestratorState>) -> Value {
    restore(&app, &state);
    state.core.snapshot()
}

#[tauri::command]
pub fn orchestrator_set_concurrency(
    app: AppHandle,
    state: tauri::State<'_, OrchestratorState>,
    limit: usize,
) {
    restore(&app, &state);
    state.core.set_concurrency_limit(limit);
}

/// The Orchestration settings from Preferences, sent when the app loads and whenever they change.
#[tauri::command(async)]
pub fn orchestrator_apply_settings(
    app: AppHandle,
    state: tauri::State<'_, OrchestratorState>,
    settings: OrchestrationSettings,
    sequence: Option<u64>,
) -> Result<(), String> {
    crate::orchestrator::setup::apply_in_order(sequence, || {
        write_skill_policy(&settings)?;
        // Restored first, so the stored limit never overwrites the one being applied.
        restore(&app, &state);
        state.core.apply_settings(settings);
        Ok(())
    })
}

#[tauri::command]
pub fn orchestrator_set_playbooks(state: tauri::State<'_, OrchestratorState>, document: Value) {
    state.core.set_playbooks(document);
}

/// The Codex models and efforts the Orchestration settings offer for a role.
#[tauri::command]
pub async fn orchestrator_codex_models(
    app: AppHandle,
    state: tauri::State<'_, OrchestratorState>,
) -> Result<Value, String> {
    prepare(&app, &state);
    let core = state.core.clone();
    tauri::async_runtime::spawn_blocking(move || core.list_codex_models())
        .await
        .map_err(|error| error.to_string())?
}

/// Fed by the same usage poll that drives the warning chip, so the planner and the person read the
/// same numbers at the same cadence.
#[tauri::command]
pub fn orchestrator_set_agent_fitness(
    state: tauri::State<'_, OrchestratorState>,
    agent: String,
    snapshot: Value,
) {
    state.core.set_agent_fitness(&agent, snapshot);
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleSetInput {
    pub id: String,
    pub name: String,
    pub text: String,
    #[serde(default)]
    pub when: String,
}

/// The person's sets, pushed from the frontend whenever they change. An empty list is a real
/// choice ("I removed them all") and is stored as such.
#[tauri::command]
pub fn orchestrator_set_rule_sets(
    state: tauri::State<'_, OrchestratorState>,
    sets: Vec<RuleSetInput>,
) {
    state.core.set_rule_sets(
        sets.into_iter()
            .map(|set| crate::orchestrator_core::RuleSet {
                id: set.id,
                name: set.name,
                text: set.text,
                when: set.when.trim().to_string(),
            })
            .collect(),
    );
}

/// What ships with Alethe, so the editor can show ours and restore one.
#[tauri::command]
pub fn orchestrator_default_rule_sets() -> Value {
    json!(crate::orchestrator_core::default_rule_sets()
        .into_iter()
        .map(|set| json!({ "id": set.id, "name": set.name, "text": set.text, "when": set.when }))
        .collect::<Vec<_>>())
}

/// The pane answers a blocked worker directly: the person is already looking at the question.
#[tauri::command]
pub fn orchestrator_answer(
    state: tauri::State<'_, OrchestratorState>,
    job_id: String,
    decision: String,
) -> Result<Value, String> {
    state.core.answer(&job_id, &decision)
}

#[tauri::command(async)]
pub fn orchestrator_job_diff(
    state: tauri::State<'_, OrchestratorState>,
    job_id: String,
) -> Result<String, String> {
    state.core.job_diff(&job_id)
}

#[tauri::command(async)]
pub fn orchestrator_job_activity(
    state: tauri::State<'_, OrchestratorState>,
    job_id: String,
) -> Value {
    state.core.job_activity(&job_id)
}

/// Interrupts a running worker and settles it as cancelled — the same path `alethe_cancel` takes.
#[tauri::command]
pub fn orchestrator_cancel_job(
    state: tauri::State<'_, OrchestratorState>,
    job_id: String,
) -> Value {
    json!({ "cancelled": state.core.cancel_jobs(&[job_id]) })
}

#[tauri::command]
pub fn orchestrator_clear_finished(
    state: tauri::State<'_, OrchestratorState>,
    planner_id: Option<String>,
) -> Value {
    json!({ "removed": state.core.clear_settled_jobs(planner_id.as_deref()) })
}

/// The board's Restart: the same request again as a new worker under the same planner.
#[tauri::command]
pub fn orchestrator_restart(
    state: tauri::State<'_, OrchestratorState>,
    job_id: String,
) -> Result<Value, String> {
    crate::orchestrator_core::restart_job(&state.core, &job_id)
}
