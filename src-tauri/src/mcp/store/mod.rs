use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::mcp::agents::{adapter, McpSource};
use crate::mcp::model::{
    capability, EnvEntry, EnvMap, McpAgent, McpAgentSnapshot, McpCapability, McpScope, McpServer,
    McpSourceKind, McpTimeouts, McpTransport, ALL_MCP_AGENTS,
};

mod scan;
mod sync;
mod write;

use scan::scan_inner;
pub use sync::McpSyncOutcome;
use sync::{find_server, sync_inner};
pub use write::McpWriteReport;
use write::{mutate, parse_source_kind, Mutation};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpConfigPath {
    pub agent: McpAgent,
    pub scope: McpScope,
    pub kind: McpSourceKind,
    pub path: String,
    pub exists: bool,
}

fn requested_agents(agents: Option<Vec<String>>) -> Vec<McpAgent> {
    match agents {
        Some(list) => {
            let picked: Vec<McpAgent> =
                list.iter().filter_map(|raw| McpAgent::parse(raw)).collect();
            if picked.is_empty() {
                ALL_MCP_AGENTS.to_vec()
            } else {
                picked
            }
        }
        None => ALL_MCP_AGENTS.to_vec(),
    }
}

fn repo_path(repo: Option<String>) -> Option<PathBuf> {
    let raw = repo?;
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(PathBuf::from(trimmed))
    }
}

fn config_paths_inner(scope: McpScope, repo: Option<String>) -> Vec<McpConfigPath> {
    let repo = repo_path(repo);
    let repo_ref = repo.as_deref();
    ALL_MCP_AGENTS
        .iter()
        .flat_map(|agent| {
            adapter(*agent)
                .config_sources(scope, repo_ref)
                .into_iter()
                .map(move |source| McpConfigPath {
                    agent: *agent,
                    scope,
                    kind: source.kind,
                    exists: source.path.is_file(),
                    path: source.path.to_string_lossy().to_string(),
                })
        })
        .collect()
}

#[tauri::command]
pub async fn mcp_scan(
    scope: McpScope,
    repo: Option<String>,
    agents: Option<Vec<String>>,
) -> Result<Vec<McpAgentSnapshot>, String> {
    tokio::task::spawn_blocking(move || scan_inner(scope, repo, agents))
        .await
        .map_err(|error| format!("mcp_scan:{error}"))
}

#[tauri::command]
pub async fn mcp_config_paths(
    scope: McpScope,
    repo: Option<String>,
) -> Result<Vec<McpConfigPath>, String> {
    tokio::task::spawn_blocking(move || config_paths_inner(scope, repo))
        .await
        .map_err(|error| format!("mcp_config_paths:{error}"))
}

