//! Reading every agent's MCP config: the mtime-keyed parse cache, install detection and the scan.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use serde_json::Value;

use super::{repo_path, requested_agents};
use crate::agents::provider_common::file_modified_ms;
use crate::mcp::agents::{adapter, McpSource};
use crate::mcp::model::{
    McpAgent, McpAgentSnapshot, McpScope, McpServer, McpServerRecord, McpSourceKind, McpSourceState,
};

pub(super) type CacheKey = (McpAgent, McpSourceKind, PathBuf, Option<String>);

pub(super) struct CacheEntry {
    mtime_ms: u64,
    len: u64,
    servers: Vec<McpServer>,
}

pub(super) static SCAN_CACHE: OnceLock<Mutex<HashMap<CacheKey, CacheEntry>>> = OnceLock::new();

pub(super) fn cache() -> &'static Mutex<HashMap<CacheKey, CacheEntry>> {
    SCAN_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

pub(super) fn cache_key(agent: McpAgent, source: &McpSource) -> CacheKey {
    (
        agent,
        source.kind,
        source.path.clone(),
        source.project_key.clone(),
    )
}

pub(super) fn invalidate(agent: McpAgent, source: &McpSource) {
    if let Ok(mut guard) = cache().lock() {
        guard.remove(&cache_key(agent, source));
    }
}

pub(super) fn is_writable(path: &Path) -> bool {
    match fs::metadata(path) {
        Ok(metadata) => !metadata.permissions().readonly(),
        Err(_) => path.parent().map(|parent| parent.is_dir()).unwrap_or(false),
    }
}

pub(super) fn same_dir(left: &Path, right: &Path) -> bool {
    let normal = |path: &Path| {
        path.to_string_lossy()
            .replace('\\', "/")
            .trim_end_matches('/')
            .to_ascii_lowercase()
    };
    normal(left) == normal(right)
}

// The home dir and the repo root exist for every agent, so they prove nothing about an install.
pub(super) fn source_is_present(path: &Path, shared_roots: &[PathBuf]) -> bool {
    if path.is_file() {
        return true;
    }
    path.parent().is_some_and(|parent| {
        parent.is_dir() && !shared_roots.iter().any(|root| same_dir(root, parent))
    })
}

pub(super) fn agent_is_present(agent: McpAgent, scope: McpScope, repo: Option<&Path>) -> bool {
    let mut shared_roots: Vec<PathBuf> = crate::mcp::agents::mcp_home(&[]).into_iter().collect();
    if let Some(root) = repo {
        shared_roots.push(root.to_path_buf());
    }
    let mut sources = adapter(agent).config_sources(scope, repo);
    if scope == McpScope::Project {
        sources.extend(adapter(agent).config_sources(McpScope::Global, None));
    }
    sources
        .iter()
        .any(|source| source_is_present(&source.path, &shared_roots))
}

/// Antigravity records plugin-contributed configuration in an import manifest but does
/// not name the servers it added, so a contributed server is matched by name prefix.
pub(super) fn antigravity_imports() -> Vec<String> {
    let Some(path) = adapter(McpAgent::Antigravity)
        .config_sources(McpScope::Global, None)
        .first()
        .and_then(|source| {
            source
                .path
                .parent()
                .map(|dir| dir.join("import_manifest.json"))
        })
    else {
        return Vec::new();
    };
    let Ok(raw) = fs::read_to_string(&path) else {
        return Vec::new();
    };
    let Ok(value) = serde_json::from_str::<Value>(&raw) else {
        return Vec::new();
    };
    value
        .get("imports")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.get("name").and_then(Value::as_str))
                .filter(|name| !name.trim().is_empty())
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

pub(super) fn import_owner(imports: &[String], server_name: &str) -> Option<String> {
    let needle = server_name.to_ascii_lowercase();
    imports
        .iter()
        .find(|import| needle.starts_with(&import.to_ascii_lowercase()))
        .cloned()
}

pub(super) fn read_servers(
    agent: McpAgent,
    source: &McpSource,
    mtime_ms: u64,
    len: u64,
) -> Result<Vec<McpServer>, String> {
    let key = cache_key(agent, source);
    if let Ok(guard) = cache().lock() {
        if let Some(entry) = guard.get(&key) {
            if entry.mtime_ms == mtime_ms && entry.len == len {
                return Ok(entry.servers.clone());
            }
        }
    }
    let raw = fs::read_to_string(&source.path).map_err(|_| "unreadable".to_string())?;
    let servers = adapter(agent).parse(&raw, source)?;
    if let Ok(mut guard) = cache().lock() {
        guard.insert(
            key,
            CacheEntry {
                mtime_ms,
                len,
                servers: servers.clone(),
            },
        );
    }
    Ok(servers)
}

pub(super) fn scan_agent(
    agent: McpAgent,
    scope: McpScope,
    repo: Option<&Path>,
    imports: &[String],
) -> McpAgentSnapshot {
    let mut snapshot = McpAgentSnapshot {
        agent,
        scope,
        sources: Vec::new(),
        servers: Vec::new(),
        installed: agent_is_present(agent, scope, repo),
    };

    for source in adapter(agent).config_sources(scope, repo) {
        let display_path = source.path.to_string_lossy().to_string();
        let Ok(metadata) = fs::metadata(&source.path) else {
            snapshot.sources.push(McpSourceState {
                kind: source.kind,
                path: display_path,
                exists: false,
                writable: is_writable(&source.path),
                parse_error: None,
                mtime_ms: 0,
            });
            continue;
        };

        let mtime_ms = file_modified_ms(&metadata) as u64;
        let mut state = McpSourceState {
            kind: source.kind,
            path: display_path.clone(),
            exists: true,
            writable: !metadata.permissions().readonly(),
            parse_error: None,
            mtime_ms,
        };

        match read_servers(agent, &source, mtime_ms, metadata.len()) {
            Ok(servers) => {
                for server in servers {
                    let managed_by_import = if agent == McpAgent::Antigravity {
                        import_owner(imports, &server.name)
                    } else {
                        None
                    };
                    snapshot.servers.push(
                        McpServerRecord {
                            server,
                            agent,
                            scope,
                            source_kind: source.kind,
                            source_path: display_path.clone(),
                            managed_by_import,
                        }
                        .view(),
                    );
                }
            }
            Err(error) => {
                state.parse_error = Some(error);
                state.writable = false;
            }
        }
        snapshot.sources.push(state);
    }

    snapshot
}

pub(super) fn scan_inner(
    scope: McpScope,
    repo: Option<String>,
    agents: Option<Vec<String>>,
) -> Vec<McpAgentSnapshot> {
    let repo = repo_path(repo);
    let repo_ref = repo.as_deref();
    let picked = requested_agents(agents);
    let imports = if picked.contains(&McpAgent::Antigravity) {
        antigravity_imports()
    } else {
        Vec::new()
    };
    picked
        .into_iter()
        .map(|agent| scan_agent(agent, scope, repo_ref, &imports))
        .collect()
}
