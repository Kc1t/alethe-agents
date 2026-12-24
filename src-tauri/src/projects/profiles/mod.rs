use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager};

pub(crate) use crate::agents::provider_common::now_ms;

mod deletion;
mod migration;
pub use migration::*;

const PROFILES_DIR_NAME: &str = "profiles";
const PROFILES_REGISTRY_FILE: &str = "profiles.json";
pub const DEFAULT_PROFILE_ID: &str = "default";

const WEBVIEW_CACHE_DIR: &str = "EBWebView";

/// Serializes read-modify-write of `profiles.json` (they share one temp file). Profile deletion runs
/// off the main thread, so it can overlap with switching, creating or renaming. Never held across a
/// keychain call, and not taken by `ensure_profiles_index` (the lock is not re-entrant).
static INDEX_LOCK: Mutex<()> = Mutex::new(());

fn index_lock() -> MutexGuard<'static, ()> {
    INDEX_LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ProfileMeta {
    pub id: String,
    pub name: String,
    pub created_at_ms: u64,
    pub last_used_at_ms: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ProfilesIndex {
    pub version: u32,
    pub active_profile_id: String,
    pub profiles: Vec<ProfileMeta>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ProfilesState {
    pub active_profile_id: String,
    pub profiles: Vec<ProfileMeta>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ProfileSummary {
    pub id: String,
    pub name: String,
    pub profile_image_url: String,
    pub created_at_ms: u64,
    pub last_used_at_ms: u64,
    pub project_count: usize,
    pub terminal_count: usize,
    pub is_active: bool,
}

fn root_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_local_data_dir()
        .map_err(|error| error.to_string())
}

fn profiles_root_dir(root: &Path) -> PathBuf {
    root.join(PROFILES_DIR_NAME)
}

fn registry_path(root: &Path) -> PathBuf {
    root.join(PROFILES_REGISTRY_FILE)
}

fn profile_dir(root: &Path, id: &str) -> PathBuf {
    profiles_root_dir(root).join(id)
}

pub fn profile_data_dir_for_id(app: &AppHandle, profile_id: &str) -> Result<PathBuf, String> {
    let root = root_data_dir(app)?;
    let index = ensure_profiles_index(app)?;
    if !index
        .profiles
        .iter()
        .any(|profile| profile.id == profile_id)
    {
        return Err("profile not found".to_string());
    }
    Ok(profile_dir(&root, profile_id))
}

pub fn default_profiles_index() -> ProfilesIndex {
    let now = now_ms();
    ProfilesIndex {
        version: 1,
        active_profile_id: DEFAULT_PROFILE_ID.to_string(),
        profiles: vec![ProfileMeta {
            id: DEFAULT_PROFILE_ID.to_string(),
            name: "Default".to_string(),
            created_at_ms: now,
            last_used_at_ms: now,
        }],
    }
}

pub fn parse_profiles_index(raw: &str) -> Result<ProfilesIndex, String> {
    let mut index: ProfilesIndex = serde_json::from_str(raw).map_err(|error| error.to_string())?;
    if index.version != 1 {
        return Err(format!(
            "unsupported profiles index version: {}",
            index.version
        ));
    }
    if index.profiles.is_empty() {
        return Ok(default_profiles_index());
    }
    if !index
        .profiles
        .iter()
        .any(|profile| profile.id == index.active_profile_id)
    {
        index.active_profile_id = index.profiles[0].id.clone();
    }
    Ok(index)
}

fn write_json_atomic(path: &Path, content: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, content).map_err(|error| error.to_string())?;
    fs::rename(&tmp, path).map_err(|error| error.to_string())
}

fn profiles_state_from(index: &ProfilesIndex) -> ProfilesState {
    let mut profiles = index.profiles.clone();
    profiles.sort_by(|a, b| {
        if a.id == index.active_profile_id {
            return std::cmp::Ordering::Less;
        }
        if b.id == index.active_profile_id {
            return std::cmp::Ordering::Greater;
        }
        b.last_used_at_ms
            .cmp(&a.last_used_at_ms)
            .then_with(|| a.name.cmp(&b.name))
    });
    ProfilesState {
        active_profile_id: index.active_profile_id.clone(),
        profiles,
    }
}

fn profile_summary(
    root: &Path,
    profile: &ProfileMeta,
    active_profile_id: &str,
) -> Result<ProfileSummary, String> {
    let projects_path = profile_dir(root, &profile.id).join("projects.json");
    let (project_count, terminal_count, profile_image_url) = if projects_path.is_file() {
        let raw = fs::read_to_string(projects_path).map_err(|error| error.to_string())?;
        let value: Value = serde_json::from_str(&raw).map_err(|error| error.to_string())?;
        let profile_image_url = value
            .get("preferences")
            .and_then(|preferences| preferences.get("profileImageUrl"))
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let projects = value.get("projects").and_then(Value::as_array);
        let project_count = projects.map_or(0, Vec::len);
        let terminal_count = projects
            .into_iter()
            .flat_map(|items| items.iter())
            .filter_map(|project| project.get("terminals").and_then(Value::as_array))
            .map(Vec::len)
            .sum();
        (project_count, terminal_count, profile_image_url)
    } else {
        (0, 0, String::new())
    };

    Ok(ProfileSummary {
        id: profile.id.clone(),
        name: profile.name.clone(),
        profile_image_url,
        created_at_ms: profile.created_at_ms,
        last_used_at_ms: profile.last_used_at_ms,
        project_count,
        terminal_count,
        is_active: profile.id == active_profile_id,
    })
}

pub fn list_profile_summaries_state(app: &AppHandle) -> Result<Vec<ProfileSummary>, String> {
    let root = root_data_dir(app)?;
    let index = ensure_profiles_index(app)?;
    let mut summaries = index
        .profiles
        .iter()
        .map(|profile| profile_summary(&root, profile, &index.active_profile_id))
        .collect::<Result<Vec<_>, _>>()?;
    summaries.sort_by(|a, b| {
        b.is_active
            .cmp(&a.is_active)
            .then_with(|| b.last_used_at_ms.cmp(&a.last_used_at_ms))
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(summaries)
}

fn load_index(root: &Path) -> Result<ProfilesIndex, String> {
    let path = registry_path(root);
    let raw = fs::read_to_string(&path).map_err(|error| error.to_string())?;
    parse_profiles_index(&raw)
}

pub fn write_profiles_index(root: &Path, index: &ProfilesIndex) -> Result<(), String> {
    let path = registry_path(root);
    let json = serde_json::to_string_pretty(index).map_err(|error| error.to_string())?;
    write_json_atomic(&path, &json)?;
    crate::system::paths::bump_profile_generation();
    Ok(())
}

pub fn ensure_profile_dirs(root: &Path, index: &ProfilesIndex) -> Result<(), String> {
    fs::create_dir_all(profiles_root_dir(root)).map_err(|error| error.to_string())?;
    for profile in &index.profiles {
        fs::create_dir_all(profile_dir(root, &profile.id)).map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub fn ensure_profiles_index(app: &AppHandle) -> Result<ProfilesIndex, String> {
    let root = root_data_dir(app)?;
    fs::create_dir_all(profiles_root_dir(&root)).map_err(|error| error.to_string())?;
    let path = registry_path(&root);
    if path.exists() {
        let index = load_index(&root)?;
        crate::system::paths::ensure_profile_dirs_when_stale(&root, &index)?;
        return Ok(index);
    }

    let mut index = if let Some(existing) = discover_profiles(&root)? {
        existing
    } else {
        default_profiles_index()
    };

    if legacy_payload_exists(&root) {
        migrate_legacy_root(&root)?;
        index.active_profile_id = DEFAULT_PROFILE_ID.to_string();
        if !index
            .profiles
            .iter()
            .any(|profile| profile.id == DEFAULT_PROFILE_ID)
        {
            let now = now_ms();
            index.profiles.push(ProfileMeta {
                id: DEFAULT_PROFILE_ID.to_string(),
                name: "Default".to_string(),
                created_at_ms: now,
                last_used_at_ms: now,
            });
        }
    }

    ensure_profile_dirs(&root, &index)?;
    write_profiles_index(&root, &index)?;
    Ok(index)
}

pub fn list_profiles_state(app: &AppHandle) -> Result<ProfilesState, String> {
    Ok(profiles_state_from(&ensure_profiles_index(app)?))
}

pub fn set_active_profile_id(app: &AppHandle, profile_id: &str) -> Result<ProfilesState, String> {
    let _index = index_lock();
    let root = root_data_dir(app)?;
    let mut index = ensure_profiles_index(app)?;
    if !index
        .profiles
        .iter()
        .any(|profile| profile.id == profile_id)
    {
        return Err(format!("profile not found: {profile_id}"));
    }
    let now = now_ms();
    index.active_profile_id = profile_id.to_string();
    index
        .profiles
        .iter_mut()
        .filter(|profile| profile.id == profile_id)
        .for_each(|profile| profile.last_used_at_ms = now);
    ensure_profile_dirs(&root, &index)?;
    write_profiles_index(&root, &index)?;
    Ok(profiles_state_from(&index))
}

pub fn create_profile_state(
    app: &AppHandle,
    name: Option<String>,
) -> Result<ProfilesState, String> {
    let _index = index_lock();
    let root = root_data_dir(app)?;
    let mut index = ensure_profiles_index(app)?;
    let id = nanoid::nanoid!(10);
    let now = now_ms();
    let profile_name = normalize_profile_name(name.as_deref());
    if index
        .profiles
        .iter()
        .any(|existing| existing.name.eq_ignore_ascii_case(&profile_name))
    {
        return Err("profile_name_exists".to_string());
    }
    let profile = ProfileMeta {
        id: id.clone(),
        name: profile_name,
        created_at_ms: now,
        last_used_at_ms: now,
    };
    index.profiles.push(profile);
    ensure_profile_dirs(&root, &index)?;
    write_profiles_index(&root, &index)?;
    Ok(profiles_state_from(&index))
}

pub fn rename_profile_state(
    app: &AppHandle,
    profile_id: &str,
    name: String,
) -> Result<ProfilesState, String> {
    let _index = index_lock();
    let root = root_data_dir(app)?;
    let mut index = ensure_profiles_index(app)?;
    let updated = normalize_profile_name(Some(&name));
    if index
        .profiles
        .iter()
        .any(|profile| profile.id != profile_id && profile.name.eq_ignore_ascii_case(&updated))
    {
        return Err("profile_name_exists".to_string());
    }
    let mut found = false;
    for profile in &mut index.profiles {
        if profile.id == profile_id {
            profile.name = updated.clone();
            profile.last_used_at_ms = now_ms();
            found = true;
        }
    }
    if !found {
        return Err(format!("profile not found: {profile_id}"));
    }
    ensure_profile_dirs(&root, &index)?;
    write_profiles_index(&root, &index)?;
    Ok(profiles_state_from(&index))
}

/// The profile to remove: `None` when it is already gone, an error when it is the last one.
fn removal_target(index: &ProfilesIndex, profile_id: &str) -> Result<Option<ProfileMeta>, String> {
    let Some(target) = index
        .profiles
        .iter()
        .find(|profile| profile.id == profile_id)
        .cloned()
    else {
        return Ok(None);
    };
    if index.profiles.len() <= 1 {
        return Err("cannot delete the last local profile".to_string());
    }
    Ok(Some(target))
}

/// Drops a profile from the index; when it was active, the default profile (or the first left)
/// becomes active and is marked as used.
fn remove_from_index(index: &mut ProfilesIndex, profile_id: &str) -> Result<(), String> {
    index.profiles.retain(|profile| profile.id != profile_id);
    if index.active_profile_id == profile_id {
        let fallback = index
            .profiles
            .iter()
            .find(|profile| profile.id == DEFAULT_PROFILE_ID)
            .or_else(|| index.profiles.first())
            .cloned()
            .ok_or_else(|| "no fallback profile available".to_string())?;
        index.active_profile_id = fallback.id.clone();
        for profile in &mut index.profiles {
            if profile.id == fallback.id {
                profile.last_used_at_ms = now_ms();
            }
        }
    }
    Ok(())
}

/// Deletes a profile. Under the index lock its folder is moved aside and its index entry removed;
/// only then, without the lock (a keychain call can wait on a password prompt), are its keychain
/// secrets and the moved folder deleted. A deletion that fails leaves the profile whole: listed,
/// with its folder and its credentials.
pub fn delete_profile_state(app: &AppHandle, profile_id: &str) -> Result<ProfilesState, String> {
    let root = root_data_dir(app)?;
    let target = removal_target(&ensure_profiles_index(app)?, profile_id)?
        .ok_or_else(|| format!("profile not found: {profile_id}"))?;

    let (state, staged) = {
        let _index = index_lock();
        let mut index = ensure_profiles_index(app)?;
        if removal_target(&index, profile_id)?.is_none() {
            // Removed meanwhile by another delete.
            return Ok(profiles_state_from(&index));
        }
        let staged = deletion::stage_profile_dir(&root, &target.id)?;
        let updated = remove_from_index(&mut index, profile_id)
            .and_then(|()| ensure_profile_dirs(&root, &index))
            .and_then(|()| write_profiles_index(&root, &index));
        if let Err(error) = updated {
            if let Some(staged) = &staged {
                deletion::unstage_profile_dir(&root, &target.id, staged)?;
            }
            return Err(error);
        }
        (profiles_state_from(&index), staged)
    };

    let dir = staged
        .clone()
        .unwrap_or_else(|| profile_dir(&root, &target.id));
    for (step, error) in deletion::delete_profile_leftovers(&target.id, &dir, staged.is_some()) {
        let _ = crate::system::logging::record_app_event(
            "profile.delete.cleanup_failed".to_string(),
            format!("step={step} error={error}"),
        );
    }
    Ok(state)
}

pub fn active_profile_state(app: &AppHandle) -> Result<ProfileMeta, String> {
    let index = ensure_profiles_index(app)?;
    let active_profile_id = index.active_profile_id.clone();
    index
        .profiles
        .into_iter()
        .find(|profile| profile.id == active_profile_id)
        .ok_or_else(|| "active profile not found".to_string())
}

#[tauri::command(async)]
pub fn list_profiles(app: AppHandle) -> Result<ProfilesState, String> {
    list_profiles_state(&app)
}

#[tauri::command]
pub fn list_profile_summaries(app: AppHandle) -> Result<Vec<ProfileSummary>, String> {
    list_profile_summaries_state(&app)
}

#[tauri::command]
pub fn get_active_profile(app: AppHandle) -> Result<ProfileMeta, String> {
    active_profile_state(&app)
}

#[tauri::command]
pub fn set_active_profile(
    app: AppHandle,
    ai_memory: tauri::State<'_, crate::agents::ai_memory::AiMemoryProcess>,
    profile_id: String,
) -> Result<ProfilesState, String> {
    let previous_profile_id = active_profile_state(&app).ok().map(|profile| profile.id);
    let state = set_active_profile_id(&app, &profile_id)?;
    if previous_profile_id.as_deref() != Some(profile_id.as_str()) {
        crate::agents::ai_memory::stop_managed(ai_memory.inner());
    }
    Ok(state)
}

#[tauri::command]
pub fn create_profile(app: AppHandle, name: Option<String>) -> Result<ProfilesState, String> {
    create_profile_state(&app, name)
}

#[tauri::command]
pub fn rename_profile(
    app: AppHandle,
    profile_id: String,
    name: String,
) -> Result<ProfilesState, String> {
    rename_profile_state(&app, &profile_id, name)
}

/// Deleting a profile removes its keychain secrets, and a keychain call can wait on a password
/// prompt (or on a pending voice key read), so it runs on the blocking pool instead of the main
/// thread that sync commands use.
#[tauri::command]
pub async fn delete_profile(
    app: AppHandle,
    ai_memory: tauri::State<'_, crate::agents::ai_memory::AiMemoryProcess>,
    profile_id: String,
) -> Result<ProfilesState, String> {
    let deleting_active = active_profile_state(&app)
        .map(|profile| profile.id == profile_id)
        .unwrap_or(false);
    let serves_deleted_profile = profile_data_dir_for_id(&app, &profile_id)
        .ok()
        .map(|dir| crate::agents::ai_memory::serves_profile(ai_memory.inner(), &dir))
        .unwrap_or(false);
    let restart_after_failure =
        deleting_active && crate::agents::ai_memory::managed_running(ai_memory.inner());
    // The server can hold the profile's binary or database open, which makes the staging rename
    // fail on Windows. When deletion fails after that, the profile is whole again and the server
    // restarts.
    if deleting_active || serves_deleted_profile {
        crate::agents::ai_memory::stop_managed(ai_memory.inner());
    }

    let delete_app = app.clone();
    let delete_profile_id = profile_id.clone();
    let result = crate::voice_providers::keys::blocking(move || {
        delete_profile_state(&delete_app, &delete_profile_id)
    })
    .await;
    if result.is_err() && restart_after_failure {
        let still_active = active_profile_state(&app)
            .map(|profile| profile.id == profile_id)
            .unwrap_or(false);
        if still_active {
            let _ = crate::agents::ai_memory::start_managed(&app, ai_memory.inner(), None);
        }
    }
    result
}

fn normalize_profile_name(name: Option<&str>) -> String {
    let trimmed = name.unwrap_or_default().trim();
    if trimmed.is_empty() {
        "Untitled profile".to_string()
    } else {
        trimmed.to_string()
    }
}

#[cfg(test)]
mod tests;
