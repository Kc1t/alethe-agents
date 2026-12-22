//! The MCP entry points: tool calls with their headroom, restarts, and the JSON-RPC transport.

use super::*;

pub(super) fn string_list(arguments: &Map<String, Value>, key: &str) -> Vec<String> {
    arguments
        .get(key)
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(ToOwned::to_owned)
                .collect()
        })
        .unwrap_or_default()
}

/// An optional model or effort name. A Claude model becomes a command-line argument, so a value that
/// is empty, contains whitespace or starts with `-` is refused rather than passed on.
pub(super) fn option_name(
    arguments: &Map<String, Value>,
    key: &str,
) -> Result<Option<String>, String> {
    match arguments.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(value))
            if !value.is_empty()
                && !value.starts_with('-')
                && !value.chars().any(|c| c.is_whitespace() || c.is_control()) =>
        {
            Ok(Some(value.clone()))
        }
        Some(other) => Err(format!(
            "{key} must be a name without spaces that does not start with '-', got {other}"
        )),
    }
}

pub(super) fn required_str(arguments: &Map<String, Value>, key: &str) -> Result<String, String> {
    arguments
        .get(key)
        .and_then(Value::as_str)
        .map(ToOwned::to_owned)
        .ok_or_else(|| format!("{key} is required"))
}

/// The `alethe_delegate` arguments that run `job`'s request again as a new worker. An isolated
/// worker ran in `<repo>/.alethe/worktrees/<id>` (see `isolate_worktree`), so its rerun asks for a
/// fresh worktree of that same repository instead of reusing the old one.
pub(super) fn restart_arguments(job: &Job) -> Map<String, Value> {
    let repository = job
        .worktree
        .as_deref()
        .and_then(|path| std::path::Path::new(path).ancestors().nth(3))
        .map(|root| root.to_string_lossy().into_owned());
    let mut arguments = Map::new();
    arguments.insert("tasks".into(), json!([job.spec]));
    arguments.insert(
        "cwd".into(),
        json!(repository.unwrap_or_else(|| job.cwd.clone())),
    );
    if let Some(label) = &job.run_label {
        arguments.insert("label".into(), json!(label));
    }
    arguments.insert("isolate".into(), json!(job.worktree.is_some()));
    // `approval_policy` holds the JSON the delegate built: a `granular` object when the worker was
    // asked to stop before reaching outside its workspace, the string "never" otherwise.
    arguments.insert(
        "askForApproval".into(),
        json!(job.approval_policy.contains("granular")),
    );
    arguments.insert("webSearch".into(), json!(job.web_search));
    // The rule set the first run was delegated with rides along, so the rerun follows it too.
    if let Some(rules) = &job.rules_name {
        arguments.insert("rules".into(), json!(rules));
    }
    // A role sets the agent, model, effort, sandbox and budget again, as it does for the planner,
    // and refuses any of them passed alongside it. Without one, the worker runs again on what it
    // was given.
    if let Some(role) = &job.role {
        arguments.insert("role".into(), json!(role));
        return arguments;
    }
    arguments.insert("agent".into(), json!(job.agent));
    if let Some(model) = &job.model {
        arguments.insert("model".into(), json!(model));
    }
    if let Some(effort) = &job.effort {
        arguments.insert("effort".into(), json!(effort));
    }
    arguments.insert("readOnly".into(), json!(job.sandbox == SANDBOX_READ_ONLY));
    arguments.insert(
        "timeoutSeconds".into(),
        json!(job.timeout_ms.map_or(0, |ms| ms / 1000)),
    );
    arguments
}

/// The board's Restart: runs a worker's request again as a new worker under the same planner,
/// stopping the old one first while it is still active.
pub fn restart_job(core: &Core, job_id: &str) -> Result<Value, String> {
    let (arguments, planner, active, playbook) = {
        let inner = guard(&core.inner);
        let job = inner
            .jobs
            .get(job_id)
            .ok_or_else(|| format!("unknown job {job_id}"))?;
        let active = [STATUS_QUEUED, STATUS_RUNNING, STATUS_BLOCKED].contains(&job.status.as_str());
        (
            restart_arguments(job),
            job.planner_id.clone(),
            active,
            job.playbook.clone(),
        )
    };
    if active {
        let mut cancel = Map::new();
        cancel.insert("jobIds".into(), json!([job_id]));
        call_tool(core, "alethe_cancel", &cancel, None)?;
    }
    let restarted = call_tool(core, "alethe_delegate", &arguments, planner.as_deref())?;
    // The rerun repeats the resolved agent, model and effort, so it keeps the phase it ran for.
    if let Some(tag) = playbook {
        core.tag_playbook(&restarted, tag);
    }
    Ok(restarted)
}

/// Every tool answers with the current per-agent headroom, because a tool result is the only
/// channel this transport can push to the planner — see the roadmap's Phase 5 note on why a
/// `tools/list_changed` notification is not an option here.
pub fn call_tool(
    core: &Core,
    name: &str,
    arguments: &Map<String, Value>,
    planner: Option<&str>,
) -> Result<Value, String> {
    call_requested_tool(core, name, arguments, planner, None)
}