#[tauri::command]
pub fn mcp_capabilities() -> Vec<McpCapability> {
    ALL_MCP_AGENTS
        .iter()
        .map(|agent| capability(*agent))
        .collect()
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpEnvInput {
    pub key: String,
    #[serde(default)]
    pub value: Option<String>,
    #[serde(default)]
    pub passthrough_from: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum McpTransportInput {
    Stdio {
        command: String,
        #[serde(default)]
        args: Vec<String>,
        #[serde(default)]
        cwd: Option<String>,
    },
    Http {
        url: String,
        #[serde(default)]
        headers: Vec<McpEnvInput>,
    },
    Sse {
        url: String,
        #[serde(default)]
        headers: Vec<McpEnvInput>,
    },
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerInput {
    pub name: String,
    pub transport: McpTransportInput,
    #[serde(default)]
    pub env: Vec<McpEnvInput>,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub timeouts: McpTimeouts,
    #[serde(default)]
    pub bearer_token_env_var: Option<String>,
}

fn env_map(inputs: &[McpEnvInput]) -> EnvMap {
    inputs
        .iter()
        .filter(|input| !input.key.trim().is_empty())
        .map(|input| {
            (
                input.key.trim().to_string(),
                EnvEntry {
                    literal: input.value.clone(),
                    passthrough_from: input.passthrough_from.clone(),
                },
            )
        })
        .collect()
}

fn to_server(input: McpServerInput) -> Result<McpServer, String> {
    let name = input.name.trim().to_string();
    if name.is_empty() || name.contains(['/', '\\', '"', '\n']) {
        return Err("invalid_name".to_string());
    }
    let transport = match input.transport {
        McpTransportInput::Stdio { command, args, cwd } => {
            if command.trim().is_empty() {
                return Err("invalid_command".to_string());
            }
            McpTransport::Stdio {
                command: command.trim().to_string(),
                args,
                cwd,
            }
        }
        McpTransportInput::Http { url, headers } => {
            if url.trim().is_empty() {
                return Err("invalid_url".to_string());
            }
            McpTransport::Http {
                url: url.trim().to_string(),
                headers: env_map(&headers),
            }
        }
        McpTransportInput::Sse { url, headers } => {
            if url.trim().is_empty() {
                return Err("invalid_url".to_string());
            }
            McpTransport::Sse {
                url: url.trim().to_string(),
                headers: env_map(&headers),
            }
        }
    };
    Ok(McpServer {
        name,
        transport,
        env: env_map(&input.env),
        enabled: input.enabled,
        timeouts: input.timeouts,
        bearer_token_env_var: input.bearer_token_env_var,
    })
}

#[tauri::command]
pub async fn mcp_upsert(
    app: tauri::AppHandle,
    agent: String,
    scope: McpScope,
    repo: Option<String>,
    server: McpServerInput,
    source_kind: Option<String>,
) -> Result<McpWriteReport, String> {
    let agent = McpAgent::parse(&agent).ok_or_else(|| "unknown_agent".to_string())?;
    let kind = parse_source_kind(source_kind)?;
    let server = to_server(server)?;
    tokio::task::spawn_blocking(move || {
        mutate(
            &app,
            agent,
            scope,
            repo,
            kind,
            Mutation::Upsert(Box::new(server)),
        )
    })
    .await
    .map_err(|error| format!("mcp_upsert:{error}"))?
}

#[tauri::command]
pub async fn mcp_remove(
    app: tauri::AppHandle,
    agent: String,
    scope: McpScope,
    repo: Option<String>,
    name: String,
    source_kind: Option<String>,
) -> Result<McpWriteReport, String> {
    let agent = McpAgent::parse(&agent).ok_or_else(|| "unknown_agent".to_string())?;
    let kind = parse_source_kind(source_kind)?;
    tokio::task::spawn_blocking(move || {
        mutate(&app, agent, scope, repo, kind, Mutation::Remove(name))
    })
    .await
    .map_err(|error| format!("mcp_remove:{error}"))?
}

#[tauri::command]
pub async fn mcp_set_enabled(
    app: tauri::AppHandle,
    agent: String,
    scope: McpScope,
    repo: Option<String>,
    name: String,
    enabled: bool,
    source_kind: Option<String>,
) -> Result<McpWriteReport, String> {
    let agent = McpAgent::parse(&agent).ok_or_else(|| "unknown_agent".to_string())?;
    let kind = parse_source_kind(source_kind)?;
    tokio::task::spawn_blocking(move || {
        mutate(
            &app,
            agent,
            scope,
            repo,
            kind,
            Mutation::SetEnabled(name, enabled),
        )
    })
    .await
    .map_err(|error| format!("mcp_set_enabled:{error}"))?
}

#[tauri::command]
pub async fn mcp_sync(
    app: tauri::AppHandle,
    from: String,
    to: Vec<String>,
    scope: McpScope,
    repo: Option<String>,
    name: String,
    overwrite: Option<bool>,
) -> Result<Vec<McpSyncOutcome>, String> {
    let from = McpAgent::parse(&from).ok_or_else(|| "unknown_agent".to_string())?;
    let targets: Vec<McpAgent> = to.iter().filter_map(|raw| McpAgent::parse(raw)).collect();
    if targets.is_empty() {
        return Err("unknown_agent".to_string());
    }
    tokio::task::spawn_blocking(move || {
        sync_inner(
            &app,
            from,
            targets,
            scope,
            repo,
            name,
            overwrite.unwrap_or(false),
        )
    })
    .await
    .map_err(|error| format!("mcp_sync:{error}"))?
}

fn reveal_inner(
    agent: McpAgent,
    scope: McpScope,
    repo: Option<String>,
    source_kind: Option<McpSourceKind>,
    name: String,
    key: String,
    header: bool,
) -> Result<String, String> {
    let repo = repo_path(repo);
    let sources: Vec<McpSource> = adapter(agent)
        .config_sources(scope, repo.as_deref())
        .into_iter()
        .filter(|source| source_kind.is_none_or(|kind| source.kind == kind))
        .collect();
    if sources.is_empty() {
        return Err("unsupported_scope".to_string());
    }
    reveal_from(agent, &sources, &name, &key, header)
}

fn reveal_from(
    agent: McpAgent,
    sources: &[McpSource],
    name: &str,
    key: &str,
    header: bool,
) -> Result<String, String> {
    let server = find_server(agent, sources, name)?;
    let source = if header {
        server
            .transport
            .headers()
            .cloned()
            .ok_or_else(|| "not_found".to_string())?
    } else {
        server.env
    };
    source
        .get(key)
        .and_then(|entry| entry.literal.clone())
        .ok_or_else(|| "not_found".to_string())
}

/// The only path by which a stored value reaches the webview, one key per click.
#[tauri::command]
pub async fn mcp_reveal_env(
    agent: String,
    scope: McpScope,
    repo: Option<String>,
    name: String,
    key: String,
    header: Option<bool>,
    source_kind: Option<String>,
) -> Result<String, String> {
    let agent = McpAgent::parse(&agent).ok_or_else(|| "unknown_agent".to_string())?;
    let kind = parse_source_kind(source_kind)?;
    tokio::task::spawn_blocking(move || {
        reveal_inner(agent, scope, repo, kind, name, key, header.unwrap_or(false))
    })
    .await
    .map_err(|error| format!("mcp_reveal_env:{error}"))?
}

#[cfg(test)]
mod tests;
