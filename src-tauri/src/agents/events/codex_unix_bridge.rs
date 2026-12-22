//! The Codex MCP bridge for Linux and macOS, where there is no PowerShell: a shell script and curl.

use std::path::{Path, PathBuf};

use super::codex::{managed_mcp_block, toml_string, write_file_if_changed, CODEX_MCP_DEFAULT_FILE};
use super::hook_settings::write_private_file;

const BRIDGE_FILE: &str = "alethe-codex-mcp-bridge.sh";
const BRIDGE_SCRIPT: &str = include_str!("codex_unix_bridge.sh");
const CALL_TIMEOUT_SECS: u32 = 900;

/// Outlives a reboot, unlike the runtime folder: the project's config keeps naming the script.
pub(super) fn bridge_dir() -> Result<PathBuf, String> {
    let dir = dirs_next::cache_dir()
        .ok_or_else(|| "no private folder for the Codex bridge".to_string())?
        .join("alethe")
        .join("codex");
    #[cfg(unix)]
    super::hook_settings::ensure_private_dir(&dir)?;
    Ok(dir)
}

fn curl_quoted(value: &str) -> String {
    format!("\"{}\"", value.replace('\\', "\\\\").replace('"', "\\\""))
}

/// Holds the token, so it never shows up among a process's arguments.
fn curl_config(port: u16, token: &str) -> String {
    let url = curl_quoted(&format!("http://127.0.0.1:{port}/mcp"));
    let token = curl_quoted(&format!("X-Alethe-Token: {token}"));
    format!(
        "silent\nurl = {url}\nheader = {token}\nheader = \"Content-Type: application/json; charset=utf-8\"\nheader = \"Accept: application/json\"\nheader = \"Expect:\"\nnoproxy = \"*\"\nmax-time = {CALL_TIMEOUT_SECS}\n"
    )
}

pub(super) fn write_bridge(
    dir: &Path,
    tag: &str,
    port: u16,
    token: &str,
) -> Result<PathBuf, String> {
    write_private_file(
        &dir.join(format!("alethe-codex-mcp-{tag}.curl")),
        curl_config(port, token).as_bytes(),
    )?;
    write_file_if_changed(&dir.join(CODEX_MCP_DEFAULT_FILE), tag.as_bytes())?;
    let path = dir.join(BRIDGE_FILE);
    write_file_if_changed(&path, BRIDGE_SCRIPT.as_bytes())?;
    Ok(path)
}

pub(super) fn server_block(script_path: &Path) -> String {
    let script = toml_string(&script_path.to_string_lossy());
    managed_mcp_block(&format!("command = \"/bin/sh\"\nargs = [{script}]"))
}
