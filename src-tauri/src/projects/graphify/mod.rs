//! Graphify integration: graph generation, parsing for Cytoscape, and graph snapshots with rollback.

use crate::agents::provider_common::run_blocking;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::process::Command;

use nanoid::nanoid;
use serde::Serialize;
use serde_json::Value;

use crate::agents::provider_common::now_ms;
use crate::git::control::{hide_console, repository_root};

mod snapshots;
pub use snapshots::*;

const DEFAULT_COMMAND: &str = "graphify";
/// The Graphify CLI has no `--mcp` flag; its MCP server is this separate console script.
const DEFAULT_MCP_COMMAND: &str = "graphify-mcp";

/// Above this many nodes the result is truncated (flagged `truncated`).
const MAX_VIZ_NODES: usize = 3000;

const GRAPH_SUBDIR: &str = "graphify-out";
const GRAPH_FILE: &str = "graph.json";
const SNAPSHOTS_SUBDIR: &str = "graph-snapshots";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphifyStatus {
    available: bool,
    command: String,
    version: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphNode {
    id: String,
    label: String,
    kind: Option<String>,
    group: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphEdge {
    id: String,
    source: String,
    target: String,
    label: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphData {
    nodes: Vec<GraphNode>,
    edges: Vec<GraphEdge>,
    node_count: usize,
    edge_count: usize,
    truncated: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotInfo {
    id: String,
    path: String,
    created_ms: u64,
    size_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphDiff {
    nodes_added: usize,
    nodes_removed: usize,
    edges_added: usize,
    edges_removed: usize,
}

fn short_hash(input: &str) -> String {
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    input.hash(&mut hasher);
    format!("{:x}", hasher.finish())
}

fn graph_path(root: &Path) -> PathBuf {
    root.join(GRAPH_SUBDIR).join(GRAPH_FILE)
}

fn snapshots_dir(root: &Path) -> PathBuf {
    root.join(".alethe").join(SNAPSHOTS_SUBDIR)
}

/// `graphify-mcp` takes the graph file; the `\\?\` prefix from `canonicalize` is dropped so
/// the generated configs stay readable.
fn mcp_graph_arg(root: &Path) -> String {
    crate::agents::cli_launch::strip_verbatim_prefix(graph_path(root))
        .to_string_lossy()
        .into_owned()
}

fn mcp_server_spec(command: &str, root: &Path) -> Value {
    serde_json::json!({
        "command": command,
        "args": [ mcp_graph_arg(root) ]
    })
}

fn emit(event_type: &str, project_id: Option<String>, data: Value) {
    crate::system::event_bus::publish_event_simple(
        event_type,
        &format!("graphify-{}", nanoid!()),
        project_id,
        None,
        data,
    );
}

static GENERATING: std::sync::OnceLock<std::sync::Mutex<std::collections::HashSet<PathBuf>>> =
    std::sync::OnceLock::new();

fn generating_set() -> &'static std::sync::Mutex<std::collections::HashSet<PathBuf>> {
    GENERATING.get_or_init(|| std::sync::Mutex::new(std::collections::HashSet::new()))
}

/// `graphify update` builds the code graph without an LLM. The bare `graphify <root>` runs the
/// full extraction, which needs an API key for docs and images and exits without a graph when
/// none is set; it would also spend the user's credits every time a session bootstraps a graph.
fn generation_command(cmd: &str, root: &Path) -> Command {
    let mut generate = crate::process::child_env::command(cmd);
    generate.arg("update").arg(root).current_dir(root);
    hide_console(&mut generate);
    generate
}

fn graphify_ensure_graph_inner(repo: String, command: Option<String>) -> Result<String, String> {
    let root = repository_root(&repo)?;
    if graph_path(&root).is_file() {
        return Ok("exists".to_string());
    }

    if generating_set()
        .lock()
        .map_err(|e| e.to_string())?
        .contains(&root)
    {
        return Ok("generating".to_string());
    }

    let cmd = command.unwrap_or_else(|| DEFAULT_COMMAND.to_string());

    let available = {
        let mut probe = crate::process::child_env::command(&cmd);
        probe.arg("--version");
        hide_console(&mut probe);
        probe.output().map(|o| o.status.success()).unwrap_or(false)
    };
    if !available {
        return Ok("unavailable".to_string());
    }

    {
        let mut set = generating_set().lock().map_err(|e| e.to_string())?;
        if set.contains(&root) {
            return Ok("generating".to_string());
        }
        set.insert(root.clone());
    }

    let root_for_task = root.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let outcome = generation_command(&cmd, &root_for_task).output();
        if let Ok(mut set) = generating_set().lock() {
            set.remove(&root_for_task);
        }
        match outcome {
            Ok(output) if output.status.success() => {
                emit(
                    "GraphUpdated",
                    None,
                    serde_json::json!({ "action": "bootstrap", "repo": root_for_task.to_string_lossy() }),
                );
            }
            Ok(output) => {
                let stderr = String::from_utf8_lossy(&output.stderr);
                eprintln!("[graphify] graph generation failed: {}", stderr.trim());
            }
            Err(error) => eprintln!("[graphify] graph generation did not run: {error}"),
        }
    });

    Ok("started".to_string())
}

#[tauri::command]
pub async fn graphify_ensure_graph(
    repo: String,
    command: Option<String>,
) -> Result<String, String> {
    run_blocking("graphify_ensure_graph", move || {
        graphify_ensure_graph_inner(repo, command)
    })
    .await
}

fn graphify_detect_inner(command: Option<String>) -> Result<GraphifyStatus, String> {
    let cmd = command.unwrap_or_else(|| DEFAULT_COMMAND.to_string());
    let mut probe = crate::process::child_env::command(&cmd);
    probe.arg("--version");
    hide_console(&mut probe);
    match probe.output() {
        Ok(output) if output.status.success() => {
            let version = String::from_utf8_lossy(&output.stdout).trim().to_string();
            Ok(GraphifyStatus {
                available: true,
                command: cmd,
                version: (!version.is_empty()).then_some(version),
            })
        }
        _ => Ok(GraphifyStatus {
            available: false,
            command: cmd,
            version: None,
        }),
    }
}

#[tauri::command]
pub async fn graphify_detect(command: Option<String>) -> Result<GraphifyStatus, String> {
    run_blocking("graphify_detect", move || graphify_detect_inner(command)).await
}

fn graphify_mcp_config_path_inner(repo: String, command: Option<String>) -> Result<String, String> {
    let root = repository_root(&repo)?;
    let cmd = command.unwrap_or_else(|| DEFAULT_MCP_COMMAND.to_string());
    let config = serde_json::json!({
        "mcpServers": { "graphify": mcp_server_spec(&cmd, &root) }
    });
    let file_name = format!(
        "alethe-graphify-mcp-{}.json",
        short_hash(&root.to_string_lossy())
    );
    let path = std::env::temp_dir().join(file_name);
    let body = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    std::fs::write(&path, body).map_err(|e| format!("write_failed:{e}"))?;
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn graphify_mcp_config_path(
    repo: String,
    command: Option<String>,
) -> Result<String, String> {
    run_blocking("graphify_mcp_config_path", move || {
        graphify_mcp_config_path_inner(repo, command)
    })
    .await
}

/// Adds the Graphify MCP server under `mcp` in `opencode.json` (https://opencode.ai/docs/mcp-servers/).
pub(crate) fn graphify_opencode_config_write_inner(
    repo: String,
    command: Option<String>,
) -> Result<(), String> {
    let _guard = crate::agents::provider_common::opencode_json_lock()
        .lock()
        .map_err(|_| "opencode.json lock poisoned".to_string())?;
    let root = repository_root(&repo)?;
    let cmd = command.unwrap_or_else(|| DEFAULT_MCP_COMMAND.to_string());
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
            "graphify".to_string(),
            serde_json::json!({
                "type": "local",
                "command": [cmd, mcp_graph_arg(&root)],
                "enabled": true,
            }),
        );
    }

    let body = serde_json::to_string_pretty(&Value::Object(config)).map_err(|e| e.to_string())?;
    std::fs::write(&path, body).map_err(|e| format!("write_failed:{e}"))
}

#[tauri::command]
pub async fn graphify_opencode_config_write(
    repo: String,
    command: Option<String>,
) -> Result<(), String> {
    run_blocking("graphify_opencode_config_write", move || {
        graphify_opencode_config_write_inner(repo, command)
    })
    .await
}

fn graphify_codex_config_write_inner(repo: String, command: Option<String>) -> Result<(), String> {
    let root = repository_root(&repo)?;
    let cmd = command.unwrap_or_else(|| DEFAULT_MCP_COMMAND.to_string());
    let codex_dir = root.join(".codex");
    std::fs::create_dir_all(&codex_dir).map_err(|e| format!("mkdir_failed:{e}"))?;
    let path = codex_dir.join("config.toml");

    let existing = if path.is_file() {
        std::fs::read_to_string(&path).map_err(|e| format!("read_failed:{e}"))?
    } else {
        String::new()
    };

    let mut kept_lines: Vec<&str> = Vec::new();
    let mut skipping = false;
    for line in existing.lines() {
        let trimmed = line.trim();
        if trimmed == "[mcp_servers.graphify]" {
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

    let toml_escape = |s: &str| s.replace('\\', "\\\\").replace('"', "\\\"");
    let cmd_toml = toml_escape(&cmd);
    let args_toml = format!("\"{}\"", toml_escape(&mcp_graph_arg(&root)));
    body.push_str(&format!(
        "\n[mcp_servers.graphify]\ncommand = \"{cmd_toml}\"\nargs = [{args_toml}]\n",
    ));

    std::fs::write(&path, body).map_err(|e| format!("write_failed:{e}"))
}

#[tauri::command]
pub async fn graphify_codex_config_write(
    repo: String,
    command: Option<String>,
) -> Result<(), String> {
    run_blocking("graphify_codex_config_write", move || {
        graphify_codex_config_write_inner(repo, command)
    })
    .await
}

fn value_to_id(value: &Value) -> Option<String> {
    match value {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

fn first_str<'a>(obj: &'a serde_json::Map<String, Value>, keys: &[&str]) -> Option<&'a str> {
    keys.iter()
        .find_map(|k| obj.get(*k).and_then(|v| v.as_str()))
}

fn graphify_read_graph_inner(repo: String) -> Result<GraphData, String> {
    let root = repository_root(&repo)?;
    let path = graph_path(&root);
    if !path.is_file() {
        return Err("graph_not_found".to_string());
    }
    let raw = std::fs::read_to_string(&path).map_err(|e| format!("read_failed:{e}"))?;
    let value: Value = serde_json::from_str(&raw).map_err(|e| format!("invalid_graph_json:{e}"))?;

    let node_values = value
        .get("nodes")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let edge_values = value
        .get("edges")
        .or_else(|| value.get("links"))
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    let total_nodes = node_values.len();
    let total_edges = edge_values.len();
    let truncated = total_nodes > MAX_VIZ_NODES;

    let mut nodes = Vec::new();
    let mut kept_ids = std::collections::HashSet::new();
    for node in node_values.into_iter().take(MAX_VIZ_NODES) {
        let Some(obj) = node.as_object() else {
            continue;
        };
        let Some(id) = obj.get("id").and_then(value_to_id) else {
            continue;
        };
        let label = first_str(obj, &["label", "name", "title"])
            .map(|s| s.to_string())
            .unwrap_or_else(|| id.clone());
        let kind = first_str(obj, &["type", "kind", "category"]).map(|s| s.to_string());
        let group = first_str(obj, &["group", "community", "module"]).map(|s| s.to_string());
        kept_ids.insert(id.clone());
        nodes.push(GraphNode {
            id,
            label,
            kind,
            group,
        });
    }

    let mut edges = Vec::new();
    for edge in edge_values {
        let Some(obj) = edge.as_object() else {
            continue;
        };
        let (Some(source), Some(target)) = (
            obj.get("source").and_then(value_to_id),
            obj.get("target").and_then(value_to_id),
        ) else {
            continue;
        };

        if !kept_ids.contains(&source) || !kept_ids.contains(&target) {
            continue;
        }
        let label = first_str(obj, &["label", "relation", "type"]).map(|s| s.to_string());
        let id = obj
            .get("id")
            .and_then(value_to_id)
            .unwrap_or_else(|| format!("{source}->{target}"));
        edges.push(GraphEdge {
            id,
            source,
            target,
            label,
        });
    }

    Ok(GraphData {
        nodes,
        edges,
        node_count: total_nodes,
        edge_count: total_edges,
        truncated,
    })
}

#[tauri::command]
pub async fn graphify_read_graph(repo: String) -> Result<GraphData, String> {
    run_blocking("graphify_read_graph", move || {
        graphify_read_graph_inner(repo)
    })
    .await
}

#[cfg(test)]
mod tests;
