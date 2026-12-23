use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use super::codex_trust::{trust_args, HOOK_COMMAND, HOOK_EVENTS, HOOK_MATCHER, HOOK_TIMEOUT_SECS};
use super::codex_unix_bridge;
use super::listener::{init_token, listener_endpoint, wait_for_listener_port};

const CODEX_HOOKS_MARK_START: &str = "# alethe-managed-hooks-start";
const CODEX_HOOKS_MARK_END: &str = "# alethe-managed-hooks-end";

// The listener port moves between runs, so it must not reach the filename: Codex would read a
// changed command and ask to trust the hooks again. The exe path keeps dev and prod apart.
pub(super) fn install_tag() -> &'static str {
    static TAG: OnceLock<String> = OnceLock::new();
    TAG.get_or_init(|| {
        use sha2::{Digest, Sha256};
        let exe = std::env::current_exe()
            .map(|p| p.to_string_lossy().to_lowercase())
            .unwrap_or_else(|_| "alethe".to_string());
        let digest = Sha256::digest(exe.as_bytes());
        digest.iter().take(4).map(|b| format!("{b:02x}")).collect()
    })
}

fn ps_escape(value: &str) -> String {
    value.replace('\'', "''")
}

pub(super) fn toml_string(value: &str) -> String {
    toml_edit::Value::from(value).to_string()
}

/// Codex CLI hooks only run `command`/`commandWindows` handlers — there is no built-in http type
/// like Claude Code's, so a PowerShell forwarder is piped Codex's hook JSON on stdin. One script
/// per install, never per terminal or per port: Codex asks to trust .codex/config.toml again
/// whenever it changes, so the endpoint lives inside the script and the terminal identifies itself
/// through ALETHE_PLANNER at run time.
fn write_codex_hook_forwarder(port: u16) -> Result<PathBuf, String> {
    let endpoint = listener_endpoint(port);
    let token = init_token();
    let script = format!(
        "$body = [Console]::In.ReadToEnd()\r\n\
         $planner = $env:ALETHE_PLANNER\r\n\
         try {{\r\n\
         \x20\x20Invoke-RestMethod -Uri '{endpoint}/hook' -Method Post -Body $body -ContentType 'application/json' -Headers @{{ 'X-Alethe-Token' = '{token}'; 'X-Alethe-Planner' = $planner; 'X-Alethe-Agent' = 'codex' }} | Out-Null\r\n\
         }} catch {{}}\r\n",
        endpoint = endpoint,
        token = ps_escape(token),
    );
    let path =
        std::env::temp_dir().join(format!("alethe-codex-hook-forward-{}.ps1", install_tag()));
    std::fs::write(&path, script).map_err(|e| format!("write_failed:{e}"))?;
    Ok(path)
}

const CODEX_MCP_MARK_START: &str = "# alethe-managed-mcp-start";
const CODEX_MCP_MARK_END: &str = "# alethe-managed-mcp-end";

pub(super) const INSTANCE_ENV: &str = "ALETHE_INSTANCE";
pub(super) const PLANNER_ENV: &str = "ALETHE_PLANNER";
const CODEX_MCP_BRIDGE_FILE: &str = "alethe-codex-mcp-bridge.ps1";
pub(super) const CODEX_MCP_DEFAULT_FILE: &str = "alethe-codex-mcp-default.txt";

fn codex_mcp_endpoint_file(tag: &str) -> String {
    format!("alethe-codex-mcp-{tag}.json")
}

// Must stay ASCII: Windows PowerShell 5.1 reads a BOM-less script in the ANSI code page.
pub(super) const CODEX_MCP_BRIDGE_SCRIPT: &str = r#"$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding $false
try { [Console]::InputEncoding = $utf8 } catch {}
try { [Console]::OutputEncoding = $utf8 } catch {}
$stdin = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), $utf8)
$stdout = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput(), $utf8)
$stdout.NewLine = "`n"
$planner = $env:ALETHE_PLANNER
$here = $PSScriptRoot

function Send-Message([string]$json) {
  $stdout.WriteLine($json)
  $stdout.Flush()
}

function Send-RpcError($id, [int]$code, [string]$message) {
  if ($null -eq $id) { return }
  Send-Message ('{"jsonrpc":"2.0","id":' + $id + ',"error":{"code":' + $code + ',"message":' + (ConvertTo-Json -InputObject $message -Compress) + '}}')
}

