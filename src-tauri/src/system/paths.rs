use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

const PROFILES_DIR_NAME: &str = "profiles";

/// Bumped on every write of the profiles index, so callers that cache a path under the active
/// profile (a PTY's scrollback file) know when to resolve it again.
static PROFILE_GENERATION: AtomicU64 = AtomicU64::new(0);

pub fn profile_generation() -> u64 {
    PROFILE_GENERATION.load(Ordering::SeqCst)
}

pub fn bump_profile_generation() {
    PROFILE_GENERATION.fetch_add(1, Ordering::SeqCst);
}

fn root_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_local_data_dir()
        .map_err(|error| error.to_string())
}

/// The active profile's directory with the generation it was resolved at. Resolving it reads and
/// parses the profiles index and creates every profile's directory, which dozens of commands did
/// on each call.
static ACTIVE_PROFILE_DIR: Mutex<Option<(u64, PathBuf)>> = Mutex::new(None);

pub fn profile_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let generation = profile_generation();
    let cached = ACTIVE_PROFILE_DIR
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clone();
    if let Some((at, dir)) = cached {
        if at == generation && dir.is_dir() {
            return Ok(dir);
        }
    }
    let root = root_data_dir(app)?;
    let index = crate::projects::profiles::ensure_profiles_index(app)?;
    let dir = root.join(PROFILES_DIR_NAME).join(&index.active_profile_id);
    // The generation was read before resolving, so a switch meanwhile makes the next call resolve.
    *ACTIVE_PROFILE_DIR
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some((generation, dir.clone()));
    Ok(dir)
}

/// The active profile's id, read from the cached profile directory instead of `profiles.json`.
pub fn active_profile_id(app: &AppHandle) -> Result<String, String> {
    let dir = profile_data_dir(app)?;
    dir.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .ok_or_else(|| "profile directory has no name".to_string())
}

/// The profile generation at which every profile's directory was last created.
static PROFILE_DIRS_ENSURED_AT: AtomicU64 = AtomicU64::new(u64::MAX);

/// Creates every profile's directory only when the index changed since the last time, or the
/// active one went missing. Doing it on every `ensure_profiles_index` call cost one
/// `create_dir_all` per profile on each projects load and save.
pub fn ensure_profile_dirs_when_stale(
    root: &Path,
    index: &crate::projects::profiles::ProfilesIndex,
) -> Result<(), String> {
    let generation = profile_generation();
    let active = root.join(PROFILES_DIR_NAME).join(&index.active_profile_id);
    if PROFILE_DIRS_ENSURED_AT.load(Ordering::SeqCst) == generation && active.is_dir() {
        return Ok(());
    }
    crate::projects::profiles::ensure_profile_dirs(root, index)?;
    PROFILE_DIRS_ENSURED_AT.store(generation, Ordering::SeqCst);
    Ok(())
}

pub fn app_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    profile_data_dir(app)
}

pub fn orchestrator_store_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(profile_data_dir(app)?.join("orchestrator-jobs.json"))
}

/// The computers linked to this one, with the secret each link is encrypted with.
pub fn computers_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(profile_data_dir(app)?.join("computers.json"))
}

pub fn scrollback_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(scrollback_dir_in(&profile_data_dir(app)?))
}

/// The scrollback folder of the profile whose data lives in `profile_dir`.
pub fn scrollback_dir_in(profile_dir: &Path) -> PathBuf {
    profile_dir.join("scrollback")
}

/// The data folders of every profile in `index`. They sit beside the active one.
pub fn profile_data_dirs(
    app: &AppHandle,
    index: &crate::projects::profiles::ProfilesIndex,
) -> Result<Vec<PathBuf>, String> {
    let active = profile_data_dir(app)?;
    let root = active
        .parent()
        .ok_or_else(|| "profile directory has no parent".to_string())?;
    Ok(index.profiles.iter().map(|p| root.join(&p.id)).collect())
}

/// A PTY id is free-form (`agent-install:claude:1789565062303`), and Windows reads `name:stream` as
/// an NTFS alternate data stream: written raw, a scrollback lands in a hidden stream of a zero-byte
/// file instead of the file itself, and nothing reports an error. Every character a path cannot
/// carry is folded to `_`.
fn scrollback_file_name(id: &str) -> String {
    format!("{}.bin", scrollback_safe_name(id))
}

/// `text` with every character a file name cannot carry folded to `_`, as scrollback file names
/// fold their PTY id.
pub fn scrollback_safe_name(text: &str) -> String {
    text.chars()
        .map(|c| match c {
            ':' | '/' | '\\' | '<' | '>' | '"' | '|' | '?' | '*' => '_',
            c if (c as u32) < 0x20 => '_',
            c => c,
        })
        .collect()
}

pub fn scrollback_path(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    Ok(scrollback_dir(app)?.join(scrollback_file_name(id)))
}

pub fn projects_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(projects_file_in(&profile_data_dir(app)?))
}

/// The projects file of the profile whose data lives in `profile_dir`.
pub fn projects_file_in(profile_dir: &Path) -> PathBuf {
    profile_dir.join("projects.json")
}

pub fn activity_stats_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(profile_data_dir(app)?.join("activity-stats.json"))
}

pub fn spawn_log_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(profile_data_dir(app)?.join("spawn.log"))
}

#[cfg(test)]
mod tests {
    use super::scrollback_file_name;

    #[test]
    fn an_id_with_a_colon_does_not_become_an_alternate_data_stream() {
        assert_eq!(
            scrollback_file_name("router9-install:1789565062303"),
            "router9-install_1789565062303.bin"
        );
    }

    #[test]
    fn an_ordinary_id_is_left_alone() {
        assert_eq!(
            scrollback_file_name("orchestrator-shell-01"),
            "orchestrator-shell-01.bin"
        );
        assert_eq!(
            scrollback_file_name("PlNsE55eLe796edeEnjpg"),
            "PlNsE55eLe796edeEnjpg.bin"
        );
    }
}
