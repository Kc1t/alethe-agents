use std::path::{Path, PathBuf};

use serde_json::{Map, Value};

use crate::agents::provider_common::provider_home_dir;
use crate::mcp::model::{McpAgent, McpScope, McpServer, McpSourceKind};

mod codex;
mod json;
mod kimi;

use codex::{codex_remove, codex_set_enabled, codex_upsert, parse_codex};
use json::{json_remove, json_set_enabled, json_upsert, parse_json_servers, parse_opencode};
use kimi::{kimi_config_dir, kimi_upsert, parse_kimi_servers};

/// One file an agent reads its servers from. Claude exposes two at project scope: the
/// `local` servers stored inside `~/.claude.json` under `projects.<cwd>` (what
/// `claude mcp add` writes by default) and the shareable `<repo>/.mcp.json`.
#[derive(Debug, Clone)]
pub struct McpSource {
    pub path: PathBuf,
    pub kind: McpSourceKind,
    pub project_key: Option<String>,
}

impl McpSource {
    fn file(path: PathBuf, kind: McpSourceKind) -> Self {
        McpSource {
            path,
            kind,
            project_key: None,
        }
    }
}

const CLAUDE_MANAGED: &[&str] = &[
    "type", "command", "args", "cwd", "env", "url", "headers", "disabled",
];
const OPENCODE_MANAGED: &[&str] = &[
    "type",
    "command",
    "cwd",
    "environment",
    "url",
    "headers",
    "enabled",
];

pub trait McpAdapter: Send + Sync {
    fn config_sources(&self, scope: McpScope, repo: Option<&Path>) -> Vec<McpSource>;
    fn parse(&self, raw: &str, source: &McpSource) -> Result<Vec<McpServer>, String>;
    fn upsert(&self, raw: &str, source: &McpSource, server: &McpServer) -> Result<String, String>;
    fn remove(&self, raw: &str, source: &McpSource, name: &str) -> Result<String, String>;
    fn set_enabled(
        &self,
        raw: &str,
        source: &McpSource,
        name: &str,
        on: bool,
    ) -> Result<String, String>;
}

static CLAUDE: ClaudeAdapter = ClaudeAdapter;
static CODEX: CodexAdapter = CodexAdapter;
static CURSOR: CursorAdapter = CursorAdapter;
static OPENCODE: OpenCodeAdapter = OpenCodeAdapter;
static ANTIGRAVITY: AntigravityAdapter = AntigravityAdapter;
static KIMI: KimiAdapter = KimiAdapter;

pub fn adapter(agent: McpAgent) -> &'static dyn McpAdapter {
    match agent {
        McpAgent::Claude => &CLAUDE,
        McpAgent::Codex => &CODEX,
        McpAgent::Cursor => &CURSOR,
        McpAgent::Opencode => &OPENCODE,
        McpAgent::Antigravity => &ANTIGRAVITY,
        McpAgent::Kimi => &KIMI,
    }
}

pub struct ClaudeAdapter;
pub struct CodexAdapter;
pub struct CursorAdapter;
pub struct OpenCodeAdapter;
pub struct AntigravityAdapter;
pub struct KimiAdapter;

impl McpAdapter for ClaudeAdapter {
    fn config_sources(&self, scope: McpScope, repo: Option<&Path>) -> Vec<McpSource> {
        let user_config = mcp_home(&[".claude.json"]);
        match scope {
            McpScope::Global => user_config
                .map(|path| vec![McpSource::file(path, McpSourceKind::User)])
                .unwrap_or_default(),
            McpScope::Project => {
                let Some(root) = repo else {
                    return Vec::new();
                };
                let mut sources = Vec::new();
                if let Some(path) = user_config {
                    sources.push(McpSource {
                        path,
                        kind: McpSourceKind::Local,
                        project_key: Some(claude_project_key(root)),
                    });
                }
                sources.push(McpSource::file(
                    root.join(".mcp.json"),
                    McpSourceKind::Project,
                ));
                sources
            }
        }
    }

    fn parse(&self, raw: &str, source: &McpSource) -> Result<Vec<McpServer>, String> {
        parse_json_servers(raw, "mcpServers", false, source)
    }

    fn upsert(&self, raw: &str, source: &McpSource, server: &McpServer) -> Result<String, String> {
        json_upsert(raw, "mcpServers", CLAUDE_MANAGED, false, source, server)
    }

    fn remove(&self, raw: &str, source: &McpSource, name: &str) -> Result<String, String> {
        json_remove(raw, "mcpServers", source, name)
    }