function Get-Endpoint {
  $tag = $env:ALETHE_INSTANCE
  if ($tag -notmatch '^[0-9a-f]{8}$') {
    $tag = [IO.File]::ReadAllText((Join-Path $here 'alethe-codex-mcp-default.txt')).Trim()
  }
  [IO.File]::ReadAllText((Join-Path $here ('alethe-codex-mcp-' + $tag + '.json')), $utf8) | ConvertFrom-Json
}

function Send-LocalAnswer($id, $msg, [string]$method) {
  if ($null -eq $id) { return }
  if ($method -eq 'initialize') {
    $version = '2025-06-18'
    if ($msg.params -and $msg.params.protocolVersion) { $version = [string]$msg.params.protocolVersion }
    Send-Message ('{"jsonrpc":"2.0","id":' + $id + ',"result":{"protocolVersion":' + (ConvertTo-Json -InputObject $version -Compress) + ',"capabilities":{"tools":{}},"serverInfo":{"name":"alethe","version":"1"}}}')
  } elseif ($method -eq 'tools/list') {
    Send-Message ('{"jsonrpc":"2.0","id":' + $id + ',"result":{"tools":[]}}')
  } elseif ($method -eq 'ping') {
    Send-Message ('{"jsonrpc":"2.0","id":' + $id + ',"result":{}}')
  } else {
    Send-RpcError $id -32601 'Alethe planner tools are only available in a Codex terminal opened by Alethe.'
  }
}

while ($true) {
  $line = $stdin.ReadLine()
  if ($null -eq $line) { break }
  if ([string]::IsNullOrWhiteSpace($line)) { continue }
  $id = $null
  $msg = $null
  $method = ''
  try {
    $msg = ConvertFrom-Json -InputObject $line
    if ($msg.PSObject.Properties['id'] -and $null -ne $msg.id) { $id = ConvertTo-Json -InputObject $msg.id -Compress }
    $method = [string]$msg.method
  } catch {}
  if (-not $planner) {
    Send-LocalAnswer $id $msg $method
    continue
  }
  try {
    $endpoint = Get-Endpoint
  } catch {
    $reason = 'Alethe planner endpoint not found; reopen this Codex terminal from Alethe: ' + $_.Exception.Message
    [Console]::Error.WriteLine('[alethe-mcp] ' + $reason)
    Send-RpcError $id -32000 $reason
    continue
  }
  try {
    $req = [System.Net.HttpWebRequest]::Create('http://127.0.0.1:' + $endpoint.port + '/mcp')
    $req.Method = 'POST'
    $req.Proxy = $null
    $req.Timeout = 900000
    $req.ReadWriteTimeout = 900000
    $req.ContentType = 'application/json; charset=utf-8'
    $req.Accept = 'application/json'
    $req.Headers.Add('X-Alethe-Token', [string]$endpoint.token)
    $req.Headers.Add('X-Alethe-Planner', $planner)
    $bytes = $utf8.GetBytes($line)
    $req.ContentLength = $bytes.Length
    $requestStream = $req.GetRequestStream()
    $requestStream.Write($bytes, 0, $bytes.Length)
    $requestStream.Close()
    $resp = $req.GetResponse()
    try {
      $reader = New-Object System.IO.StreamReader($resp.GetResponseStream(), $utf8)
      $text = $reader.ReadToEnd()
    } finally {
      $resp.Close()
    }
    if (-not [string]::IsNullOrWhiteSpace($text)) { Send-Message $text.Trim() }
  } catch {
    $status = 0
    $webError = $_.Exception
    while ($webError -and -not ($webError -is [System.Net.WebException])) { $webError = $webError.InnerException }
    if ($webError -and $webError.Response) {
      $status = [int]$webError.Response.StatusCode
      $webError.Response.Close()
    }
    if ($status -eq 401) {
      $reason = 'Alethe rejected this planner token. Another Alethe instance (for example a dev build next to the installed app) owns this repository''s Codex planner config; reopen this Codex terminal from the Alethe window that should run it.'
    } elseif ($status -ne 0) {
      $reason = 'Alethe answered HTTP ' + $status + ' to the planner request.'
    } else {
      $reason = 'Alethe is not reachable on port ' + $endpoint.port + ': ' + $_.Exception.Message
    }
    [Console]::Error.WriteLine('[alethe-mcp] ' + $reason)
    Send-RpcError $id -32000 $reason
  }
}
"#;

