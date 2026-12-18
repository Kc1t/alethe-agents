//! Kimi Code's `mcp.json`: where it lives, how its entries read and how one is written back.

use std::path::PathBuf;

use serde_json::{Map, Value};

use super::json::{
    json_env, json_env_object, json_render, json_root, json_servers_map, json_string_array,
    servers_container_mut,
};
use super::{json_error, mcp_home, McpSource};
use crate::mcp::model::{McpServer, McpTimeouts, McpTransport};

/// Kimi reads `mcpServers` from `~/.kimi-code/mcp.json` (or `$KIMI_CODE_HOME/mcp.json`) and per
/// repo from `<repo>/.kimi-code/mcp.json`. stdio entries carry `command`/`args`/`env`, remote
/// ones a bare `url`, and legacy SSE ones `transport: "sse"` plus `url`; `enabled` is explicit.
/// Fields the adapter does not model (timeouts, bearerTokenEnvVar, tool allow/block lists)
/// survive a rewrite because only the managed keys are touched.
pub(super) fn kimi_config_dir() -> Option<PathBuf> {
    if std::env::var_os("ALETHE_MCP_HOME").is_none() {
        if let Some(home) = std::env::var_os("KIMI_CODE_HOME") {
            let base = PathBuf::from(home);
            if !base.as_os_str().is_empty() {
                return Some(base);
            }
        }
    }
    mcp_home(&[".kimi-code"])
}

pub(super) const KIMI_MANAGED: &[&str] = &[
    "type",
    "transport",
    "command",
    "args",
    "cwd",
    "env",
    "url",
    "headers",
    "enabled",
    "disabled",
];

pub(super) fn parse_kimi_servers(raw: &str, source: &McpSource) -> Result<Vec<McpServer>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let value: Value = serde_json::from_str(trimmed).map_err(json_error)?;
    let Some(map) = json_servers_map(&value, "mcpServers", source) else {
        return Ok(Vec::new());
    };
    let mut out: Vec<McpServer> = map
        .iter()
        .filter_map(|(name, entry)| entry.as_object().map(|obj| kimi_server(name, obj)))
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
}

/// Same shape as `json_server`, but Kimi discriminates SSE via `transport` (not `type`) and
/// carries an explicit `enabled` flag instead of Claude's `disabled`.
pub(super) fn kimi_server(name: &str, obj: &Map<String, Value>) -> McpServer {
    let declared = obj
        .get("type")
        .or_else(|| obj.get("transport"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let url = obj.get("url").and_then(Value::as_str);
    let headers = json_env(obj.get("headers"), false);
    let transport = match (declared, url) {
        ("sse", Some(url)) => McpTransport::Sse {
            url: url.to_string(),
            headers,
        },
        (_, Some(url)) => McpTransport::Http {
            url: url.to_string(),
            headers,
        },
        _ => McpTransport::Stdio {
            command: obj
                .get("command")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string(),
            args: json_string_array(obj.get("args")),
            cwd: obj.get("cwd").and_then(Value::as_str).map(str::to_string),
        },
    };
    McpServer {
        name: name.to_string(),
        transport,
        env: json_env(obj.get("env"), false),
        enabled: obj.get("enabled").and_then(Value::as_bool).unwrap_or(true),
        timeouts: McpTimeouts::default(),
        bearer_token_env_var: None,
    }
}

pub(super) fn kimi_upsert(
    raw: &str,
    source: &McpSource,
    server: &McpServer,
) -> Result<String, String> {
    let mut root = json_root(raw)?;
    let servers = servers_container_mut(&mut root, "mcpServers", source, true)?
        .ok_or_else(|| "unparsable:mcpServers".to_string())?;

    let mut entry = servers
        .get(&server.name)
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    for key in KIMI_MANAGED {
        entry.shift_remove(*key);
    }

    if let Some(env) = json_env_object(&server.env, false) {
        entry.insert("env".to_string(), env);
    }

    match &server.transport {
        McpTransport::Stdio { command, args, cwd } => {
            entry.insert("command".to_string(), Value::String(command.clone()));
            if !args.is_empty() {
                entry.insert(
                    "args".to_string(),
                    Value::Array(args.iter().map(|arg| Value::String(arg.clone())).collect()),
                );
            }
            if let Some(cwd) = cwd {
                entry.insert("cwd".to_string(), Value::String(cwd.clone()));
            }
        }
        McpTransport::Http { url, headers } | McpTransport::Sse { url, headers } => {
            if matches!(server.transport, McpTransport::Sse { .. }) {
                entry.insert("transport".to_string(), Value::String("sse".to_string()));
            }
            entry.insert("url".to_string(), Value::String(url.clone()));
            if let Some(headers) = json_env_object(headers, false) {
                entry.insert("headers".to_string(), headers);
            }
        }
    }

    entry.insert("enabled".to_string(), Value::Bool(server.enabled));
    servers.insert(server.name.clone(), Value::Object(entry));
    Ok(json_render(&root))
}
