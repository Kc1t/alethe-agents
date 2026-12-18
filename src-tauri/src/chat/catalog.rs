use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::thread;

use serde_json::{json, Value};

use super::{claude_chat_args, kill_tree, send_line};
use crate::agents::cli_resolver;

#[tauri::command]
pub async fn chat_claude_models() -> Result<Vec<Value>, String> {
    let token = crate::usage::claude::discover_token().ok_or("no_token")?;
    let response = crate::usage::claude::http_client()
        .get("https://api.anthropic.com/v1/models?limit=100")
        .header("Authorization", format!("Bearer {token}"))
        .header("anthropic-beta", "oauth-2025-04-20")
        .header("anthropic-version", "2023-06-01")
        .send()
        .await
        .map_err(|error| format!("request failed: {error}"))?;
    if !response.status().is_success() {
        return Err(format!("API returned {}", response.status()));
    }
    let body: Value = response.json().await.map_err(|error| error.to_string())?;
    Ok(body
        .get("data")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|model| {
            let id = model.get("id").and_then(Value::as_str)?;
            let name = model
                .get("display_name")
                .and_then(Value::as_str)
                .unwrap_or(id);
            Some(json!({ "id": id, "name": name }))
        })
        .collect())
}

fn read_claude_catalog(cwd: String) -> Result<Value, String> {
    let program = cli_resolver::find_windows_cli_launcher("claude").ok_or("claude_not_found")?;
    let folder = if Path::new(&cwd).is_dir() {
        PathBuf::from(&cwd)
    } else {
        dirs_next::home_dir().ok_or("home folder unavailable")?
    };
    let mut command = crate::process::child_env::command(program);
    command
        .args(claude_chat_args(None, "default", None, None, None, &[]))
        .current_dir(folder)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    command.env_remove("ALETHE_PLANNER");
    #[cfg(windows)]
    command.env("Path", cli_resolver::rebuilt_path());
    #[cfg(unix)]
    crate::process::child_env::scrub_command(&mut command);
    crate::git::control::hide_console(&mut command);
    let mut child = command
        .spawn()
        .map_err(|error| format!("claude did not start: {error}"))?;
    let stdin = Arc::new(Mutex::new(
        child.stdin.take().ok_or("chat stdin unavailable")?,
    ));
    let stdout = child.stdout.take().ok_or("chat stdout unavailable")?;
    let (sender, receiver) = std::sync::mpsc::channel::<Value>();
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if let Ok(value) = serde_json::from_str::<Value>(&line) {
                if sender.send(value).is_err() {
                    break;
                }
            }
        }
    });

    let request = |id: &str, subtype: &str| {
        send_line(
            &stdin,
            &json!({ "type": "control_request", "request_id": id, "request": { "subtype": subtype } }),
        )
    };
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(25);
    let mut init: Option<Value> = None;
    let mut mcp: Option<Value> = None;
    let mut polls = 0;
    let outcome = (|| {
        request("init", "initialize")?;
        loop {
            let left = deadline.saturating_duration_since(std::time::Instant::now());
            if left.is_zero() {
                break;
            }
            let Ok(message) = receiver.recv_timeout(left) else {
                break;
            };
            if message.get("type").and_then(Value::as_str) != Some("control_response") {
                continue;
            }
            let response = message.get("response").cloned().unwrap_or(Value::Null);
            let body = response.get("response").cloned().unwrap_or(Value::Null);
            match response.get("request_id").and_then(Value::as_str) {
                Some("init") => {
                    init = Some(body);
                    request("mcp", "mcp_status")?;
                }
                Some("mcp") => {
                    let servers = body.get("mcpServers").cloned().unwrap_or(json!([]));
                    let pending = servers.as_array().is_some_and(|list| {
                        list.iter().any(|server| {
                            server.get("status").and_then(Value::as_str) == Some("pending")
                        })
                    });
                    mcp = Some(servers);
                    polls += 1;
                    if !pending || polls >= 6 {
                        break;
                    }
                    thread::sleep(std::time::Duration::from_millis(1500));
                    request("mcp", "mcp_status")?;
                }
                _ => {}
            }
        }
        Ok::<(), String>(())
    })();
    kill_tree(&mut child);
    outcome?;
    let init = init.ok_or("claude did not answer")?;
    Ok(json!({
        "commands": init.get("commands").cloned().unwrap_or(json!([])),
        "agents": init.get("agents").cloned().unwrap_or(json!([])),
        "models": init.get("models").cloned().unwrap_or(json!([])),
        "mcpServers": safe_mcp_servers(mcp.unwrap_or(json!([]))),
    }))
}

fn safe_mcp_servers(servers: Value) -> Value {
    let list = servers.as_array().cloned().unwrap_or_default();
    Value::Array(
        list.into_iter()
            .map(|server| {
                json!({
                    "name": server.get("name").cloned().unwrap_or(Value::Null),
                    "status": server.get("status").cloned().unwrap_or(Value::Null),
                    "error": server.get("error").cloned().unwrap_or(Value::Null),
                    "source": server.get("source").cloned().unwrap_or(Value::Null),
                    "scope": server.get("scope").cloned().unwrap_or(Value::Null),
                    "transport": server.pointer("/config/type").cloned().unwrap_or(Value::Null),
                })
            })
            .collect(),
    )
}

#[tauri::command]
pub async fn chat_claude_catalog(cwd: String) -> Result<Value, String> {
    tokio::task::spawn_blocking(move || read_claude_catalog(cwd))
        .await
        .map_err(|error| error.to_string())?
}