pub(super) fn write_file_if_changed(path: &Path, contents: &[u8]) -> Result<(), String> {
    if std::fs::read(path).is_ok_and(|current| current == contents) {
        return Ok(());
    }
    let staging = path.with_extension(format!("tmp-{}", nanoid::nanoid!(6)));
    std::fs::write(&staging, contents).map_err(|e| format!("write_failed:{e}"))?;
    std::fs::rename(&staging, path).map_err(|e| {
        let _ = std::fs::remove_file(&staging);
        format!("write_failed:{e}")
    })
}

/// Codex's MCP client only declares servers via `command`/`args` (stdio), unlike Claude Code's
/// remote `http` support — this script bridges stdin/stdout JSON-RPC to Alethe's `/mcp` endpoint.
pub(super) fn write_codex_mcp_bridge(
    dir: &Path,
    tag: &str,
    port: u16,
    token: &str,
) -> Result<PathBuf, String> {
    let endpoint = serde_json::json!({ "port": port, "token": token }).to_string();
    write_file_if_changed(&dir.join(codex_mcp_endpoint_file(tag)), endpoint.as_bytes())?;
    write_file_if_changed(&dir.join(CODEX_MCP_DEFAULT_FILE), tag.as_bytes())?;
    let path = dir.join(CODEX_MCP_BRIDGE_FILE);
    write_file_if_changed(&path, CODEX_MCP_BRIDGE_SCRIPT.as_bytes())?;
    let _ = std::fs::remove_file(dir.join(format!("alethe-codex-mcp-bridge-{tag}.ps1")));
    Ok(path)
}

pub(super) fn managed_mcp_block(launch: &str) -> String {
    format!(
        "\n{CODEX_MCP_MARK_START}\n[mcp_servers.alethe]\n{launch}\nenv_vars = [\"{PLANNER_ENV}\", \"{INSTANCE_ENV}\"]\n{CODEX_MCP_MARK_END}\n",
    )
}

pub(super) fn codex_mcp_server_block(script_path: &Path) -> String {
    let script_toml = toml_string(&script_path.to_string_lossy());
    managed_mcp_block(&format!(
        "command = \"powershell.exe\"\nargs = [\"-NoProfile\", \"-ExecutionPolicy\", \"Bypass\", \"-File\", {script_toml}]"
    ))
}

/// Writes this system's bridge and returns the config block that starts it.
fn codex_mcp_bridge_block(port: u16) -> Result<String, String> {
    if cfg!(windows) {
        let path =
            write_codex_mcp_bridge(&std::env::temp_dir(), install_tag(), port, init_token())?;
        return Ok(codex_mcp_server_block(&path));
    }
    let dir = codex_unix_bridge::bridge_dir()?;
    let path = codex_unix_bridge::write_bridge(&dir, install_tag(), port, init_token())?;
    Ok(codex_unix_bridge::server_block(&path))
}

pub(super) fn codex_mcp_config_write_inner(
    repo: String,
    _planner_id: String,
) -> Result<(), String> {
    let port = wait_for_listener_port()
        .ok_or_else(|| "the agent listener is not available yet".to_string())?;
    let server_block = codex_mcp_bridge_block(port)?;

    let root = crate::git::control::repository_root(&repo)?;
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
        if trimmed == CODEX_MCP_MARK_START {
            skipping = true;
            continue;
        }
        if trimmed == CODEX_MCP_MARK_END {
            skipping = false;
            continue;
        }
        if !skipping {
            kept_lines.push(line);
        }
    }
    let mut body = kept_lines.join("\n");
    if !body.is_empty() && !body.ends_with('\n') {
        body.push('\n');
    }

    body.push_str(&server_block);

    std::fs::write(&path, body).map_err(|e| format!("write_failed:{e}"))
}

const CODEX_HOOK_FORWARDER: &str = "alethe-codex-hook-forward-";

struct TomlSection<'a> {
    header: Option<&'a str>,
    lines: Vec<&'a str>,
}

fn split_toml_sections(body: &str) -> Vec<TomlSection<'_>> {
    let mut sections = vec![TomlSection {
        header: None,
        lines: Vec::new(),
    }];
    for line in body.lines() {
        if !line.trim_start().starts_with('[') {
            sections.last_mut().expect("one section").lines.push(line);
            continue;
        }
        let current = sections.last_mut().expect("one section");
        let mut carried = Vec::new();
        if current.header.is_some() {
            let content_end = current
                .lines
                .iter()
                .rposition(|l| !l.trim().is_empty() && !l.trim_start().starts_with('#'))
                .map_or(0, |index| index + 1);
            if let Some(comment_start) = current.lines[content_end..]
                .iter()
                .position(|l| l.trim_start().starts_with('#'))
            {
                carried = current.lines.split_off(content_end + comment_start);
            }
        }
        carried.push(line);
        sections.push(TomlSection {
            header: Some(line.trim()),
            lines: carried,
        });
    }
    sections
}

