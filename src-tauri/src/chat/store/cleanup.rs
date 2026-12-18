//! What a chat leaves outside the store: its scratch folder (`chat-scratch/<id>/`) and the files
//! pasted or dropped into it (`chat-attachments/<stamp>-<name>`). Both were kept forever.
//!
//! An attachment is deleted only when no chat names it anywhere the store keeps text (the index,
//! each conversation's messages, the version 1 backup). Whenever any of that cannot be read,
//! nothing is deleted.

use serde_json::Value;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};
use tauri::AppHandle;

use super::{MESSAGES_DIR, STORE_FILE, V1_BACKUP};

pub const ATTACHMENTS_DIR: &str = "chat-attachments";
pub const SCRATCH_DIR: &str = "chat-scratch";

/// How old an attachment no chat names must be before the startup sweep deletes it. A file just
/// pasted is named only by a draft that is not saved yet.
const UNREFERENCED_ATTACHMENT_AGE: Duration = Duration::from_secs(30 * 24 * 60 * 60);

/// The attachment file names that `messages` (a conversation's saved messages, as JSON) holds as
/// the end of a path.
pub(super) fn attachments_named_in(dir: &Path, messages: &str) -> Vec<String> {
    attachment_files(dir)
        .into_iter()
        .filter_map(|(_, name)| {
            let ends_a_path = [format!("/{name}\""), format!("\\\\{name}\"")]
                .iter()
                .any(|ending| messages.contains(ending.as_str()));
            ends_a_path.then_some(name)
        })
        .collect()
}

/// After conversation `id` was deleted: removes its scratch folder unless a conversation still
/// works in it (one continued elsewhere keeps the folder), and those of `named` (its attachments)
/// that no chat names any more. Returns how many attachments it removed.
pub(super) fn forget_conversation(dir: &Path, id: &str, named: &[String]) -> usize {
    let scratch = dir.join(SCRATCH_DIR).join(id);
    if scratch.exists() && !scratch_in_use(dir, &scratch) {
        let _ = fs::remove_dir_all(&scratch);
    }
    if named.is_empty() {
        return 0;
    }
    let Some(references) = store_text(dir) else {
        return 0;
    };
    named
        .iter()
        .filter(|name| !references.contains(name.as_str()))
        .filter(|name| fs::remove_file(dir.join(ATTACHMENTS_DIR).join(name)).is_ok())
        .count()
}

/// Startup housekeeping: in every profile, deletes attachments older than
/// `UNREFERENCED_ATTACHMENT_AGE` that no chat names.
pub fn sweep_old_attachments(app: &AppHandle) {
    let Ok(index) = crate::projects::profiles::ensure_profiles_index(app) else {
        return;
    };
    let Ok(dirs) = crate::system::paths::profile_data_dirs(app, &index) else {
        return;
    };
    for dir in dirs {
        sweep_unreferenced_attachments(&dir, SystemTime::now());
    }
}

fn sweep_unreferenced_attachments(dir: &Path, now: SystemTime) -> usize {
    let old: Vec<(PathBuf, String)> = attachment_files(dir)
        .into_iter()
        .filter(|(path, _)| {
            fs::metadata(path)
                .and_then(|metadata| metadata.modified())
                .ok()
                .and_then(|modified| now.duration_since(modified).ok())
                .is_some_and(|age| age >= UNREFERENCED_ATTACHMENT_AGE)
        })
        .collect();
    if old.is_empty() {
        return 0;
    }
    let Some(references) = store_text(dir) else {
        return 0;
    };
    old.into_iter()
        .filter(|(_, name)| !references.contains(name.as_str()))
        .filter(|(path, _)| fs::remove_file(path).is_ok())
        .count()
}

/// Whether a conversation in the list works in `scratch`; also when the list cannot be read.
fn scratch_in_use(dir: &Path, scratch: &Path) -> bool {
    let contents = match fs::read_to_string(dir.join(STORE_FILE)) {
        Ok(contents) => contents,
        Err(error) => return error.kind() != ErrorKind::NotFound,
    };
    let Ok(store) = serde_json::from_str::<Value>(&contents) else {
        return true;
    };
    let Some(conversations) = store.get("conversations").and_then(Value::as_array) else {
        return false;
    };
    conversations.iter().any(|conversation| {
        conversation
            .get("cwd")
            .and_then(Value::as_str)
            .is_some_and(|cwd| Path::new(cwd).starts_with(scratch))
    })
}

fn attachment_files(dir: &Path) -> Vec<(PathBuf, String)> {
    let Ok(entries) = fs::read_dir(dir.join(ATTACHMENTS_DIR)) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_file()))
        .filter_map(|entry| {
            let name = entry.file_name().to_str()?.to_string();
            Some((entry.path(), name))
        })
        .collect()
}

