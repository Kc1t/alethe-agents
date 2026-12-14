//! How workers are started: the launcher, the Codex thread parameters and the Claude command line.

use super::*;

/// How to start one worker. The app layer resolves this once; the core never guesses.
#[derive(Clone, Debug)]
pub struct Launcher {
    /// Which CLI this launcher starts, so the UI can say who did the work.
    pub kind: String,
    pub program: PathBuf,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
}

impl Launcher {
    pub fn codex_app_server(program: PathBuf) -> Self {
        Self {
            kind: "codex".into(),
            program,
            args: vec!["app-server".into(), "--stdio".into()],
            env: Vec::new(),
        }
    }

    /// `bypassPermissions`: this stream has no interactive approval channel — a tool call needing
    /// permission is auto-denied and reported, not paused for an answer.
    pub fn claude_headless(program: PathBuf) -> Self {
        Self {
            kind: "claude".into(),
            program,
            args: vec![
                "-p".into(),
                "--input-format".into(),
                "stream-json".into(),
                "--output-format".into(),
                "stream-json".into(),
                "--verbose".into(),
                "--permission-mode".into(),
                "bypassPermissions".into(),
            ],
            env: Vec::new(),
        }
    }
}

/// A worker runs its commands inside Codex's sandbox, which uses a lowered token that cannot start
/// anything installed from the Microsoft Store: the launch fails with access denied before the
/// command runs, so the worker can write files but never run a build or a test. Dropping the Store
/// aliases from its PATH leaves it on the system shell, which the sandbox can start. This narrows
/// only what the worker sees, not what it is allowed to touch.
pub fn path_without_store_aliases(path: &str) -> String {
    path.split(';')
        .filter(|entry| !entry.is_empty() && !entry.to_ascii_lowercase().contains("\\windowsapps"))
        .collect::<Vec<_>>()
        .join(";")
}

/// What a new Codex thread starts with. Model and effort are sent only when the planner chose them,
/// so a worker delegated without them runs on whatever the person's own Codex config says.
pub(super) fn thread_start_params(
    cwd: &str,
    approval_policy: &str,
    sandbox: &str,
    web_search: bool,
    model: Option<&str>,
    effort: Option<&str>,
) -> Value {
    let mut config = json!({
        "tools": { "web_search": { "mode": if web_search { "live" } else { "disabled" } } }
    });
    if let Some(effort) = effort {
        config["model_reasoning_effort"] = json!(effort);
    }
    let mut params = json!({
        "cwd": cwd,
        "approvalPolicy": approval_policy_value(approval_policy),
        "approvalsReviewer": "user",
        "sandbox": sandbox,
        "config": config
    });
    if let Some(model) = model {
        params["model"] = json!(model);
    }
    params
}

/// Turns the given Codex plugins off for this thread only. Each one otherwise runs its hooks on
/// every worker start and prompt and sends its context with every call, which a worker that only
/// reads and reports has no use for. The person's own hooks and MCP servers are not plugins and stay.
pub(super) fn disable_plugins(params: &mut Value, plugins: &[String]) {
    for plugin in plugins {
        params["config"]["plugins"][plugin] = json!({ "enabled": false });
    }
}

/// Picking a thread up again takes the same settings it started with. Without them the resumed
/// thread would fall back to the person's config, and a read-only worker could start writing.
pub(super) fn thread_resume_params(
    thread_id: &str,
    cwd: &str,
    approval_policy: &str,
    sandbox: &str,
    web_search: bool,
    model: Option<&str>,
    effort: Option<&str>,
) -> Value {
    let mut params = thread_start_params(cwd, approval_policy, sandbox, web_search, model, effort);
    params["threadId"] = json!(thread_id);
    params
}

/// The models Codex offers, reduced to what the Orchestration settings need: the value to pass
/// as `model`, a name to show and the efforts that model accepts. Hidden models are left out.
pub(super) fn codex_models(result: &Value) -> Value {
    let models: Vec<Value> = result
        .get("data")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|entry| {
            !entry
                .get("hidden")
                .and_then(Value::as_bool)
                .unwrap_or(false)
        })
        .filter_map(|entry| {
            let model = entry.get("model").and_then(Value::as_str)?;
            let efforts: Vec<&str> = entry
                .get("supportedReasoningEfforts")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(|option| option.get("reasoningEffort").and_then(Value::as_str))
                .collect();
            Some(json!({
                "model": model,
                "name": entry.get("displayName").and_then(Value::as_str).unwrap_or(model),
                "defaultEffort": entry.get("defaultReasoningEffort"),
                "efforts": efforts
            }))
        })
        .collect();
    Value::Array(models)
}

/// What a Claude worker's command line adds to its launcher: the session to resume, if any, and the
/// model and effort the planner chose.
pub(super) fn claude_worker_args(
    resume_thread: Option<&str>,
    model: Option<&str>,
    effort: Option<&str>,
) -> Vec<String> {
    let mut args = Vec::new();
    if let Some(thread_id) = resume_thread {
        args.extend(["--resume".to_string(), thread_id.to_string()]);
    }
    if let Some(model) = model {
        args.extend(["--model".to_string(), model.to_string()]);
    }
    if let Some(effort) = effort {
        args.extend(["--effort".to_string(), effort.to_string()]);
    }
    args
}