// Releases before the managed markers appended a fresh hooks block on every Codex launch.
pub(super) fn strip_legacy_codex_hooks(body: &str) -> String {
    let sections = split_toml_sections(body);
    let mut kept: Vec<&str> = Vec::new();
    let mut dropped = false;
    let mut index = 0;
    while index < sections.len() {
        let event = sections[index]
            .header
            .and_then(|header| header.strip_prefix("[[hooks."))
            .and_then(|rest| rest.strip_suffix("]]"))
            .filter(|event| !event.contains('.'));
        let Some(event) = event else {
            kept.extend(&sections[index].lines);
            index += 1;
            continue;
        };
        let handler_header = format!("[[hooks.{event}.hooks]]");
        let group_end = sections[index + 1..]
            .iter()
            .position(|section| {
                !section
                    .header
                    .is_some_and(|header| header.starts_with(&format!("[[hooks.{event}.")))
            })
            .map_or(sections.len(), |offset| index + 1 + offset);
        let handlers: Vec<&TomlSection> = sections[index + 1..group_end]
            .iter()
            .filter(|section| section.header == Some(handler_header.as_str()))
            .collect();
        let legacy = !handlers.is_empty()
            && handlers.iter().all(|section| {
                section
                    .lines
                    .iter()
                    .any(|l| l.contains(CODEX_HOOK_FORWARDER))
            });
        if legacy {
            dropped = true;
        } else {
            for section in &sections[index..group_end] {
                kept.extend(&section.lines);
            }
        }
        index = group_end;
    }
    let mut output = kept.join("\n");
    if dropped {
        while output.contains("\n\n\n") {
            output = output.replace("\n\n\n", "\n\n");
        }
    }
    output
}

/// Writes Alethe's hooks into the project and returns the launch arguments that trust them.
pub(super) fn codex_hooks_config_write_inner(
    repo: String,
    _planner_id: String,
) -> Result<Vec<String>, String> {
    let port = wait_for_listener_port()
        .ok_or_else(|| "the agent listener is not available yet".to_string())?;
    let script_path = write_codex_hook_forwarder(port)?;

    let root = crate::git::control::repository_root(&repo)?;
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
        if trimmed == CODEX_HOOKS_MARK_START {
            skipping = true;
            continue;
        }
        if trimmed == CODEX_HOOKS_MARK_END {
            skipping = false;
            continue;
        }
        if !skipping {
            kept_lines.push(line);
        }
    }
    let mut body = strip_legacy_codex_hooks(&kept_lines.join("\n"));
    if !body.is_empty() && !body.ends_with('\n') {
        body.push('\n');
    }

    let command_windows = format!(
        "powershell.exe -NoProfile -ExecutionPolicy Bypass -File \"{script_path}\"",
        script_path = script_path.to_string_lossy()
    );
    body.push_str(&hooks_block(&command_windows));

    std::fs::write(&path, body).map_err(|e| format!("write_failed:{e}"))?;

    // In a linked worktree Codex takes the hooks of the main checkout, not the ones written here.
    let main_root = crate::git::control::main_repository_root(&repo).ok();
    let mut roots = vec![root.as_path()];
    roots.extend(main_root.as_deref().filter(|main| *main != root));
    Ok(trust_args(&repo, &roots, &command_windows))
}

pub(super) fn hooks_block(command_windows: &str) -> String {
    let mut block = format!("\n{CODEX_HOOKS_MARK_START}\n");
    for (event, _) in HOOK_EVENTS {
        block.push_str(&format!(
            "[[hooks.{event}]]\nmatcher = \"{HOOK_MATCHER}\"\n\n[[hooks.{event}.hooks]]\ntype = \"command\"\ncommand = \"{HOOK_COMMAND}\"\ncommandWindows = '{command_windows}'\ntimeout = {HOOK_TIMEOUT_SECS}\n\n",
        ));
    }
    block.push_str(&format!("{CODEX_HOOKS_MARK_END}\n"));
    block
}
