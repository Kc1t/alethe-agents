use super::*;

#[test]
fn an_unchanged_file_is_not_written_again() {
    let dir = std::env::temp_dir().join(format!("alethe-projects-write-{}", now_ms()));
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join("projects.json");
    let temporary = dir.join("projects.json.tmp");
    assert!(write_if_changed(&path, b"{\"a\":1}", &temporary).unwrap());
    assert!(!write_if_changed(&path, b"{\"a\":1}", &temporary).unwrap());
    assert!(write_if_changed(&path, b"{\"a\":2}", &temporary).unwrap());
    assert_eq!(fs::read(&path).unwrap(), b"{\"a\":2}");
    assert!(!temporary.exists());
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn corrupt_backup_sits_next_to_the_projects_file() {
    let path = PathBuf::from("data").join("projects.json");
    assert_eq!(
        corrupt_backup_path(&path, 42),
        PathBuf::from("data").join("projects.corrupt-42.json")
    );
}

use crate::system::secure_store::{SecretKind, SecureStoreError};
use std::collections::HashMap;
use std::sync::Mutex;

#[derive(Default)]
struct MemoryStore(Mutex<HashMap<(String, SecretKind), String>>);

impl SecretStore for MemoryStore {
    fn get(&self, profile: &str, kind: SecretKind) -> Result<Option<String>, SecureStoreError> {
        let values = self.0.lock().unwrap();
        Ok(values.get(&(profile.to_string(), kind)).cloned())
    }

    fn set(&self, profile: &str, kind: SecretKind, value: &str) -> Result<(), SecureStoreError> {
        let mut values = self.0.lock().unwrap();
        values.insert((profile.to_string(), kind), value.to_string());
        Ok(())
    }

    fn delete(&self, profile: &str, kind: SecretKind) -> Result<(), SecureStoreError> {
        self.0.lock().unwrap().remove(&(profile.to_string(), kind));
        Ok(())
    }
}

fn temp_dir(label: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("alethe-projects-{label}-{}", nanoid::nanoid!(8)));
    fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn normalizes_github_shorthands() {
    assert_eq!(
        normalize_github_url(" owner/repo "),
        "https://github.com/owner/repo"
    );
    assert_eq!(
        normalize_github_url("github.com/owner/repo"),
        "https://github.com/owner/repo"
    );
    assert_eq!(
        normalize_github_url("git@github.com:o/r.git"),
        "git@github.com:o/r.git"
    );
    assert_eq!(
        normalize_github_url("https://gitlab.com/o/r"),
        "https://gitlab.com/o/r"
    );
    assert_eq!(normalize_github_url("not a url"), "not a url");
}

#[test]
fn folder_name_strips_git_suffix_and_sanitizes() {
    assert_eq!(
        repo_folder_name("https://github.com/o/my-repo.git"),
        "my-repo"
    );
    assert_eq!(repo_folder_name("git@github.com:o/r.git"), "r");
    assert_eq!(repo_folder_name("https://github.com/o/a b/"), "a_b");
    assert_eq!(repo_folder_name(".git"), "repo");
}

#[test]
fn clone_target_appends_folder_unless_already_named() {
    let base = std::env::temp_dir();
    let joined = resolve_clone_target(base.to_str().unwrap(), "https://github.com/o/r").unwrap();
    assert_eq!(PathBuf::from(joined), base.join("r"));
    let named = base.join("r");
    let same = resolve_clone_target(named.to_str().unwrap(), "https://github.com/o/r").unwrap();
    assert_eq!(PathBuf::from(same), named);
}

#[test]
fn external_todos_round_trip() {
    let dir = temp_dir("todos");
    let content = serde_json::json!({
        "preferences": { "todoStoragePath": dir.to_str().unwrap() },
        "todos": [{ "id": "t1" }],
    });
    save_external_todos(&content).unwrap();

    let without_todos = serde_json::json!({
        "preferences": { "todoStoragePath": dir.to_str().unwrap() },
        "todos": [],
    });
    let merged: Value = serde_json::from_str(&merge_external_todos(
        without_todos.to_string(),
        without_todos,
    ))
    .unwrap();
    assert_eq!(merged["todos"][0]["id"], "t1");
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn merge_without_external_path_returns_content_unchanged() {
    let content = r#"{"preferences":{"todoStoragePath":"  "},"todos":[]}"#.to_string();
    let parsed: Value = serde_json::from_str(&content).unwrap();
    assert_eq!(merge_external_todos(content.clone(), parsed), content);
}

#[test]
fn loading_returns_the_file_as_is_when_nothing_migrates() {
    let dir = temp_dir("load");
    let path = dir.join("projects.json");
    let content = "{\n  \"projects\": [],  \"preferences\": {}\n}";
    fs::write(&path, content).unwrap();
    let store = MemoryStore::default();
    let loaded = load_projects_from(&path, "profile-a", &store).unwrap();
    assert_eq!(loaded.as_deref(), Some(content));
    assert_eq!(fs::read_to_string(&path).unwrap(), content);
    assert_eq!(
        load_projects_from(&dir.join("none.json"), "p", &store),
        Ok(None)
    );
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn loading_moves_a_plaintext_spotify_secret_out_and_merges_todos_once() {
    let dir = temp_dir("load-migrate");
    let path = dir.join("projects.json");
    save_external_todos(&serde_json::json!({
        "preferences": { "todoStoragePath": dir.to_str().unwrap() },
        "todos": [{ "id": "external" }],
    }))
    .unwrap();
    let content = serde_json::json!({
        "preferences": {
            "todoStoragePath": dir.to_str().unwrap(),
            "spotifyClientSecret": "plain-secret",
        },
        "todos": [],
    })
    .to_string();
    fs::write(&path, &content).unwrap();
    let store = MemoryStore::default();
    let loaded = load_projects_from(&path, "profile-a", &store)
        .unwrap()
        .unwrap();
    let loaded: Value = serde_json::from_str(&loaded).unwrap();
    assert_eq!(loaded["todos"][0]["id"], "external");
    assert!(loaded["preferences"].get("spotifyClientSecret").is_none());
    assert!(!fs::read_to_string(&path).unwrap().contains("plain-secret"));
    assert_eq!(
        store
            .get("profile-a", SecretKind::SpotifyClientSecret)
            .unwrap()
            .as_deref(),
        Some("plain-secret")
    );
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn loading_an_invalid_file_reports_it() {
    let dir = temp_dir("load-invalid");
    let path = dir.join("projects.json");
    fs::write(&path, "{not json").unwrap();
    let store = MemoryStore::default();
    assert_eq!(
        load_projects_from(&path, "p", &store),
        Err(INVALID_PROJECTS_FILE.to_string())
    );
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn context_files_keep_existing_guides() {
    let dir = temp_dir("context");
    fs::write(dir.join("CLAUDE.md"), "own guide").unwrap();
    generate_repo_context_files(dir.to_str().unwrap()).unwrap();
    assert_eq!(
        fs::read_to_string(dir.join("CLAUDE.md")).unwrap(),
        "own guide"
    );
    assert!(dir.join("AGENTS.md").exists());
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn context_files_truncate_multibyte_readme_without_panicking() {
    let dir = temp_dir("readme");
    fs::write(dir.join("README.md"), "é".repeat(2000)).unwrap();
    generate_repo_context_files(dir.to_str().unwrap()).unwrap();
    let written = fs::read_to_string(dir.join("AGENTS.md")).unwrap();
    assert!(written.contains(&format!("{}...", "é".repeat(1500))));
    let _ = fs::remove_dir_all(dir);
}
