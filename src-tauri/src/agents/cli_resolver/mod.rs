use std::path::PathBuf;

use crate::agents::provider_common::run_blocking;

mod launcher;
mod models;
mod path_env;
mod probe;
mod search_dirs;
mod terminal;

pub use launcher::find_windows_cli_launcher;
use models::discover_provider_models_inner;
pub use models::ModelOption;
#[cfg(test)]
pub(crate) use path_env::build_rebuilt_path;
pub use path_env::{invalidate_rebuilt_path, rebuilt_path};
pub(crate) use probe::cli_version_at;
use probe::node_version;
pub use probe::InstallToolchain;
pub use search_dirs::find_vscode_launcher;
pub use terminal::command_builder_for_terminal;
pub(crate) use terminal::{default_shell, is_powershell};

///

#[tauri::command]
pub async fn find_cli_launcher(agent: String) -> Option<String> {
    tokio::task::spawn_blocking(move || {
        find_windows_cli_launcher(&agent).map(|p| p.to_string_lossy().to_string())
    })
    .await
    .unwrap_or(None)
}

/// Version the agent's CLI reports, or `None` when it is missing or answers nothing usable.
#[tauri::command]
pub async fn agent_cli_version(agent: String) -> Option<String> {
    tokio::task::spawn_blocking(move || cli_version_at(&find_windows_cli_launcher(&agent)?))
        .await
        .unwrap_or(None)
}

/// Reports which installers are usable on this machine so the UI can offer the
/// agent install methods that will actually work here.
#[tauri::command]
pub async fn probe_install_toolchain() -> InstallToolchain {
    tokio::task::spawn_blocking(|| {
        let has = |name: &str| find_windows_cli_launcher(name).is_some();
        InstallToolchain {
            node: node_version(),
            npm: has("npm"),
            winget: has("winget"),
            scoop: has("scoop"),
            choco: has("choco"),
            bun: has("bun"),
            pnpm: has("pnpm"),
        }
    })
    .await
    .unwrap_or_default()
}

/// Re-reads the machine's environment, then reports the launcher for `command` — what an install
/// screen calls to find out whether the CLI it was installing has actually landed.
#[tauri::command]
pub async fn refresh_cli_launcher(command: String) -> Option<String> {
    tokio::task::spawn_blocking(move || {
        invalidate_rebuilt_path();
        // OpenCode 2 refuses the plugin written for OpenCode 1, and no chat starts without it.
        if command == "opencode" {
            crate::agents::opencode_bridge::ensure_installed();
        }
        find_windows_cli_launcher(&command).map(|path| path.to_string_lossy().to_string())
    })
    .await
    .unwrap_or(None)
}

/// `folder` is the project the models are for, which only OpenCode takes into account.
#[tauri::command]
pub async fn discover_provider_models(
    provider: String,
    folder: Option<PathBuf>,
) -> Result<Vec<ModelOption>, String> {
    run_blocking("discover_provider_models", move || {
        discover_provider_models_inner(provider, folder.as_deref())
    })
    .await
}

#[cfg(test)]
mod tests;
