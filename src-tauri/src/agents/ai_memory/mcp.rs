use serde_json::Value;
use tauri::AppHandle;

use super::binary::command_for;
use super::probe::major_version;
use super::MCP_KEY;

pub(super) fn short_hash(input: &str) -> String {
    use std::hash::{Hash, Hasher};
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    input.hash(&mut hasher);
    format!("{:x}", hasher.finish())
}

/// The loopback URL an agent's MCP client should reach ai-memory's server on.
fn mcp_url(port: u16) -> String {
    format!("http://127.0.0.1:{port}/mcp")
}

// The bridge reads the 3.x server token without exposing it to agent configuration.
#[derive(Debug, Clone, PartialEq)]
pub(super) enum McpTransport {
    Http,
    Bridge {
        command: String,
        // Managed bridges use the same store as their server.
        data_dir: Option<String>,
    },
}

// Use the token-aware bridge from 3.x, retaining HTTP for older or unknown versions.
pub(super) fn transport_for(
    major: Option<u32>,
    command: String,
    data_dir: Option<String>,
) -> McpTransport {
    match major {
        Some(major) if major >= 3 => McpTransport::Bridge { command, data_dir },
        _ => McpTransport::Http,
    }
}

pub(super) fn mcp_transport(app: &AppHandle) -> McpTransport {
    let (cmd, data_dir) = command_for(app, None);
    transport_for(major_version(&cmd), cmd, data_dir)
}

// The global data directory flag precedes the bridge subcommand.
fn bridge_args(data_dir: Option<&str>, port: u16, extra: &[&str]) -> Vec<String> {
    let mut args = Vec::new();
    if let Some(dir) = data_dir {
        args.push("--data-dir".to_string());
        args.push(dir.to_string());
    }
    args.push("mcp-bridge".to_string());
    args.extend(extra.iter().map(|arg| arg.to_string()));
    args.push("--server-url".to_string());
    args.push(mcp_url(port));
    args
}

// Claude uses HTTP on 2.x and the token-aware stdio bridge on 3.x.
pub(super) fn mcp_server_spec(port: u16, transport: &McpTransport) -> Value {
    match transport {
        McpTransport::Http => serde_json::json!({
            "type": "http",
            "url": mcp_url(port),
        }),
        McpTransport::Bridge { command, data_dir } => serde_json::json!({
            "type": "stdio",
            "command": command,
            "args": bridge_args(data_dir.as_deref(), port, &[]),
        }),
    }
}

// OpenCode uses a local bridge with session IDs disabled on 3.x.
pub(super) fn opencode_mcp_entry(port: u16, transport: &McpTransport) -> Value {
    match transport {
        McpTransport::Http => serde_json::json!({
            "type": "remote",
            "url": mcp_url(port),
            "enabled": true,
        }),
        McpTransport::Bridge { command, data_dir } => {
            let mut argv = vec![command.clone()];
            argv.extend(bridge_args(data_dir.as_deref(), port, &["--no-session-id"]));
            serde_json::json!({
                "type": "local",
                "command": argv,
                "enabled": true,
            })
        }
    }
}

fn toml_string(value: &str) -> String {
    toml_edit::Value::from(value).to_string()
}

// Keep the token in ai-memory by registering its bridge as a command on 3.x.
// Codex sets no CLAUDE_CODE_SESSION_ID, so the bridge runs with session IDs disabled.
pub(super) fn codex_mcp_block(port: u16, transport: &McpTransport) -> String {
    match transport {
        McpTransport::Http => format!("[mcp_servers.{MCP_KEY}]\nurl = \"{}\"\n", mcp_url(port)),
        McpTransport::Bridge { command, data_dir } => {
            let args = bridge_args(data_dir.as_deref(), port, &["--no-session-id"])
                .iter()
                .map(|arg| toml_string(arg))
                .collect::<Vec<_>>()
                .join(", ");
            format!(
                "[mcp_servers.{MCP_KEY}]\ncommand = {}\nargs = [{args}]\n",
                toml_string(command)
            )
        }
    }
}
