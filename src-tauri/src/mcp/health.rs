use std::io::Read;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;

use crate::mcp::model::McpAgent;

const PROBE_TIMEOUT: Duration = Duration::from_secs(45);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum McpHealthStatus {
    Connected,
    Failed,
    NeedsAuth,
    Disabled,
    Unknown,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpHealth {
    pub name: String,
    pub status: McpHealthStatus,
}

/// `claude mcp list` renders one line per server, health-checked, as
/// `name: <target> - <marker> <label>`. Only the marker is read; the target half can carry
/// a token in a query string and never leaves the backend.
fn parse_claude(stdout: &str) -> Vec<McpHealth> {
    stdout.lines().filter_map(parse_claude_line).collect()
}

fn parse_claude_line(line: &str) -> Option<McpHealth> {
    let (head, tail) = line.rsplit_once(" - ")?;
    let (name, _target) = head.rsplit_once(": ")?;
    let name = name.trim();
    if name.is_empty() {
        return None;
    }
    Some(McpHealth {
        name: name.to_string(),
        status: claude_status(tail.trim())?,
    })
}

fn claude_status(tail: &str) -> Option<McpHealthStatus> {
    let marker = tail.chars().next()?;
    let by_marker = match marker {
        '✔' | '✓' => Some(McpHealthStatus::Connected),
        '✘' | '✗' | '✕' | '×' => Some(McpHealthStatus::Failed),
        '!' | '⚠' => Some(McpHealthStatus::NeedsAuth),
        _ => None,
    };
    if by_marker.is_some() {
        return by_marker;
    }
    let label = tail.trim().to_ascii_lowercase();
    Some(match label.as_str() {
        "connected" => McpHealthStatus::Connected,
        "needs authentication" | "needs auth" | "authentication required" => {
            McpHealthStatus::NeedsAuth
        }
        "disabled" => McpHealthStatus::Disabled,
        "disconnected" | "error" => McpHealthStatus::Failed,
        _ if label.starts_with("failed") => McpHealthStatus::Failed,
        _ => McpHealthStatus::Unknown,
    })
}

fn codex_status(enabled: bool, auth: &str) -> McpHealthStatus {
    let auth = auth.trim().to_ascii_lowercase().replace([' ', '-'], "_");
    if !enabled {
        McpHealthStatus::Disabled
    } else if matches!(
        auth.as_str(),
        "not_logged_in" | "unauthenticated" | "needs_auth"
    ) {
        McpHealthStatus::NeedsAuth
    } else {
        McpHealthStatus::Unknown
    }
}

/// `codex mcp list --json` reports configuration, not a live probe: it can only say that a
/// server is disabled or unauthenticated.
fn parse_codex(stdout: &str) -> Vec<McpHealth> {
    let Ok(value) = serde_json::from_str::<Value>(stdout.trim()) else {
        return parse_codex_table(stdout);
    };
    value
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    let name = item.get("name").and_then(Value::as_str)?;
                    let enabled = item.get("enabled").and_then(Value::as_bool).unwrap_or(true);
                    let auth = item
                        .get("auth_status")
                        .and_then(Value::as_str)
                        .unwrap_or("");
                    Some(McpHealth {
                        name: name.to_string(),
                        status: codex_status(enabled, auth),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

fn column_at(row: &[char], start: usize, end: Option<usize>) -> String {
    if start >= row.len() {
        return String::new();
    }
    let end = end.unwrap_or(row.len()).min(row.len());
    row[start..end]
        .iter()
        .collect::<String>()
        .trim()
        .to_string()
}

struct TableColumns {
    status: usize,
    auth: Option<usize>,
}

fn table_columns(header: &str) -> Option<TableColumns> {
    let at = |label: &str| {
        header
            .find(label)
            .map(|byte| header[..byte].chars().count())
    };
    Some(TableColumns {
        status: at("Status")?,
        auth: at("Auth"),
    })
}

// Codex builds without `--json` print one padded table per transport.
fn parse_codex_table(stdout: &str) -> Vec<McpHealth> {
    let mut out = Vec::new();
    let mut columns: Option<TableColumns> = None;
    for line in stdout.lines() {
        if line.trim().is_empty() {
            columns = None;
            continue;
        }
        if line.trim_start().starts_with("Name ") {
            columns = table_columns(line);
            continue;
        }
        let Some(layout) = &columns else {
            continue;
        };
        let Some(name) = line.split_whitespace().next() else {
            continue;
        };
        let chars: Vec<char> = line.chars().collect();
        let status_end = layout.auth.filter(|auth| *auth > layout.status);
        let state = column_at(&chars, layout.status, status_end).to_ascii_lowercase();
        let auth = layout
            .auth
            .map(|at| column_at(&chars, at, None))
            .unwrap_or_default();
        out.push(McpHealth {
            name: name.to_string(),
            status: codex_status(state != "disabled", &auth),
        });
    }
    out
}

/// `opencode mcp list` draws a box; each server line is `●  ✓ <name> <state>`.
fn parse_opencode(stdout: &str) -> Vec<McpHealth> {
    stdout
        .lines()
        .filter_map(|line| {
            let trimmed = line.trim_start_matches(['┌', '│', '└', '●', '─', ' ']);
            let (marker, rest) = trimmed.split_once(' ')?;
            let status = match marker {
                "✓" => McpHealthStatus::Connected,
                "✗" | "✕" | "×" => McpHealthStatus::Failed,
                _ => return None,
            };
            let name = rest.split_whitespace().next()?;
            if name.is_empty() {
                return None;
            }
            let tail = rest.to_ascii_lowercase();
            let status = if tail.contains("auth") {
                McpHealthStatus::NeedsAuth
            } else {
                status
            };
            Some(McpHealth {
                name: name.to_string(),
                status,
            })
        })
        .collect()
}

fn cli_for(agent: McpAgent) -> Option<(&'static str, Vec<&'static str>)> {
    match agent {
        McpAgent::Claude => Some(("claude", vec!["mcp", "list"])),
        McpAgent::Codex => Some(("codex", vec!["mcp", "list", "--json"])),
        McpAgent::Opencode => Some(("opencode", vec!["mcp", "list"])),
        // `agy mcp list` only lists the configured servers (no JSON, no connection status),
        // `cursor-agent mcp list` has no stable output contract to read a status out of, and Kimi
        // only exposes `/mcp` inside its TUI — all three are config-only here.
        McpAgent::Antigravity | McpAgent::Cursor | McpAgent::Kimi => None,
    }
}

fn parse_output(agent: McpAgent, stdout: &str) -> Vec<McpHealth> {
    match agent {
        McpAgent::Claude => parse_claude(stdout),
        McpAgent::Codex => parse_codex(stdout),
        McpAgent::Opencode => parse_opencode(stdout),
        McpAgent::Antigravity | McpAgent::Cursor | McpAgent::Kimi => Vec::new(),
    }
}

fn run_with_deadline(mut command: Command, timeout: Duration) -> Result<String, String> {
    command.stdin(Stdio::null());
    command.stdout(Stdio::piped());
    command.stderr(Stdio::null());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let mut child = command.spawn().map_err(|_| "cli_failed".to_string())?;
    let mut stdout = child
        .stdout
        .take()
        .ok_or_else(|| "cli_failed".to_string())?;
    let (sender, receiver) = mpsc::channel();
    std::thread::spawn(move || {
        let mut buffer = Vec::new();
        let _ = stdout.read_to_end(&mut buffer);
        let _ = sender.send(buffer);
    });

    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if started.elapsed() >= timeout => {
                crate::pty::kill_process_tree(child.id());
                let _ = child.kill();
                let _ = child.wait();
                return Err("cli_timeout".to_string());
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(100)),
            Err(_) => return Err("cli_failed".to_string()),
        }
    }
    let grace = timeout
        .saturating_sub(started.elapsed())
        .max(Duration::from_secs(1));
    let bytes = receiver
        .recv_timeout(grace)
        .map_err(|_| "cli_timeout".to_string())?;
    Ok(String::from_utf8_lossy(&bytes).to_string())
}

fn probe(agent: McpAgent, repo: Option<PathBuf>) -> Result<Vec<McpHealth>, String> {
    let Some((binary, args)) = cli_for(agent) else {
        return Err("unsupported_agent".to_string());
    };
    let launcher = crate::agents::cli_resolver::find_windows_cli_launcher(binary)
        .ok_or_else(|| "cli_not_found".to_string())?;

    let mut command = crate::process::child_env::command(launcher);
    command.args(&args);
    command.env("PATH", crate::agents::cli_resolver::rebuilt_path());
    if let Some(dir) = repo.filter(|dir| dir.is_dir()) {
        command.current_dir(dir);
    }
    crate::git::control::hide_console(&mut command);

    let stdout = run_with_deadline(command, PROBE_TIMEOUT)?;
    Ok(parse_output(agent, &stdout))
}

fn repo_dir(repo: Option<String>) -> Option<PathBuf> {
    repo.map(|raw| raw.trim().to_string())
        .filter(|raw| !raw.is_empty())
        .map(PathBuf::from)
}

/// Opt-in and one agent at a time: `claude mcp list` opens a connection to every server it
/// knows about, which takes seconds.
#[tauri::command]
pub async fn mcp_health_check(
    agent: String,
    repo: Option<String>,
) -> Result<Vec<McpHealth>, String> {
    let agent = McpAgent::parse(&agent).ok_or_else(|| "unknown_agent".to_string())?;
    let repo = repo_dir(repo);
    tokio::task::spawn_blocking(move || probe(agent, repo))
        .await
        .map_err(|error| format!("mcp_health_check:{error}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_output_is_read_line_by_line() {
        let stdout = "Checking MCP server health…\n\n\
            claude.ai Gmail: https://gmailmcp.googleapis.com/mcp/v1 - ✔ Connected\n\
            higgsfield: https://mcp.higgsfield.ai/mcp (HTTP) - ! Needs authentication\n\
            codeagentswarm-tasks: node C:\\x\\server.js - ✔ Connected\n\
            broken: node y.js - ✗ Failed to connect\n";
        let health = parse_claude(stdout);
        assert_eq!(health.len(), 4);
        assert_eq!(health[0].name, "claude.ai Gmail");
        assert_eq!(health[0].status, McpHealthStatus::Connected);
        assert_eq!(health[1].status, McpHealthStatus::NeedsAuth);
        assert_eq!(health[3].status, McpHealthStatus::Failed);
    }

    #[test]
    fn claude_header_lines_are_ignored() {
        assert!(parse_claude("Checking MCP server health…\n\n").is_empty());
    }

    #[test]
    fn codex_json_reports_configuration_state() {
        let stdout = r#"[
          {"name":"a","enabled":true,"auth_status":"unsupported"},
          {"name":"b","enabled":false,"disabled_reason":"x","auth_status":"unsupported"},
          {"name":"c","enabled":true,"auth_status":"unauthenticated"}
        ]"#;
        let health = parse_codex(stdout);
        assert_eq!(health.len(), 3);
        assert_eq!(health[0].status, McpHealthStatus::Unknown);
        assert_eq!(health[1].status, McpHealthStatus::Disabled);
        assert_eq!(health[2].status, McpHealthStatus::NeedsAuth);
    }

    #[test]
    fn codex_non_json_output_is_empty_not_a_panic() {
        assert!(parse_codex("not json at all").is_empty());
    }

    #[test]
    fn opencode_box_drawing_is_stripped() {
        let stdout = "┌  MCP Servers\n│\n\
            ●  ✓ codeagentswarm-tasks connected\n\
            │      node C:/x/server.js\n│\n\
            ●  ✗ broken failed\n\
            └  2 server(s)\n";
        let health = parse_opencode(stdout);
        assert_eq!(health.len(), 2);
        assert_eq!(health[0].name, "codeagentswarm-tasks");
        assert_eq!(health[0].status, McpHealthStatus::Connected);
        assert_eq!(health[1].name, "broken");
        assert_eq!(health[1].status, McpHealthStatus::Failed);
    }

    #[test]
    fn claude_status_comes_from_the_marker_not_the_words() {
        let stdout = "Checking MCP server health…\n\n\
            plugin:figma:figma: https://mcp.figma.com/mcp (HTTP) - ✔ Connected\n\
            plugin:github:github: npx -y @github/mcp - ✘ Failed to connect\n\
            linear: https://mcp.linear.app/sse (SSE) - ⚠ Needs authentication\n\
            authy: node C:\\auth\\server.js --auth - ✓ Connected\n\
            legacy: node old.js - disconnected\n\
            words: node w.js - Needs authentication\n";
        let health = parse_claude(stdout);
        let names: Vec<&str> = health.iter().map(|item| item.name.as_str()).collect();
        assert_eq!(
            names,
            vec![
                "plugin:figma:figma",
                "plugin:github:github",
                "linear",
                "authy",
                "legacy",
                "words"
            ]
        );
        assert_eq!(health[0].status, McpHealthStatus::Connected);
        assert_eq!(health[1].status, McpHealthStatus::Failed);
        assert_eq!(health[2].status, McpHealthStatus::NeedsAuth);
        assert_eq!(health[3].status, McpHealthStatus::Connected);
        assert_eq!(health[4].status, McpHealthStatus::Failed);
        assert_eq!(health[5].status, McpHealthStatus::NeedsAuth);
    }

    #[test]
    fn claude_target_with_a_dash_keeps_the_last_split() {
        let stdout = "my-server: npx -y some-pkg - ok - ✔ Connected\n";
        let health = parse_claude(stdout);
        assert_eq!(health.len(), 1);
        assert_eq!(health[0].name, "my-server");
        assert_eq!(health[0].status, McpHealthStatus::Connected);
    }

    #[test]
    fn codex_json_not_logged_in_needs_auth() {
        let stdout = r#"[
          {"name":"linear","enabled":true,"transport":{"type":"streamable_http","url":"https://mcp.linear.app/mcp"},"auth_status":"not_logged_in"},
          {"name":"figma","enabled":true,"transport":{"type":"streamable_http","url":"https://mcp.figma.com/mcp"},"auth_status":"o_auth"}
        ]"#;
        let health = parse_codex(stdout);
        assert_eq!(health[0].status, McpHealthStatus::NeedsAuth);
        assert_eq!(health[1].status, McpHealthStatus::Unknown);
    }

    #[test]
    fn codex_table_output_is_read_by_column() {
        let stdout = "Name     Command         Args                  Env  Cwd  Status    Auth\n\
            alethe   powershell.exe  -NoProfile -File x    -    -    enabled   Unsupported\n\
            discord  npx             -y @quadslab.io/dm    -    -    disabled  Unsupported\n\
            \n\
            Name     Url                          Bearer Token Env Var  Status   Auth\n\
            linear   https://mcp.linear.app/mcp   -                     enabled  Not logged in\n\
            figma    https://mcp.figma.com/mcp    -                     enabled  OAuth\n";
        let health = parse_codex(stdout);
        assert_eq!(health.len(), 4);
        assert_eq!(health[0].name, "alethe");
        assert_eq!(health[0].status, McpHealthStatus::Unknown);
        assert_eq!(health[1].status, McpHealthStatus::Disabled);
        assert_eq!(health[2].name, "linear");
        assert_eq!(health[2].status, McpHealthStatus::NeedsAuth);
        assert_eq!(health[3].status, McpHealthStatus::Unknown);
    }

    #[test]
    fn codex_empty_list_message_is_not_a_server() {
        assert!(parse_codex(
            "No MCP servers configured yet. Try `codex mcp add my-tool -- my-command`.\n"
        )
        .is_empty());
    }

    #[test]
    fn a_probe_that_never_answers_is_killed_at_the_deadline() {
        #[cfg(windows)]
        let command = {
            let mut command = Command::new("powershell.exe");
            command.args(["-NoProfile", "-Command", "Start-Sleep -Seconds 30"]);
            command
        };
        #[cfg(not(windows))]
        let command = {
            let mut command = Command::new("sleep");
            command.arg("30");
            command
        };
        let started = Instant::now();
        let result = run_with_deadline(command, Duration::from_millis(600));
        assert_eq!(result, Err("cli_timeout".to_string()));
        assert!(started.elapsed() < Duration::from_secs(15));
    }

    #[test]
    fn a_probe_that_exits_returns_its_stdout() {
        #[cfg(windows)]
        let command = {
            let mut command = Command::new("cmd");
            command.args(["/C", "echo hello"]);
            command
        };
        #[cfg(not(windows))]
        let command = {
            let mut command = Command::new("echo");
            command.arg("hello");
            command
        };
        let stdout = run_with_deadline(command, Duration::from_secs(10)).expect("runs");
        assert_eq!(stdout.trim(), "hello");
    }

    #[test]
    fn blank_repo_is_ignored() {
        assert!(repo_dir(Some("  ".to_string())).is_none());
        assert_eq!(
            repo_dir(Some("D:/repo".to_string())),
            Some(PathBuf::from("D:/repo"))
        );
    }

    #[test]
    fn antigravity_has_no_probe() {
        assert!(cli_for(McpAgent::Antigravity).is_none());
    }

    #[test]
    fn health_payloads_carry_no_command_or_url() {
        let stdout = "a: node C:\\secret\\path.js --token=abc123 - ✔ Connected\n";
        let serialized = serde_json::to_string(&parse_claude(stdout)).expect("serializes");
        assert!(!serialized.contains("abc123"));
        assert!(!serialized.contains("secret"));
    }
}