    fn set_enabled(
        &self,
        _raw: &str,
        _source: &McpSource,
        _name: &str,
        _on: bool,
    ) -> Result<String, String> {
        Err("unsupported_disable".to_string())
    }
}

/// Cursor reads `mcpServers` in the Claude shape from `~/.cursor/mcp.json`, and per repo from
/// `<repo>/.cursor/mcp.json` — the file it also writes when a server is added from inside the IDE.
impl McpAdapter for CursorAdapter {
    fn config_sources(&self, scope: McpScope, repo: Option<&Path>) -> Vec<McpSource> {
        match scope {
            McpScope::Global => mcp_home(&[".cursor", "mcp.json"])
                .map(|path| vec![McpSource::file(path, McpSourceKind::User)])
                .unwrap_or_default(),
            McpScope::Project => repo
                .map(|root| {
                    vec![McpSource::file(
                        root.join(".cursor").join("mcp.json"),
                        McpSourceKind::Project,
                    )]
                })
                .unwrap_or_default(),
        }
    }

    fn parse(&self, raw: &str, source: &McpSource) -> Result<Vec<McpServer>, String> {
        parse_json_servers(raw, "mcpServers", false, source)
    }

    fn upsert(&self, raw: &str, source: &McpSource, server: &McpServer) -> Result<String, String> {
        json_upsert(raw, "mcpServers", CLAUDE_MANAGED, false, source, server)
    }

    fn remove(&self, raw: &str, source: &McpSource, name: &str) -> Result<String, String> {
        json_remove(raw, "mcpServers", source, name)
    }

    fn set_enabled(
        &self,
        _raw: &str,
        _source: &McpSource,
        _name: &str,
        _on: bool,
    ) -> Result<String, String> {
        Err("unsupported_disable".to_string())
    }
}

impl McpAdapter for AntigravityAdapter {
    fn config_sources(&self, scope: McpScope, _repo: Option<&Path>) -> Vec<McpSource> {
        match scope {
            McpScope::Global => mcp_home(&[".gemini", "config", "mcp_config.json"])
                .map(|path| vec![McpSource::file(path, McpSourceKind::User)])
                .unwrap_or_default(),
            McpScope::Project => Vec::new(),
        }
    }

    fn parse(&self, raw: &str, source: &McpSource) -> Result<Vec<McpServer>, String> {
        parse_json_servers(raw, "mcpServers", false, source)
    }

    fn upsert(&self, raw: &str, source: &McpSource, server: &McpServer) -> Result<String, String> {
        json_upsert(raw, "mcpServers", CLAUDE_MANAGED, false, source, server)
    }

    fn remove(&self, raw: &str, source: &McpSource, name: &str) -> Result<String, String> {
        json_remove(raw, "mcpServers", source, name)
    }

    fn set_enabled(
        &self,
        _raw: &str,
        _source: &McpSource,
        _name: &str,
        _on: bool,
    ) -> Result<String, String> {
        Err("unsupported_disable".to_string())
    }
}

impl McpAdapter for KimiAdapter {
    fn config_sources(&self, scope: McpScope, repo: Option<&Path>) -> Vec<McpSource> {
        match scope {
            McpScope::Global => kimi_config_dir()
                .map(|dir| vec![McpSource::file(dir.join("mcp.json"), McpSourceKind::User)])
                .unwrap_or_default(),
            McpScope::Project => repo
                .map(|root| {
                    vec![McpSource::file(
                        root.join(".kimi-code").join("mcp.json"),
                        McpSourceKind::Project,
                    )]
                })
                .unwrap_or_default(),
        }
    }

    fn parse(&self, raw: &str, source: &McpSource) -> Result<Vec<McpServer>, String> {
        parse_kimi_servers(raw, source)
    }

    fn upsert(&self, raw: &str, source: &McpSource, server: &McpServer) -> Result<String, String> {
        kimi_upsert(raw, source, server)
    }

    fn remove(&self, raw: &str, source: &McpSource, name: &str) -> Result<String, String> {
        json_remove(raw, "mcpServers", source, name)
    }

    fn set_enabled(
        &self,
        raw: &str,
        _source: &McpSource,
        name: &str,
        on: bool,
    ) -> Result<String, String> {
        json_set_enabled(raw, "mcpServers", name, on)
    }
}