/// Every text in which a chat can name an attachment, joined; `None` if any of it is unreadable.
fn store_text(dir: &Path) -> Option<String> {
    let mut text = String::new();
    for file in [STORE_FILE, V1_BACKUP] {
        match fs::read_to_string(dir.join(file)) {
            Ok(contents) => text.push_str(&contents),
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(_) => return None,
        }
    }
    let entries = match fs::read_dir(dir.join(MESSAGES_DIR)) {
        Ok(entries) => entries,
        Err(error) if error.kind() == ErrorKind::NotFound => return Some(text),
        Err(_) => return None,
    };
    for entry in entries {
        let path = entry.ok()?.path();
        if path.is_file() {
            text.push('\n');
            text.push_str(&fs::read_to_string(path).ok()?);
        }
    }
    Some(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_profile() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("alethe-chat-cleanup-{}", nanoid::nanoid!(8)));
        fs::create_dir_all(dir.join(ATTACHMENTS_DIR)).unwrap();
        fs::create_dir_all(dir.join(MESSAGES_DIR)).unwrap();
        dir
    }

    fn attach(dir: &Path, name: &str) -> String {
        let path = dir.join(ATTACHMENTS_DIR).join(name);
        fs::write(&path, "x").unwrap();
        path.to_string_lossy().into_owned()
    }

    fn messages_with(paths: &[&str]) -> String {
        let attachments: Vec<_> = paths
            .iter()
            .map(|path| serde_json::json!({ "path": path, "name": "a", "size": 1, "image": true }))
            .collect();
        serde_json::json!([{ "role": "user", "attachments": attachments }]).to_string()
    }

    #[test]
    fn deleting_a_chat_removes_its_scratch_and_the_attachments_only_it_names() {
        let dir = temp_profile();
        let own = attach(&dir, "1-own.png");
        let shared = attach(&dir, "2-shared.png");
        attach(&dir, "3-other.png");
        fs::write(
            dir.join(MESSAGES_DIR).join("other.json"),
            messages_with(&[&shared]),
        )
        .unwrap();
        fs::create_dir_all(dir.join(SCRATCH_DIR).join("gone").join("work")).unwrap();
        fs::create_dir_all(dir.join(SCRATCH_DIR).join("kept")).unwrap();

        let named = attachments_named_in(&dir, &messages_with(&[&own, &shared]));
        let mut sorted = named.clone();
        sorted.sort();
        assert_eq!(sorted, ["1-own.png", "2-shared.png"]);
        assert_eq!(forget_conversation(&dir, "gone", &named), 1);

        assert!(!dir.join(ATTACHMENTS_DIR).join("1-own.png").exists());
        assert!(dir.join(ATTACHMENTS_DIR).join("2-shared.png").exists());
        assert!(dir.join(ATTACHMENTS_DIR).join("3-other.png").exists());
        assert!(!dir.join(SCRATCH_DIR).join("gone").exists());
        assert!(dir.join(SCRATCH_DIR).join("kept").exists());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn keeps_a_scratch_folder_another_conversation_works_in() {
        let dir = temp_profile();
        let scratch = dir.join(SCRATCH_DIR).join("source");
        fs::create_dir_all(&scratch).unwrap();
        let index = serde_json::json!({
            "version": 2,
            "conversations": [{ "id": "continued", "cwd": scratch.to_string_lossy() }]
        });
        fs::write(dir.join(STORE_FILE), index.to_string()).unwrap();
        forget_conversation(&dir, "source", &[]);
        assert!(scratch.exists());

        fs::write(dir.join(STORE_FILE), r#"{"version":2,"conversations":[]}"#).unwrap();
        forget_conversation(&dir, "source", &[]);
        assert!(!scratch.exists());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_name_inside_a_longer_name_is_not_named() {
        let dir = temp_profile();
        attach(&dir, "1-a.png");
        let longer = dir.join(ATTACHMENTS_DIR).join("21-a.png");
        let messages = messages_with(&[&longer.to_string_lossy()]);
        assert!(attachments_named_in(&dir, &messages).is_empty());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn the_sweep_removes_only_old_unnamed_attachments() {
        let dir = temp_profile();
        let named = attach(&dir, "1-named.png");
        attach(&dir, "2-unnamed.png");
        fs::write(dir.join(STORE_FILE), r#"{"version":2,"conversations":[]}"#).unwrap();
        fs::write(
            dir.join(MESSAGES_DIR).join("c.json"),
            messages_with(&[&named]),
        )
        .unwrap();

        // Everything is new: nothing is old enough.
        assert_eq!(sweep_unreferenced_attachments(&dir, SystemTime::now()), 0);
        let later = SystemTime::now() + UNREFERENCED_ATTACHMENT_AGE + Duration::from_secs(60);
        assert_eq!(sweep_unreferenced_attachments(&dir, later), 1);
        assert!(dir.join(ATTACHMENTS_DIR).join("1-named.png").exists());
        assert!(!dir.join(ATTACHMENTS_DIR).join("2-unnamed.png").exists());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn nothing_is_removed_when_a_chat_cannot_be_read() {
        let dir = temp_profile();
        attach(&dir, "1-unnamed.png");
        // A folder where a store file should be makes it unreadable.
        fs::create_dir_all(dir.join(STORE_FILE)).unwrap();
        let later = SystemTime::now() + UNREFERENCED_ATTACHMENT_AGE + Duration::from_secs(60);
        assert_eq!(sweep_unreferenced_attachments(&dir, later), 0);
        assert_eq!(
            forget_conversation(&dir, "gone", &["1-unnamed.png".to_string()]),
            0
        );
        assert!(dir.join(ATTACHMENTS_DIR).join("1-unnamed.png").exists());
        let _ = fs::remove_dir_all(dir);
    }
}
