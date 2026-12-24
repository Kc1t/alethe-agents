use std::path::{Path, PathBuf};
use std::process::Command;
use tauri::AppHandle;

use crate::git::control::hide_console;
use crate::system::paths::profile_data_dir;

pub(super) const DEFAULT_COMMAND: &str = "ai-memory";

pub fn binary_name() -> &'static str {
    if cfg!(windows) {
        "ai-memory.exe"
    } else {
        "ai-memory"
    }
}

pub fn install_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(profile_data_dir(app)?.join("tools").join("ai-memory"))
}

/// The copy Alethe installed, if it is there.
pub fn managed_binary(app: &AppHandle) -> Option<String> {
    let path = install_dir(app).ok()?.join(binary_name());
    path.is_file().then(|| path.to_string_lossy().to_string())
}

// The shared resolver finds manual installs outside a desktop app PATH.
pub(super) fn installed_binary() -> Option<String> {
    crate::agents::cli_resolver::find_windows_cli_launcher(DEFAULT_COMMAND)
        .map(|path| path.to_string_lossy().into_owned())
}

// Prefer explicit, managed, and resolved binaries before the bare command.
pub fn pick_command(
    managed: Option<String>,
    explicit: Option<String>,
    installed: Option<String>,
) -> String {
    explicit
        .or(managed)
        .or(installed)
        .unwrap_or_else(|| DEFAULT_COMMAND.to_string())
}

/// The data directory for a copy Alethe installed. A copy the person installed themselves keeps its
/// data where they put it, so this is never passed for one of those.
pub(crate) fn managed_data_dir_in(profile_dir: &Path) -> PathBuf {
    profile_dir.join("ai-memory-data")
}

pub(super) fn managed_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(managed_data_dir_in(&profile_data_dir(app)?))
}

/// The command to run and, only for a copy Alethe installed, the data directory to give it.
pub(crate) fn command_for(app: &AppHandle, explicit: Option<String>) -> (String, Option<String>) {
    let managed = managed_binary(app);
    let cmd = pick_command(managed.clone(), explicit, installed_binary());
    let data_dir = if managed.as_deref() == Some(cmd.as_str()) {
        managed_data_dir(app)
            .ok()
            .map(|d| d.to_string_lossy().to_string())
    } else {
        None
    };
    (cmd, data_dir)
}

pub(crate) fn base_command(cmd: &str, data_dir: Option<&str>) -> Command {
    let mut command = crate::process::child_env::command(cmd);
    if let Some(dir) = data_dir {
        command.arg("--data-dir").arg(dir);
    }
    hide_console(&mut command);
    command
}
