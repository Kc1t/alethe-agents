use std::env;
use std::path::PathBuf;
use std::sync::RwLock;

#[cfg(windows)]
use winreg::{enums::*, RegKey};

use super::launcher::LAUNCHER_MISSES;
use super::probe::NODE_VERSION;
#[cfg(not(windows))]
use super::search_dirs::{homebrew_dirs, user_bin_dirs};

/// `None` until the first lookup, and reset to it by `invalidate_rebuilt_path` after an install.
static REBUILT_PATH: RwLock<Option<String>> = RwLock::new(None);

pub fn rebuilt_path() -> String {
    if let Ok(cached) = REBUILT_PATH.read() {
        if let Some(value) = cached.as_ref() {
            return value.clone();
        }
    }
    let built = build_rebuilt_path();
    if let Ok(mut cached) = REBUILT_PATH.write() {
        *cached = Some(built.clone());
    }
    built
}

/// Drops the cached PATH so the next lookup reads what an installer just wrote to the registry.
/// Windows only hands a new environment to processes started after the change, and this one is
/// long-lived: without this, a CLI installed from inside Alethe stays invisible until a restart.
pub fn invalidate_rebuilt_path() {
    if let Ok(mut cached) = REBUILT_PATH.write() {
        *cached = None;
    }
    if let Some(misses) = LAUNCHER_MISSES.get() {
        if let Ok(mut map) = misses.lock() {
            map.clear();
        }
    }
    if let Ok(mut cached) = NODE_VERSION.write() {
        *cached = None;
    }
}

pub(crate) fn build_rebuilt_path() -> String {
    if !cfg!(windows) {
        #[cfg_attr(windows, allow(unused_mut))]
        let mut paths: Vec<PathBuf> = env::var_os("PATH")
            .map(|value| env::split_paths(&value).collect())
            .unwrap_or_default();
        #[cfg(not(windows))]
        {
            paths.extend(homebrew_dirs());
            paths.extend(user_bin_dirs());
        }
        return dedupe_paths(paths)
            .into_iter()
            .map(|path| path.to_string_lossy().to_string())
            .collect::<Vec<_>>()
            .join(":");
    }

    let mut paths = Vec::<PathBuf>::new();

    #[cfg(windows)]
    {
        let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
        if let Ok(env_key) =
            hklm.open_subkey("SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment")
        {
            if let Ok(path) = env_key.get_value::<String, _>("Path") {
                paths.extend(split_windows_path_expanded(&path));
            }
        }

        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        if let Ok(env_key) = hkcu.open_subkey("Environment") {
            if let Ok(path) = env_key.get_value::<String, _>("Path") {
                paths.extend(split_windows_path_expanded(&path));
            }
        }
    }

    if let Some(current_path) = env::var_os("PATH") {
        paths.extend(env::split_paths(&current_path));
    }

    if let Some(user_profile) = env::var_os("USERPROFILE").map(PathBuf::from) {
        paths.push(user_profile.join("AppData").join("Roaming").join("npm"));
        paths.push(user_profile.join(".local").join("bin"));
        paths.push(user_profile.join(".cargo").join("bin"));
        paths.push(user_profile.join(".bun").join("bin"));
    }

    if let Some(app_data) = env::var_os("APPDATA").map(PathBuf::from) {
        paths.push(app_data.join("npm"));
    }

    paths.push(PathBuf::from(r"C:\nvm4w\nodejs"));
    paths.push(PathBuf::from(r"C:\Program Files\nodejs"));
    paths.push(PathBuf::from(r"C:\Program Files (x86)\nodejs"));

    dedupe_paths(paths)
        .into_iter()
        .map(|path| path.to_string_lossy().to_string())
        .collect::<Vec<_>>()
        .join(";")
}

#[allow(dead_code)]
pub(super) fn split_windows_path_expanded(path: &str) -> Vec<PathBuf> {
    path.split(';')
        .filter_map(|item| {
            let item = expand_windows_env_vars(item.trim());
            if item.is_empty() {
                None
            } else {
                Some(PathBuf::from(item))
            }
        })
        .collect()
}

#[allow(dead_code)]
pub(super) fn expand_windows_env_vars(input: &str) -> String {
    let mut output = input.to_string();
    for (key, value) in env::vars() {
        output = output.replace(&format!("%{key}%"), &value);
        output = output.replace(&format!("%{}%", key.to_ascii_uppercase()), &value);
    }
    output
}

pub(super) fn dedupe_paths(paths: Vec<PathBuf>) -> Vec<PathBuf> {
    let mut result = Vec::<PathBuf>::new();

    for path in paths {
        let path_string = path.to_string_lossy().to_string();
        if path_string.trim().is_empty() {
            continue;
        }
        if result.iter().any(|existing| {
            existing
                .to_string_lossy()
                .eq_ignore_ascii_case(&path_string)
        }) {
            continue;
        }
        result.push(path);
    }

    result
}
