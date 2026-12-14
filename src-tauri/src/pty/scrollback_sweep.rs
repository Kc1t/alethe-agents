//! The boot sweep that deletes scrollback files whose terminal no longer exists, in every profile.

use std::fs;
use std::path::Path;
use tauri::AppHandle;

use crate::system::paths::{projects_file_in, scrollback_dir_in, scrollback_safe_name};

/// Runs on the startup housekeeping thread. Each profile's scrollback folder is checked against
/// that profile's own projects file, so a profile that is not active keeps its terminals' output
/// while its files of deleted terminals still go.
pub fn cleanup_orphan_scrollback(app: &AppHandle) {
    let Ok(index) = crate::projects::profiles::ensure_profiles_index(app) else {
        return;
    };
    let Ok(dirs) = crate::system::paths::profile_data_dirs(app, &index) else {
        return;
    };
    for dir in dirs {
        sweep_scrollback_dir(&scrollback_dir_in(&dir), &projects_file_in(&dir));
    }
}

/// Deletes the `.bin` files in `dir` that no terminal in `projects` names, and leftovers of
/// interrupted writes. Nothing is deleted when the projects file cannot be read or is empty.
fn sweep_scrollback_dir(dir: &Path, projects: &Path) {
    if !dir.is_dir() {
        return;
    }
    let projects_text = fs::read_to_string(projects).unwrap_or_default();
    if projects_text.is_empty() {
        return;
    }
    // A file name folds characters such as `:` to `_`, so the ids are compared folded the same way:
    // `agent-install:claude:1` is stored as `agent-install_claude_1.bin`.
    let known = scrollback_safe_name(&projects_text);
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        // Left by a write interrupted before its rename; the .bin beside it is intact.
        if path.to_string_lossy().ends_with(".bin.tmp") {
            let _ = fs::remove_file(&path);
            continue;
        }
        if path.extension().and_then(|e| e.to_str()) != Some("bin") {
            continue;
        }
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        if !known.contains(stem) {
            let _ = fs::remove_file(&path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::sweep_scrollback_dir;
    use std::fs;
    use std::path::PathBuf;

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("alethe-scrollback-{}", nanoid::nanoid!(8)));
        fs::create_dir_all(dir.join("scrollback")).unwrap();
        dir
    }

    #[test]
    fn files_of_known_terminals_stay_even_with_a_colon_in_the_id() {
        let dir = temp_dir();
        let scrollback = dir.join("scrollback");
        let projects = dir.join("projects.json");
        fs::write(
            &projects,
            r#"{"terminals":[{"id":"abc"},{"id":"router9-install:1789"}]}"#,
        )
        .unwrap();
        for name in [
            "abc.bin",
            "router9-install_1789.bin",
            "gone.bin",
            "abc.bin.tmp",
            "notes.txt",
        ] {
            fs::write(scrollback.join(name), "x").unwrap();
        }
        sweep_scrollback_dir(&scrollback, &projects);
        let mut left: Vec<String> = fs::read_dir(&scrollback)
            .unwrap()
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .collect();
        left.sort();
        assert_eq!(left, ["abc.bin", "notes.txt", "router9-install_1789.bin"]);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn nothing_goes_without_a_projects_file() {
        let dir = temp_dir();
        let scrollback = dir.join("scrollback");
        fs::write(scrollback.join("abc.bin"), "x").unwrap();
        sweep_scrollback_dir(&scrollback, &dir.join("projects.json"));
        fs::write(dir.join("projects.json"), "").unwrap();
        sweep_scrollback_dir(&scrollback, &dir.join("projects.json"));
        assert!(scrollback.join("abc.bin").exists());
        let _ = fs::remove_dir_all(dir);
    }
}
