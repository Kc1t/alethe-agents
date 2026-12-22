//! "Trusted folders": the folders where the person lets agents start without being asked whether
//! they trust them. The list comes with each launch from this computer's own settings.
//!
//! Only launches on this system are covered. Inside a WSL distro the agents keep their settings in
//! the distro, so they go on asking there.

mod claude;
mod codex;
mod listed;
#[cfg(test)]
mod tests;

use std::path::{Path, PathBuf};

use serde::Serialize;

use self::listed::{allowed, TrustedFolders};
use crate::agents::provider_common::run_blocking;
use crate::mcp::agents::mcp_home;
use crate::system::filesystem::strip_extended_prefix;
use crate::system::wsl::parse_wsl_unc;

/// Where the agents keep what the person answered.
struct AgentHome {
    folder: PathBuf,
    codex: PathBuf,
}

impl AgentHome {
    fn current() -> Option<Self> {
        let codex = std::env::var_os("CODEX_HOME")
            .filter(|home| !home.is_empty())
            .map(PathBuf::from)
            .or_else(|| mcp_home(&[".codex"]))?;
        Some(Self {
            folder: mcp_home(&[])?,
            codex,
        })
    }
}

/// Settles the folder question for an agent about to start in `cwd`, when that is inside a trusted
/// folder. Returns what to add to its command line. Anywhere else the agent asks as usual.
pub(crate) fn launch_args(
    command: Option<&str>,
    cwd: Option<&str>,
    trusted_folders: &[String],
) -> Vec<String> {
    match (command, cwd, AgentHome::current()) {
        (Some(command), Some(cwd), Some(home)) => {
            launch_args_in(command.trim(), cwd, trusted_folders, &home)
        }
        _ => Vec::new(),
    }
}

fn launch_args_in(command: &str, cwd: &str, listed: &[String], home: &AgentHome) -> Vec<String> {
    match command {
        "claude" => {
            if let Some(folder) = folder_to_trust(cwd, listed, home) {
                claude::accept(&home.folder.join(".claude.json"), &claude::key(&folder));
            }
            Vec::new()
        }
        "codex" => codex_folder(cwd, listed, home)
            .map(|folder| codex::trust_args(&folder))
            .unwrap_or_default(),
        _ => Vec::new(),
    }
}

/// The folder an agent asks about when it starts in `cwd`, if the person's list covers it.
fn folder_to_trust(cwd: &str, listed: &[String], home: &AgentHome) -> Option<String> {
    let folder = TrustedFolders::new(listed, &home.folder).folder_to_trust(Path::new(cwd))?;
    let folder = strip_extended_prefix(folder.to_str()?);
    parse_wsl_unc(&folder).is_none().then_some(folder)
}

fn codex_folder(cwd: &str, listed: &[String], home: &AgentHome) -> Option<String> {
    let folder = folder_to_trust(cwd, listed, home)?;
    let refused = codex::is_refused(&home.codex.join("config.toml"), &folder);
    (!refused).then_some(folder)
}

/// Why a chosen folder cannot be on the list.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Refusal {
    TooBroad,
    Wsl,
}

/// What the person picked, as it can be listed.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind", content = "value")]
pub enum FolderChoice {
    Allowed(String),
    Refused(Refusal),
}

fn choose(folder: &str, home: &Path) -> FolderChoice {
    let real = allowed(Path::new(folder), home)
        .and_then(|folder| folder.to_str().map(strip_extended_prefix));
    if parse_wsl_unc(real.as_deref().unwrap_or(folder)).is_some() {
        return FolderChoice::Refused(Refusal::Wsl);
    }
    match real {
        Some(folder) => FolderChoice::Allowed(folder),
        None => FolderChoice::Refused(Refusal::TooBroad),
    }
}

/// Checks a folder the person picked for the list.
#[tauri::command]
pub async fn trusted_folder_choice(folder: String) -> Result<FolderChoice, String> {
    run_blocking("trusted_folder_choice", move || {
        let home = mcp_home(&[]).ok_or("the home folder is unknown")?;
        Ok(choose(&folder, &home))
    })
    .await
}

/// Whether a Codex opened in `folder` starts without asking whether the person trusts it.
#[tauri::command]
pub async fn codex_trusts_folder(
    folder: String,
    trusted_folders: Vec<String>,
) -> Result<bool, String> {
    run_blocking("codex_trusts_folder", move || {
        Ok(!launch_args(Some("codex"), Some(&folder), &trusted_folders).is_empty())
    })
    .await
}
