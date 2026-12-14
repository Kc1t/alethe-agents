//! Writing a server into an agent's config: picking the source, backups, atomic writes.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

use super::repo_path;
use super::scan::{antigravity_imports, import_owner, invalidate};
use super::sync::refuse_managed;
use crate::mcp::agents::{adapter, McpSource};
use crate::mcp::model::{McpAgent, McpScope, McpServer, McpSourceKind};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpWriteReport {
    pub path: String,
    pub kind: McpSourceKind,
    pub backup_path: Option<String>,
    pub changed: Vec<String>,
    pub warnings: Vec<String>,
}

pub(super) enum Mutation {
    Upsert(Box<McpServer>),
    Remove(String),
    SetEnabled(String, bool),
}

impl Mutation {
    fn target(&self) -> &str {
        match self {
            Mutation::Upsert(server) => &server.name,
            Mutation::Remove(name) | Mutation::SetEnabled(name, _) => name,
        }
    }

    fn creates(&self) -> bool {
        matches!(self, Mutation::Upsert(_))
    }
}

pub(super) const MAX_BACKUPS: usize = 10;

pub(super) fn backup_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    Some(
        crate::system::paths::profile_data_dir(app)
            .ok()?
            .join("mcp")
            .join("backups"),
    )
}

pub(super) fn backup(
    dir: &Path,
    agent: McpAgent,
    kind: McpSourceKind,
    path: &Path,
) -> Option<String> {
    fs::create_dir_all(dir).ok()?;
    let extension = path
        .extension()
        .map(|ext| ext.to_string_lossy().to_string())
        .unwrap_or_else(|| "bak".to_string());
    let prefix = format!("{}-{}-", agent.as_str(), kind.as_str());
    let target = dir.join(format!(
        "{prefix}{}.{extension}",
        crate::agents::provider_common::now_ms()
    ));
    fs::copy(path, &target).ok()?;
    prune_backups(dir, &prefix);
    Some(target.to_string_lossy().to_string())
}

pub(super) fn prune_backups(dir: &Path, prefix: &str) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut matching: Vec<PathBuf> = entries
        .filter_map(|entry| entry.ok())
        .map(|entry| entry.path())
        .filter(|path| {
            path.file_name()
                .map(|name| name.to_string_lossy().starts_with(prefix))
                .unwrap_or(false)
        })
        .collect();
    if matching.len() <= MAX_BACKUPS {
        return;
    }
    matching.sort();
    for stale in &matching[..matching.len() - MAX_BACKUPS] {
        let _ = fs::remove_file(stale);
    }
}

pub(super) fn atomic_write(path: &Path, contents: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("mkdir_failed:{error}"))?;
    }
    let mut tmp = path.as_os_str().to_os_string();
    tmp.push(".alethe-tmp");
    let tmp = PathBuf::from(tmp);
    fs::write(&tmp, contents).map_err(|error| format!("write_failed:{error}"))?;
    // A fresh temp file is created with the default mode, which would widen a config the
    // user deliberately locked down to 0600.
    #[cfg(unix)]
    if let Ok(metadata) = fs::metadata(path) {
        let _ = fs::set_permissions(&tmp, metadata.permissions());
    }
    fs::rename(&tmp, path).map_err(|error| {
        let _ = fs::remove_file(&tmp);
        format!("write_failed:{error}")
    })
}

pub(super) fn other_names(servers: &[McpServer], target: &str) -> Vec<String> {
    let mut names: Vec<String> = servers
        .iter()
        .map(|server| server.name.clone())
        .filter(|name| name != target)
        .collect();
    names.sort();
    names
}