impl McpAdapter for OpenCodeAdapter {
    fn config_sources(&self, scope: McpScope, repo: Option<&Path>) -> Vec<McpSource> {
        let dir = match scope {
            McpScope::Global => opencode_config_dir(),
            McpScope::Project => repo.map(Path::to_path_buf),
        };
        let Some(dir) = dir else {
            return Vec::new();
        };
        let kind = match scope {
            McpScope::Global => McpSourceKind::User,
            McpScope::Project => McpSourceKind::Project,
        };
        let json = dir.join("opencode.json");
        if json.is_file() {
            return vec![McpSource::file(json, kind)];
        }
        let jsonc = dir.join("opencode.jsonc");
        if jsonc.is_file() {
            return vec![McpSource::file(jsonc, kind)];
        }
        vec![McpSource::file(json, kind)]
    }

    fn parse(&self, raw: &str, _source: &McpSource) -> Result<Vec<McpServer>, String> {
        parse_opencode(raw)
    }

    fn upsert(&self, raw: &str, source: &McpSource, server: &McpServer) -> Result<String, String> {
        json_upsert(raw, "mcp", OPENCODE_MANAGED, true, source, server)
    }

    fn remove(&self, raw: &str, source: &McpSource, name: &str) -> Result<String, String> {
        json_remove(raw, "mcp", source, name)
    }

    fn set_enabled(
        &self,
        raw: &str,
        _source: &McpSource,
        name: &str,
        on: bool,
    ) -> Result<String, String> {
        json_set_enabled(raw, "mcp", name, on)
    }
}

impl McpAdapter for CodexAdapter {
    fn config_sources(&self, scope: McpScope, repo: Option<&Path>) -> Vec<McpSource> {
        match scope {
            McpScope::Global => mcp_home(&[".codex", "config.toml"])
                .map(|path| vec![McpSource::file(path, McpSourceKind::User)])
                .unwrap_or_default(),
            McpScope::Project => repo
                .map(|root| {
                    vec![McpSource::file(
                        root.join(".codex").join("config.toml"),
                        McpSourceKind::Project,
                    )]
                })
                .unwrap_or_default(),
        }
    }

    fn parse(&self, raw: &str, _source: &McpSource) -> Result<Vec<McpServer>, String> {
        parse_codex(raw)
    }

    fn upsert(&self, raw: &str, _source: &McpSource, server: &McpServer) -> Result<String, String> {
        codex_upsert(raw, server)
    }

    fn remove(&self, raw: &str, _source: &McpSource, name: &str) -> Result<String, String> {
        codex_remove(raw, name)
    }

    fn set_enabled(
        &self,
        raw: &str,
        _source: &McpSource,
        name: &str,
        on: bool,
    ) -> Result<String, String> {
        codex_set_enabled(raw, name, on)
    }
}

/// `ALETHE_MCP_HOME` redirects every global config lookup to a scratch copy, so the
/// write paths can be exercised without touching the real agent configuration.
pub(crate) fn mcp_home(segments: &[&str]) -> Option<PathBuf> {
    if let Some(root) = std::env::var_os("ALETHE_MCP_HOME") {
        let base = PathBuf::from(root);
        if !base.as_os_str().is_empty() {
            return Some(segments.iter().fold(base, |acc, seg| acc.join(seg)));
        }
    }
    provider_home_dir(segments)
}

fn opencode_config_dir() -> Option<PathBuf> {
    if std::env::var_os("ALETHE_MCP_HOME").is_none() {
        if let Some(xdg) = std::env::var_os("XDG_CONFIG_HOME") {
            let base = PathBuf::from(xdg);
            if !base.as_os_str().is_empty() {
                return Some(base.join("opencode"));
            }
        }
    }
    mcp_home(&[".config", "opencode"])
}

/// Claude stores its `projects` keys with forward slashes, so a Windows path has to be
/// translated before it can be looked up.
fn claude_project_key(repo: &Path) -> String {
    repo.to_string_lossy().replace('\\', "/")
}

fn normalized_project_key(raw: &str) -> String {
    raw.replace('\\', "/")
        .trim_end_matches('/')
        .to_ascii_lowercase()
}

fn resolve_project_key(projects: &Map<String, Value>, wanted: &str) -> Option<String> {
    let needle = normalized_project_key(wanted);
    projects
        .keys()
        .find(|key| normalized_project_key(key) == needle)
        .cloned()
}

/// Error strings are sent to the webview, so they carry a position and never a snippet
/// of the file — these configs hold live credentials.
fn json_error(error: serde_json::Error) -> String {
    format!(
        "unparsable:json line {} column {}",
        error.line(),
        error.column()
    )
}

fn toml_error(raw: &str, span: Option<std::ops::Range<usize>>) -> String {
    let line = span
        .map(|range| raw[..range.start.min(raw.len())].lines().count().max(1))
        .unwrap_or(0);
    format!("unparsable:toml line {line}")
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod write_tests;
