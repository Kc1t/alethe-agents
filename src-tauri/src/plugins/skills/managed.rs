//! Files an Alethe install wrote, tracked by the sidecar so updates and removals touch only them.

use std::fs;
use std::path::{Component, Path, PathBuf};

use serde_json::Value;

use super::{is_link, ALETHE_SIDECAR, SKILL_FILE};

pub(super) fn sidecar_version(dir: &Path) -> Option<u32> {
    let raw = fs::read_to_string(dir.join(ALETHE_SIDECAR)).ok()?;
    let value: Value = serde_json::from_str(&raw).ok()?;
    value
        .get("version")
        .and_then(Value::as_u64)
        .and_then(|version| u32::try_from(version).ok())
}

pub(super) fn sidecar_files(dir: &Path) -> Vec<String> {
    let Ok(raw) = fs::read_to_string(dir.join(ALETHE_SIDECAR)) else {
        return Vec::new();
    };
    let Ok(value) = serde_json::from_str::<Value>(&raw) else {
        return Vec::new();
    };
    value
        .get("files")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::to_string)
        .collect()
}

/// Replaces the file in one step, so an interrupted update never leaves it half written.
pub(super) fn write_managed(target: &Path, content: &str) -> Result<(), String> {
    let name = target
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_default();
    let temp = target.with_file_name(format!(".{name}.alethe-tmp"));
    fs::write(&temp, content).map_err(|error| format!("write_failed:{error}"))?;
    fs::rename(&temp, target).map_err(|error| {
        let _ = fs::remove_file(&temp);
        format!("write_failed:{error}")
    })
}

/// Deletes only the files an Alethe install wrote; user files, other folders and links stay.
pub(super) fn remove_managed(dir: &Path) -> Result<(), String> {
    if is_link(dir) || sidecar_version(dir).is_none() {
        return Ok(());
    }
    let mut files = sidecar_files(dir);
    if files.is_empty() {
        files.push(SKILL_FILE.to_string());
    }
    for relative in files
        .iter()
        .filter_map(|path| bundled_relative_path(path).ok())
    {
        let target = managed_file_target(dir, &relative, false)?;
        if target.is_file() {
            fs::remove_file(&target).map_err(|error| format!("remove_failed:{error}"))?;
            remove_empty_managed_parents(target.parent(), dir);
        }
    }
    fs::remove_file(dir.join(ALETHE_SIDECAR)).map_err(|error| format!("remove_failed:{error}"))?;
    let _ = fs::remove_dir(dir);
    Ok(())
}

pub(super) fn bundled_relative_path(raw: &str) -> Result<PathBuf, String> {
    let path = Path::new(raw);
    if raw.is_empty()
        || path.is_absolute()
        || !path
            .components()
            .all(|component| matches!(component, Component::Normal(_)))
    {
        return Err(format!("invalid_bundled_path:{raw}"));
    }
    Ok(path.to_path_buf())
}

pub(super) fn managed_file_target(
    root: &Path,
    relative: &Path,
    create_parents: bool,
) -> Result<PathBuf, String> {
    let mut parent = root.to_path_buf();
    if let Some(relative_parent) = relative.parent() {
        for component in relative_parent.components() {
            let Component::Normal(segment) = component else {
                return Err(format!("invalid_bundled_path:{}", relative.display()));
            };
            parent.push(segment);
            match fs::symlink_metadata(&parent) {
                Ok(metadata) if metadata.file_type().is_symlink() || !metadata.is_dir() => {
                    return Err(format!("managed_path_conflict:{}", parent.display()));
                }
                Ok(_) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound && create_parents => {
                    fs::create_dir(&parent).map_err(|error| format!("mkdir_failed:{error}"))?;
                }
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                    return Ok(root.join(relative))
                }
                Err(error) => return Err(format!("managed_path_failed:{error}")),
            }
        }
    }
    let target = root.join(relative);
    if let Ok(metadata) = fs::symlink_metadata(&target) {
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            return Err(format!("managed_path_conflict:{}", target.display()));
        }
    }
    Ok(target)
}

pub(super) fn remove_empty_managed_parents(mut parent: Option<&Path>, root: &Path) {
    while let Some(dir) = parent.filter(|dir| *dir != root && dir.starts_with(root)) {
        match fs::remove_dir(dir) {
            Ok(()) => parent = dir.parent(),
            Err(_) => break,
        }
    }
}