/// `request` is the id of the MCP request it came in.
fn call_requested_tool(
    core: &Core,
    name: &str,
    arguments: &Map<String, Value>,
    planner: Option<&str>,
    request: Option<&str>,
) -> Result<Value, String> {
    // Answered as they are: quotas have no place in an answer that may come from another computer.
    if let Some(answer) = core.call_workspace_tool(name, arguments, planner, request) {
        return answer;
    }
    let mut value = dispatch_tool(core, name, arguments, planner)?;
    let (Some(block), Some(map)) = (core.fitness_block(), value.as_object_mut()) else {
        return Ok(value);
    };
    if name == "alethe_delegate" {
        let ids: Vec<String> = map
            .get("jobs")
            .and_then(Value::as_array)
            .map(|jobs| {
                jobs.iter()
                    .filter_map(|job| job.get("id").and_then(Value::as_str))
                    .map(ToOwned::to_owned)
                    .collect()
            })
            .unwrap_or_default();
        // The agent the workers run on: a call made with a role has no `agent` of its own.
        let requested = ids
            .first()
            .and_then(|id| guard(&core.inner).jobs.get(id).map(|job| job.agent.clone()))
            .or_else(|| {
                arguments
                    .get("agent")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned)
            })
            .unwrap_or_else(|| "codex".to_string());
        let requested = requested.as_str();
        let threshold = guard(&core.inner).routing.critical_threshold;
        if let Some(note) = routing_note(&block, requested, threshold) {
            for id in ids {
                core.set_job_routing(&id, note.clone());
            }
        }
        if let Some(hint) = headroom_hint(&block, requested, threshold) {
            map.insert("headroomHint".into(), hint);
        }
    }
    map.insert("fitness".into(), block);
    Ok(value)
}

// A named planner runs in its own terminal's folder; Alethe's own directory is never a project.
pub(super) fn delegate_cwd(
    core: &Core,
    arguments: &Map<String, Value>,
    planner: Option<&str>,
) -> Result<String, String> {
    if let Some(cwd) = arguments
        .get("cwd")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|cwd| !cwd.is_empty())
    {
        return Ok(cwd.to_string());
    }
    match planner {
        Some(planner) => core.planner_cwd(planner).ok_or_else(|| {
            "cwd is required: Alethe does not know your terminal's folder, so pass cwd with the \
             project's folder"
                .to_string()
        }),
        None => std::env::current_dir()
            .map(|path| path.to_string_lossy().into_owned())
            .map_err(|_| "cwd is required".to_string()),
    }
}

// ------------------------------------------------------------------ transport

/// One JSON-RPC message in, one response out. `None` means the message was a notification and
/// the caller should answer 202 with no body.
pub fn handle_mcp_body(core: &Core, body: &str, planner: Option<&str>) -> Option<String> {
    let message: Value = match serde_json::from_str(body) {
        Ok(message) => message,
        Err(error) => {
            return Some(
                json!({
                    "jsonrpc": "2.0",
                    "id": null,
                    "error": { "code": -32700, "message": format!("parse error: {error}") }
                })
                .to_string(),
            )
        }
    };
    if let Some(planner) = planner {
        core.touch_planner(planner);
    }
    let method = message.get("method").and_then(Value::as_str).unwrap_or("");
    let params = message.get("params").cloned().unwrap_or(Value::Null);
    if method == "notifications/cancelled" {
        core.cancel_workspace_call(planner, &params["requestId"].to_string());
    }
    if method == "initialize" {
        core.forget_cancelled_calls(planner);
    }
    let id = message.get("id").cloned()?;

    let response = match method {
        "initialize" => json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": {
                "protocolVersion": params
                    .get("protocolVersion")
                    .and_then(Value::as_str)
                    .unwrap_or("2025-06-18"),
                "capabilities": { "tools": { "listChanged": false } },
                "serverInfo": { "name": "alethe", "title": "Alethe", "version": "1" },
                "instructions": planner_instructions(core, planner)
            }
        }),
        "tools/list" => {
            json!({ "jsonrpc": "2.0", "id": id, "result": { "tools": tools_for(core, planner) } })
        }
        "tools/call" => {
            let name = params
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let empty = Map::new();
            let arguments = params
                .get("arguments")
                .and_then(Value::as_object)
                .unwrap_or(&empty);
            match call_requested_tool(core, name, arguments, planner, Some(&id.to_string())) {
                Ok(value) => json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": { "content": [{ "type": "text", "text": tool_text(value) }] }
                }),
                Err(error) => json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": {
                        "content": [{ "type": "text", "text": format!("error: {error}") }],
                        "isError": true
                    }
                }),
            }
        }
        "ping" => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
        other => json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": { "code": -32601, "message": format!("unknown method {other}") }
        }),
    };

    Some(response.to_string())
}
