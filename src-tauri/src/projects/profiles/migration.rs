use super::*;

pub fn discover_profiles(root: &Path) -> Result<Option<ProfilesIndex>, String> {
    let profiles_root = profiles_root_dir(root);
    if !profiles_root.is_dir() {
        return Ok(None);
    }

    let mut profiles = Vec::new();
    for entry in fs::read_dir(&profiles_root).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let id = entry.file_name().to_string_lossy().to_string();
        let metadata = entry.metadata().map_err(|error| error.to_string())?;
        let created_at_ms = metadata
            .created()
            .ok()
            .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|duration| duration.as_millis() as u64)
            .unwrap_or_else(now_ms);
        let last_used_at_ms = metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|duration| duration.as_millis() as u64)
            .unwrap_or(created_at_ms);
        profiles.push(ProfileMeta {
            id: id.clone(),
            name: if id == DEFAULT_PROFILE_ID {
                "Default".to_string()
            } else {
                id.replace('-', " ")
            },
            created_at_ms,
            last_used_at_ms,
        });
    }

    if profiles.is_empty() {
        return Ok(None);
    }

    profiles.sort_by(|a, b| a.id.cmp(&b.id));
    let active_profile_id = if profiles
        .iter()
        .any(|profile| profile.id == DEFAULT_PROFILE_ID)
    {
        DEFAULT_PROFILE_ID.to_string()
    } else {
        profiles[0].id.clone()
    };
    Ok(Some(ProfilesIndex {
        version: 1,
        active_profile_id,
        profiles,
    }))
}

pub(super) fn legacy_payload_exists(root: &Path) -> bool {
    root.join("projects.json").exists()
        || root.join("scrollback").exists()
        || root.join("spawn.log").exists()
        || root.join("spotify_tokens.json").exists()
}

fn copy_dir_missing(src: &Path, dst: &Path) -> Result<(), String> {
    if !src.is_dir() {
        return Ok(());
    }
    fs::create_dir_all(dst).map_err(|error| error.to_string())?;
    for entry in fs::read_dir(src).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let src_path = entry.path();
        let dst_path = dst.join(entry.file_name());
        if src_path.is_dir() {
            copy_dir_missing(&src_path, &dst_path)?;
        } else if !dst_path.exists() {
            fs::copy(&src_path, &dst_path).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

pub(super) fn move_entry_into_profile(src: &Path, dst: &Path) -> Result<(), String> {
    if !src.exists() {
        return Ok(());
    }
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    if src.is_dir() {
        copy_dir_missing(src, dst)?;
        fs::remove_dir_all(src).map_err(|error| error.to_string())?;
    } else if !dst.exists() {
        fs::copy(src, dst).map_err(|error| error.to_string())?;
        fs::remove_file(src).map_err(|error| error.to_string())?;
    } else {
        fs::remove_file(src).map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub(super) fn migrate_legacy_root(root: &Path) -> Result<(), String> {
    let default_dir = profile_dir(root, DEFAULT_PROFILE_ID);
    fs::create_dir_all(&default_dir).map_err(|error| error.to_string())?;
    for entry in fs::read_dir(root).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let name = entry.file_name();
        let name_str = name.to_string_lossy().into_owned();

        if name_str == PROFILES_REGISTRY_FILE
            || name_str == PROFILES_DIR_NAME
            || name_str == WEBVIEW_CACHE_DIR
        {
            continue;
        }

        if let Err(error) = move_entry_into_profile(&entry.path(), &default_dir.join(name)) {
            eprintln!("profiles: skipping legacy entry {name_str}: {error}");
        }
    }
    Ok(())
}