/// Picks which file the mutation lands in. An existing server is edited where it already
/// lives; a new one goes to the agent's first source, which for Claude at project scope is
/// the `local` entry inside `~/.claude.json` — the same place `claude mcp add` writes.
pub(super) fn pick_source(
    agent: McpAgent,
    scope: McpScope,
    repo: Option<&Path>,
    name: &str,
    wanted: Option<McpSourceKind>,
    creating: bool,
) -> Result<McpSource, String> {
    let sources = adapter(agent).config_sources(scope, repo);
    if sources.is_empty() {
        return Err("unsupported_scope".to_string());
    }
    if let Some(kind) = wanted {
        return sources
            .into_iter()
            .find(|source| source.kind == kind)
            .ok_or_else(|| "unsupported_scope".to_string());
    }
    for source in &sources {
        let Ok(raw) = fs::read_to_string(&source.path) else {
            continue;
        };
        let Ok(servers) = adapter(agent).parse(&raw, source) else {
            continue;
        };
        if servers.iter().any(|server| server.name == name) {
            return Ok(source.clone());
        }
    }
    if creating {
        Ok(sources.into_iter().next().expect("sources is not empty"))
    } else {
        Err("not_found".to_string())
    }
}

/// The whole dangerous part: parse, guard, generate, re-validate, back up, write atomically.
/// Takes an explicit source so it can be exercised against a scratch file.
pub(super) fn apply_to_source(
    agent: McpAgent,
    source: &McpSource,
    mutation: Mutation,
    backups: Option<&Path>,
) -> Result<McpWriteReport, String> {
    let path = source.path.as_path();
    if path.extension().map(|ext| ext == "jsonc").unwrap_or(false) {
        return Err("jsonc_unsupported".to_string());
    }

    let exists = path.is_file();
    let raw = if exists {
        fs::read_to_string(path).map_err(|_| "unreadable".to_string())?
    } else {
        if !mutation.creates() {
            return Err("not_found".to_string());
        }
        String::new()
    };

    let before = adapter(agent).parse(&raw, source)?;
    let target = mutation.target().to_string();
    let expected_others = other_names(&before, &target);

    if let Mutation::Upsert(server) = &mutation {
        let blocked = crate::mcp::model::unsupported_fields(agent, server);
        if !blocked.is_empty() {
            let fields: Vec<String> = blocked.into_iter().map(|item| item.field).collect();
            return Err(format!("unsupported_fields:{}", fields.join(",")));
        }
    }

    let next = match &mutation {
        Mutation::Upsert(server) => adapter(agent).upsert(&raw, source, server)?,
        Mutation::Remove(name) => adapter(agent).remove(&raw, source, name)?,
        Mutation::SetEnabled(name, on) => adapter(agent).set_enabled(&raw, source, name, *on)?,
    };

    let after = adapter(agent)
        .parse(&next, source)
        .map_err(|_| "self_check_failed".to_string())?;
    if other_names(&after, &target) != expected_others {
        return Err("self_check_failed".to_string());
    }

    let backup_path = match (exists, backups) {
        (true, Some(dir)) => backup(dir, agent, source.kind, path),
        _ => None,
    };
    atomic_write(path, &next)?;
    invalidate(agent, source);

    Ok(McpWriteReport {
        path: path.to_string_lossy().to_string(),
        kind: source.kind,
        backup_path,
        changed: vec![target],
        warnings: Vec::new(),
    })
}

pub(super) fn mutate(
    app: &tauri::AppHandle,
    agent: McpAgent,
    scope: McpScope,
    repo: Option<String>,
    source_kind: Option<McpSourceKind>,
    mutation: Mutation,
) -> Result<McpWriteReport, String> {
    let repo = repo_path(repo);
    let target = mutation.target().to_string();
    refuse_managed(&target)?;
    let source = pick_source(
        agent,
        scope,
        repo.as_deref(),
        &target,
        source_kind,
        mutation.creates(),
    )?;

    let mut warnings = Vec::new();
    if agent == McpAgent::Antigravity {
        if let Some(owner) = import_owner(&antigravity_imports(), &target) {
            warnings.push(format!("managed_by_import:{owner}"));
        }
    }

    let mut report = apply_to_source(agent, &source, mutation, backup_dir(app).as_deref())?;
    report.warnings = warnings;
    Ok(report)
}

pub(super) fn parse_source_kind(raw: Option<String>) -> Result<Option<McpSourceKind>, String> {
    match raw {
        None => Ok(None),
        Some(value) => McpSourceKind::parse(&value)
            .map(Some)
            .ok_or_else(|| "unsupported_scope".to_string()),
    }
}
