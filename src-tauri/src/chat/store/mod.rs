//! The chat store on disk. `chats.json` lists the conversations and each one's messages live in
//! `chats/<id>.json`, read only when the conversation is opened. A store from before that split
//! (version 1, every message inline) is split on its first load, and the original is kept as
//! `chats.v1.json`.

use serde::de::IgnoredAny;
use serde::Deserialize;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::AppHandle;

use super::valid_id;

mod cleanup;
pub use cleanup::{sweep_old_attachments, ATTACHMENTS_DIR, SCRATCH_DIR};

const STORE_FILE: &str = "chats.json";
const MESSAGES_DIR: &str = "chats";
const V1_BACKUP: &str = "chats.v1.json";
const STORE_VERSION: u64 = 2;

fn error_text(error: impl ToString) -> String {
    error.to_string()
}

fn messages_path(dir: &Path, id: &str) -> Option<PathBuf> {
    valid_id(id).ok()?;
    Some(dir.join(MESSAGES_DIR).join(format!("{id}.json")))
}

fn write_atomic(path: &Path, contents: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(error_text)?;
    }
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, contents).map_err(error_text)?;
    fs::rename(&tmp, path).map_err(error_text)
}

/// Reads a store file. An unreadable one is set aside so the next save cannot erase what is in it.
fn read_valid(path: &Path) -> Result<Option<String>, String> {
    match fs::read_to_string(path) {
        Ok(contents) if serde_json::from_str::<IgnoredAny>(&contents).is_ok() => Ok(Some(contents)),
        Ok(_) => {
            let stamp = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|elapsed| elapsed.as_millis())
                .unwrap_or_default();
            fs::rename(path, path.with_extension(format!("json.corrupt-{stamp}")))
                .map_err(error_text)?;
            Ok(None)
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

fn store_version(contents: &str) -> u64 {
    #[derive(Deserialize)]
    struct Versioned {
        version: Option<u64>,
    }
    serde_json::from_str::<Versioned>(contents)
        .ok()
        .and_then(|store| store.version)
        .unwrap_or(1)
}

fn stored_message_count(path: &Path) -> usize {
    read_valid(path)
        .ok()
        .flatten()
        .and_then(|contents| serde_json::from_str::<Vec<IgnoredAny>>(&contents).ok())
        .map_or(0, |messages| messages.len())
}

/// Moves every conversation's messages to its own file, then replaces the index. The index is
/// written last, so a split that is interrupted runs again from the untouched original. A
/// conversation whose id cannot name a file keeps its messages inline.
fn split_v1(dir: &Path, contents: &str) -> Result<String, String> {
    let mut store: Value = serde_json::from_str(contents).map_err(error_text)?;
    if let Some(conversations) = store.get_mut("conversations").and_then(Value::as_array_mut) {
        for conversation in conversations.iter_mut().filter_map(Value::as_object_mut) {
            let id = conversation.get("id").and_then(Value::as_str).unwrap_or("");
            let Some(path) = messages_path(dir, id) else {
                continue;
            };
            let messages = conversation
                .remove("messages")
                .unwrap_or(Value::Array(Vec::new()));
            let mut count = messages.as_array().map_or(0, Vec::len);
            if count > 0 {
                write_atomic(&path, &messages.to_string())?;
            } else {
                // An older Alethe that rewrote the index left the messages where they were.
                count = stored_message_count(&path);
            }
            conversation.insert("messageCount".into(), count.into());
        }
    }
    if let Some(store) = store.as_object_mut() {
        store.insert("version".into(), STORE_VERSION.into());
    }
    let backup = dir.join(V1_BACKUP);
    if !backup.exists() {
        fs::copy(dir.join(STORE_FILE), backup).map_err(error_text)?;
    }
    let index = store.to_string();
    write_atomic(&dir.join(STORE_FILE), &index)?;
    Ok(index)
}

fn load(dir: &Path, id: Option<&str>) -> Result<Option<String>, String> {
    if let Some(id) = id {
        return messages_path(dir, id).map_or(Ok(None), |path| read_valid(&path));
    }
    match read_valid(&dir.join(STORE_FILE))? {
        Some(contents) if store_version(&contents) < STORE_VERSION => {
            split_v1(dir, &contents).map(Some)
        }
        other => Ok(other),
    }
}

fn save(dir: &Path, contents: Option<String>, id: Option<&str>) -> Result<(), String> {
    if let Some(contents) = &contents {
        serde_json::from_str::<IgnoredAny>(contents).map_err(error_text)?;
    }
    let Some(id) = id else {
        let contents = contents.ok_or("the chat list is missing")?;
        return write_atomic(&dir.join(STORE_FILE), &contents);
    };
    let path = messages_path(dir, id).ok_or("invalid chat id")?;
    let Some(contents) = contents else {
        return delete_conversation(dir, id, &path);
    };
    write_atomic(&path, &contents)
}

/// Deletes a conversation's messages, then its scratch folder and the attachments only it named.
fn delete_conversation(dir: &Path, id: &str, path: &Path) -> Result<(), String> {
    let named = fs::read_to_string(path)
        .map(|messages| cleanup::attachments_named_in(dir, &messages))
        .unwrap_or_default();
    match fs::remove_file(path) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => return Err(error.to_string()),
        _ => {}
    }
    cleanup::forget_conversation(dir, id, &named);
    Ok(())
}

/// The conversation list, or with `id` that conversation's messages.
#[tauri::command(async)]
pub fn chat_store_load(app: AppHandle, id: Option<String>) -> Result<Option<String>, String> {
    load(&crate::system::paths::app_data_dir(&app)?, id.as_deref())
}

/// Saves the conversation list, or with `id` that conversation's messages; no `contents` with an
/// `id` deletes them.
#[tauri::command(async)]
pub fn chat_store_save(
    app: AppHandle,
    contents: Option<String>,
    id: Option<String>,
) -> Result<(), String> {
    save(
        &crate::system::paths::app_data_dir(&app)?,
        contents,
        id.as_deref(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn temp_store() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("alethe-chat-store-{}", nanoid::nanoid!(8)));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn read_json(path: &Path) -> Value {
        serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap()
    }

    #[test]
    fn splits_a_version_1_store_without_losing_messages() {
        let dir = temp_store();
        let original = json!({
            "version": 1,
            "conversations": [
                { "id": "abc_1", "title": "One", "messages": [{ "id": "u1" }, { "id": "a1" }] },
                { "id": "empty", "title": "Two", "messages": [] },
                { "id": "../bad", "title": "Three", "messages": [{ "id": "u3" }] }
            ]
        });
        fs::write(dir.join(STORE_FILE), original.to_string()).unwrap();

        let index: Value = serde_json::from_str(&load(&dir, None).unwrap().unwrap()).unwrap();
        assert_eq!(index["version"], 2);
        assert_eq!(index["conversations"][0]["messageCount"], 2);
        assert!(index["conversations"][0].get("messages").is_none());
        assert_eq!(index["conversations"][1]["messageCount"], 0);
        assert_eq!(index["conversations"][2]["messages"][0]["id"], "u3");
        assert_eq!(
            load(&dir, Some("abc_1")).unwrap().unwrap(),
            json!([{ "id": "u1" }, { "id": "a1" }]).to_string()
        );
        assert_eq!(load(&dir, Some("empty")).unwrap(), None);
        assert_eq!(read_json(&dir.join(V1_BACKUP)), original);
        assert_eq!(read_json(&dir.join(STORE_FILE)), index);
        // The split store loads as it is.
        assert_eq!(load(&dir, None).unwrap().unwrap(), index.to_string());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn keeps_message_files_an_older_version_left_behind() {
        let dir = temp_store();
        save(&dir, Some(json!([{ "id": "u1" }]).to_string()), Some("abc")).unwrap();
        let stale = json!({ "version": 1, "conversations": [{ "id": "abc", "messages": [] }] });
        fs::write(dir.join(STORE_FILE), stale.to_string()).unwrap();

        let index: Value = serde_json::from_str(&load(&dir, None).unwrap().unwrap()).unwrap();
        assert_eq!(index["conversations"][0]["messageCount"], 1);
        assert!(load(&dir, Some("abc")).unwrap().is_some());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn saves_and_deletes_one_conversation_s_messages() {
        let dir = temp_store();
        assert!(save(&dir, Some("[1]".into()), Some("../x")).is_err());
        assert!(save(&dir, Some("not json".into()), Some("abc")).is_err());
        save(&dir, Some("[1]".into()), Some("abc")).unwrap();
        assert_eq!(load(&dir, Some("abc")).unwrap().unwrap(), "[1]");
        save(&dir, None, Some("abc")).unwrap();
        save(&dir, None, Some("abc")).unwrap();
        assert_eq!(load(&dir, Some("abc")).unwrap(), None);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn deleting_a_conversation_removes_its_scratch_and_own_attachments() {
        let dir = temp_store();
        let attachments = dir.join(ATTACHMENTS_DIR);
        fs::create_dir_all(&attachments).unwrap();
        fs::create_dir_all(dir.join(SCRATCH_DIR).join("abc")).unwrap();
        let path = attachments.join("1-a.png");
        fs::write(&path, "x").unwrap();
        let messages = json!([{ "attachments": [{ "path": path.to_string_lossy() }] }]);
        save(&dir, Some(messages.to_string()), Some("abc")).unwrap();
        save(&dir, None, Some("abc")).unwrap();
        assert!(!path.exists());
        assert!(!dir.join(SCRATCH_DIR).join("abc").exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn sets_an_unreadable_store_aside() {
        let dir = temp_store();
        fs::write(dir.join(STORE_FILE), "{ broken").unwrap();
        assert_eq!(load(&dir, None).unwrap(), None);
        assert!(!dir.join(STORE_FILE).exists());
        fs::remove_dir_all(dir).unwrap();
    }
}
