//! Copying one server from an agent's config into the other agents' configs.

use std::fs;
use std::path::Path;

use serde::Serialize;

use super::repo_path;
use super::scan::scan_agent;
use super::write::{apply_to_source, backup_dir, pick_source, Mutation};
use crate::mcp::agents::{adapter, McpSource};
use crate::mcp::model::{is_alethe_managed, McpAgent, McpScope, McpServer};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpSyncOutcome {
    pub agent: McpAgent,
    pub status: &'static str,
    pub unsupported: Vec<crate::mcp::model::UnsupportedField>,
    pub error: Option<String>,
    pub path: Option<String>,
}

pub(super) fn read_server(
    agent: McpAgent,
    scope: McpScope,
    repo: Option<&Path>,
    name: &str,
) -> Result<McpServer, String> {
    let sources = adapter(agent).config_sources(scope, repo);
    if sources.is_empty() {
        return Err("unsupported_scope".to_string());
    }
    find_server(agent, &sources, name)
}

pub(super) fn find_server(
    agent: McpAgent,
    sources: &[McpSource],
    name: &str,
) -> Result<McpServer, String> {
    for source in sources {
        let Ok(raw) = fs::read_to_string(&source.path) else {
            continue;
        };
        let Ok(servers) = adapter(agent).parse(&raw, source) else {
            continue;
        };
        if let Some(server) = servers.into_iter().find(|server| server.name == name) {
            return Ok(server);
        }
    }
    Err("not_found".to_string())
}

pub(super) fn refuse_managed(name: &str) -> Result<(), String> {
    if is_alethe_managed(name) {
        Err("alethe_managed".to_string())
    } else {
        Ok(())
    }
}

pub(super) fn sync_target_ready(
    agent: McpAgent,
    scope: McpScope,
    repo: Option<&Path>,
) -> Result<(), String> {
    let snapshot = scan_agent(agent, scope, repo, &[]);
    if !snapshot.installed {
        return Err("not_installed".to_string());
    }
    if !snapshot
        .sources
        .iter()
        .any(|source| source.parse_error.is_none() && source.writable)
    {
        return Err("not_writable".to_string());
    }
    Ok(())
}

/// Copies one server between agents entirely inside the backend, so a stored secret is
/// never round-tripped through the webview to be written somewhere else.
pub(super) fn sync_inner(
    app: &tauri::AppHandle,
    from: McpAgent,
    targets: Vec<McpAgent>,
    scope: McpScope,
    repo: Option<String>,
    name: String,
    overwrite: bool,
) -> Result<Vec<McpSyncOutcome>, String> {
    refuse_managed(&name)?;
    let repo = repo_path(repo);
    let source = read_server(from, scope, repo.as_deref(), &name)?;
    let backups = backup_dir(app);

    let outcomes = targets
        .into_iter()
        .filter(|agent| *agent != from)
        .map(|agent| {
            if let Err(error) = sync_target_ready(agent, scope, repo.as_deref()) {
                return McpSyncOutcome {
                    agent,
                    status: "skipped",
                    unsupported: Vec::new(),
                    error: Some(error),
                    path: None,
                };
            }
            let unsupported = crate::mcp::model::unsupported_fields(agent, &source);
            if !unsupported.is_empty() {
                return McpSyncOutcome {
                    agent,
                    status: "blocked",
                    unsupported,
                    error: None,
                    path: None,
                };
            }
            if !overwrite && read_server(agent, scope, repo.as_deref(), &name).is_ok() {
                return McpSyncOutcome {
                    agent,
                    status: "skipped",
                    unsupported: Vec::new(),
                    error: None,
                    path: None,
                };
            }
            let target = match pick_source(agent, scope, repo.as_deref(), &name, None, true) {
                Ok(target) => target,
                Err(error) => {
                    return McpSyncOutcome {
                        agent,
                        status: "failed",
                        unsupported: Vec::new(),
                        error: Some(error),
                        path: None,
                    }
                }
            };
            match apply_to_source(
                agent,
                &target,
                Mutation::Upsert(Box::new(source.clone())),
                backups.as_deref(),
            ) {
                Ok(report) => McpSyncOutcome {
                    agent,
                    status: "written",
                    unsupported: Vec::new(),
                    error: None,
                    path: Some(report.path),
                },
                Err(error) => McpSyncOutcome {
                    agent,
                    status: "failed",
                    unsupported: Vec::new(),
                    error: Some(error),
                    path: None,
                },
            }
        })
        .collect();

    Ok(outcomes)
}
