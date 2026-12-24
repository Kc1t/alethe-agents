use std::collections::HashMap;
#[cfg(not(windows))]
use std::env;
use std::path::PathBuf;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

#[cfg(windows)]
use super::path_env::{rebuilt_path, split_windows_path_expanded};
#[cfg(windows)]
use super::search_dirs::agent_search_dirs;
#[cfg(not(windows))]
use super::search_dirs::{homebrew_dirs, user_bin_dirs};

static LAUNCHER_CACHE: OnceLock<std::sync::Mutex<HashMap<String, PathBuf>>> = OnceLock::new();
pub(super) static LAUNCHER_MISSES: OnceLock<std::sync::Mutex<HashMap<String, Instant>>> =
    OnceLock::new();
const LAUNCHER_MISS_TTL: Duration = Duration::from_secs(30);

/// Resolving a launcher walks every PATH entry and every agent directory looking for four
/// extensions, and it runs on every terminal boot. A hit is dropped as soon as its file is gone,
/// and a miss is only trusted for a short while (or until `invalidate_rebuilt_path`), so an agent
/// installed outside Alethe is still picked up without a restart.
pub fn find_windows_cli_launcher(command: &str) -> Option<PathBuf> {
    let cache = LAUNCHER_CACHE.get_or_init(|| std::sync::Mutex::new(HashMap::new()));
    let misses = LAUNCHER_MISSES.get_or_init(|| std::sync::Mutex::new(HashMap::new()));

    if let Ok(map) = cache.lock() {
        if let Some(path) = map.get(command) {
            if path.is_file() {
                return Some(path.clone());
            }
        }
    }
    if let Ok(map) = misses.lock() {
        if map
            .get(command)
            .is_some_and(|missed_at| missed_at.elapsed() < LAUNCHER_MISS_TTL)
        {
            return None;
        }
    }

    let Some(resolved) = resolve_cli_launcher(command) else {
        if let Ok(mut map) = misses.lock() {
            map.insert(command.to_string(), Instant::now());
        }
        return None;
    };
    if let Ok(mut map) = misses.lock() {
        map.remove(command);
    }
    if let Ok(mut map) = cache.lock() {
        map.insert(command.to_string(), resolved.clone());
    }
    Some(resolved)
}

/// Binary name for an agent whose CLI is not called after the vendor: Antigravity ships `agy`, and
/// Cursor ships `cursor-agent` (its bare `agent` alias collides with other vendors' CLIs). Callers
/// normally pass the binary name already, so this only has to catch the ones that pass an agent id.
fn canonical_cli_name(command: &str) -> &str {
    match command {
        "antigravity" => "agy",
        "cursor" => "cursor-agent",
        other => other,
    }
}

fn resolve_cli_launcher(command: &str) -> Option<PathBuf> {
    let command = canonical_cli_name(command);

    #[cfg(not(windows))]
    {
        if let Ok(path) = which::which(command) {
            return Some(path);
        }
        let mut dirs = Vec::<PathBuf>::new();
        if let Some(home) = env::var_os("HOME").map(PathBuf::from) {
            dirs.push(home.join(".local").join("bin"));
            dirs.push(home.join(".cargo").join("bin"));
            // Official Grok Build installer links into ~/.grok/bin.
            dirs.push(home.join(".grok").join("bin"));
            // MiMo Code's installer uses a folder of its own and only edits the shell profile.
            dirs.push(home.join(".mimocode").join("bin"));
        }
        // A desktop launcher can start the app with a minimal PATH without the Homebrew prefixes.
        dirs.extend(homebrew_dirs());
        // User-scoped installers (nvm, fnm, bun, npm --prefix, pnpm, volta) —
        // invisible under the minimal PATH a Linux desktop menu hands the app.
        dirs.extend(user_bin_dirs());
        for dir in dirs {
            let candidate = dir.join(command);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
        return None;
    }

    #[cfg(windows)]
    {
        let mut dirs = Vec::<PathBuf>::new();
        dirs.extend(split_windows_path_expanded(&rebuilt_path()));
        dirs.extend(agent_search_dirs());

        let file_names = launcher_file_names(command);
        for dir in &dirs {
            for name in &file_names {
                let candidate = dir.join(name);
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
        None
    }
}

/// File names tried for `command` in each search directory. A command that already carries an
/// extension (`wsl.exe`, the launcher behind the WSL tab) is tried as written first: appending
/// `.exe` to it only ever produced `wsl.exe.exe`, so the WSL tab reported "not installed".
#[cfg_attr(not(windows), allow(dead_code))]
pub(super) fn launcher_file_names(command: &str) -> Vec<String> {
    let mut names = Vec::new();
    if std::path::Path::new(command).extension().is_some() {
        names.push(command.to_string());
    }
    names.extend(["cmd", "exe", "bat", "ps1"].map(|extension| format!("{command}.{extension}")));
    names
}
