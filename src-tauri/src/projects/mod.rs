pub(crate) mod backup;
pub(crate) mod cloud_sync;
pub(crate) mod contract_check;
pub(crate) mod detector;
pub(crate) mod graphify;
pub(crate) mod planning;
pub(crate) mod planning_gate;
pub(crate) mod profiles;

use crate::agents::provider_common::run_blocking;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::OnceLock;
use tauri::{AppHandle, Emitter};
use tokio::sync::Mutex as AsyncMutex;

use crate::agents::provider_common::now_ms;
use crate::system::paths::projects_file_path;
use crate::system::secure_store::{OsSecretStore, SecretStore};

static SAVE_MUTEX: OnceLock<AsyncMutex<()>> = OnceLock::new();

static LAST_WRITE_SEQUENCE: AtomicU64 = AtomicU64::new(0);

const STALE_WRITE_THRESHOLD_MS: i64 = 2000;

const INVALID_PROJECTS_FILE: &str = "invalid_projects_file";

fn save_mutex() -> &'static AsyncMutex<()> {
    SAVE_MUTEX.get_or_init(|| AsyncMutex::new(()))
}

fn external_todo_path(parsed: &Value) -> Option<PathBuf> {
    let directory = parsed
        .get("preferences")?
        .get("todoStoragePath")?
        .as_str()?
        .trim();
    if directory.is_empty() {
        return None;
    }
    Some(PathBuf::from(directory).join("todos.jsonc"))
}

/// Puts the external todo list into the projects file. `parsed` is `content` already parsed, so
/// the file is read once; without external todos `content` comes back as is.
fn merge_external_todos(content: String, mut parsed: Value) -> String {
    let Some(path) = external_todo_path(&parsed) else {
        return content;
    };
    let Ok(external) = fs::read_to_string(path) else {
        return content;
    };
    let Ok(external_json) = serde_json::from_str::<Value>(&external) else {
        return content;
    };
    let Some(todos) = external_json.get("todos").filter(|value| value.is_array()) else {
        return content;
    };
    parsed["todos"] = todos.clone();
    serde_json::to_string(&parsed).unwrap_or(content)
}

/// Writes through a temporary file, unless the file already holds exactly these bytes. Every save
/// of an unchanged state used to rewrite the file, and on Windows each write is scanned again.
fn write_if_changed(path: &Path, bytes: &[u8], temporary: &Path) -> Result<bool, String> {
    if fs::read(path).is_ok_and(|current| current == bytes) {
        return Ok(false);
    }
    fs::write(temporary, bytes).map_err(|error| error.to_string())?;
    fs::rename(temporary, path).map_err(|error| error.to_string())?;
    Ok(true)
}

fn save_external_todos(parsed: &Value) -> Result<(), String> {
    let Some(path) = external_todo_path(parsed) else {
        return Ok(());
    };
    let Some(parent) = path.parent() else {
        return Ok(());
    };
    fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    let external = serde_json::json!({
        "version": 1,
        "todos": parsed.get("todos").cloned().unwrap_or_else(|| Value::Array(Vec::new())),
    });
    let json = serde_json::to_string_pretty(&external).map_err(|error| error.to_string())?;
    write_if_changed(&path, json.as_bytes(), &path.with_extension("jsonc.tmp")).map(|_| ())
}

/// `projects.json` parsed once, with a legacy plaintext Spotify secret moved out of it.
struct ParsedProjects {
    /// The text to store: the input as is, or rewritten when the migration changed it.
    content: String,
    parsed: Value,
    migrated: bool,
}

fn parse_and_migrate(
    content: String,
    profile_id: &str,
    store: &impl SecretStore,
) -> Result<ParsedProjects, String> {
    let mut parsed: Value =
        serde_json::from_str(&content).map_err(|_| INVALID_PROJECTS_FILE.to_string())?;
    if !crate::integrations::spotify::migrate_client_secret_value(&mut parsed, profile_id, store)? {
        return Ok(ParsedProjects {
            content,
            parsed,
            migrated: false,
        });
    }
    let content =
        serde_json::to_string_pretty(&parsed).map_err(|_| INVALID_PROJECTS_FILE.to_string())?;
    Ok(ParsedProjects {
        content,
        parsed,
        migrated: true,
    })
}

fn load_projects_from(
    path: &Path,
    profile_id: &str,
    store: &impl SecretStore,
) -> Result<Option<String>, String> {
    if !path.exists() {
        return Ok(None);
    }
    let content = fs::read_to_string(path).map_err(|error| error.to_string())?;
    let projects = parse_and_migrate(content, profile_id, store)?;
    if projects.migrated {
        let temporary = path.with_extension("json.tmp");
        fs::write(&temporary, &projects.content).map_err(|error| error.to_string())?;
        fs::rename(&temporary, path).map_err(|error| error.to_string())?;
    }
    Ok(Some(merge_external_todos(
        projects.content,
        projects.parsed,
    )))
}

/// Runs off the main thread: the read, the parse and a keychain call used to hold up the
/// window's first paint.
#[tauri::command]
pub async fn load_projects(app: AppHandle) -> Result<Option<String>, String> {
    let path = projects_file_path(&app)?;
    let profile_id = crate::system::paths::active_profile_id(&app)?;
    run_blocking("load_projects", move || {
        load_projects_from(&path, &profile_id, &OsSecretStore)
    })
    .await
}

fn corrupt_backup_path(path: &std::path::Path, stamp_ms: u64) -> PathBuf {
    path.with_file_name(format!("projects.corrupt-{stamp_ms}.json"))
}

#[tauri::command]
pub fn backup_corrupt_projects(app: AppHandle) -> Result<Option<String>, String> {
    let path = projects_file_path(&app)?;
    if !path.exists() {
        return Ok(None);
    }
    let backup = corrupt_backup_path(&path, now_ms());
    fs::copy(&path, &backup).map_err(|error| error.to_string())?;
    Ok(Some(backup.to_string_lossy().into_owned()))
}

///

pub const PROJECTS_SAVED_EVENT: &str = "projects://saved";

#[tauri::command]
pub async fn save_projects(app: AppHandle, content: String, sequence: u64) -> Result<(), String> {
    let _guard = save_mutex().lock().await;

    let rust_now = now_ms();
    let last = LAST_WRITE_SEQUENCE.load(Ordering::SeqCst);

    if sequence <= last {
        let delay_ms = rust_now as i64 - sequence as i64;
        if delay_ms > STALE_WRITE_THRESHOLD_MS {
            return Ok(());
        }

        eprintln!(
            "[projects] warning: sequence {sequence} <= last {last}, but within the \
             {STALE_WRITE_THRESHOLD_MS}ms threshold (possible clock skew) — writing anyway."
        );
    }

    let path = projects_file_path(&app)?;
    let profile_id = crate::system::paths::active_profile_id(&app)?;
    // Slow disks (network, AV scan) and the keychain must not block the async runtime.
    let changed = run_blocking("save_projects", move || -> Result<bool, String> {
        let projects = parse_and_migrate(content, &profile_id, &OsSecretStore)?;
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let changed = write_if_changed(
            &path,
            projects.content.as_bytes(),
            &path.with_extension("json.tmp"),
        )?;
        save_external_todos(&projects.parsed)?;
        Ok(changed)
    })
    .await?;

    LAST_WRITE_SEQUENCE.store(sequence, Ordering::SeqCst);
    // A detached orchestration board only reads projects.json; this is its cue to read it again.
    if changed {
        let _ = app.emit(PROJECTS_SAVED_EVENT, ());
    }
    Ok(())
}

fn repo_folder_name(normalized_url: &str) -> String {
    let name = normalized_url
        .trim_end_matches('/')
        .rsplit(['/', ':'])
        .next()
        .unwrap_or("repo")
        .trim_end_matches(".git");
    let sanitized: String = name
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '-' || c == '_' || c == '.' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if sanitized.is_empty() {
        "repo".to_string()
    } else {
        sanitized
    }
}

fn resolve_clone_target(requested: &str, normalized_url: &str) -> Result<String, String> {
    let folder = repo_folder_name(normalized_url);
    let trimmed = requested.trim();
    let base = if trimmed.is_empty() {
        dirs_next::home_dir()
            .ok_or_else(|| "Could not locate the user home folder".to_string())?
            .join("Alethe")
    } else {
        std::path::PathBuf::from(trimmed)
    };
    let target = if base.file_name().and_then(|n| n.to_str()) == Some(folder.as_str()) {
        base
    } else {
        base.join(&folder)
    };
    Ok(target.to_string_lossy().to_string())
}

fn normalize_github_url(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.starts_with("http://")
        || trimmed.starts_with("https://")
        || trimmed.starts_with("git@")
    {
        trimmed.to_string()
    } else if trimmed.starts_with("github.com/") {
        format!("https://{trimmed}")
    } else if trimmed.contains('/') && !trimmed.contains(' ') {
        format!("https://github.com/{trimmed}")
    } else {
        trimmed.to_string()
    }
}

#[tauri::command]
pub async fn clone_github_repo(url: String, target_dir: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        let normalized = normalize_github_url(&url);
        let target_dir = resolve_clone_target(&target_dir, &normalized)?;
        let target_path = std::path::PathBuf::from(&target_dir);

        if let Some(parent) = target_path.parent() {
            let _ = fs::create_dir_all(parent);
        }

        let mut cmd = crate::git::control::git_process(
            &target_dir,
            &[
                "clone",
                "--depth",
                "1",
                normalized.as_str(),
                target_dir.as_str(),
            ],
        );
        crate::git::control::hide_console(&mut cmd);

        let output = cmd
            .output()
            .map_err(|e| format!("Falha ao executar git clone: {e}"))?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(format!(
                "Erro ao clonar repositório ({normalized}): {stderr}"
            ));
        }

        // Generate context briefing files for AI agents
        let _ = generate_repo_context_files(&target_dir);

        let _ = crate::projects::graphify::graphify_opencode_config_write_inner(
            target_dir.clone(),
            None,
        );

        Ok(target_dir)
    })
    .await
    .map_err(|e| format!("Erro de concorrência na task de clone: {e}"))?
}

fn generate_repo_context_files(project_dir: &str) -> Result<(), String> {
    let path = std::path::PathBuf::from(project_dir);
    if !path.exists() {
        return Ok(());
    }

    let readme_content = ["README.md", "README.txt", "readme.md", "README"]
        .iter()
        .find_map(|f| fs::read_to_string(path.join(f)).ok())
        .unwrap_or_else(|| "Nenhum README encontrado.".to_string());

    let mut tech_stack = Vec::new();
    if path.join("package.json").exists() {
        tech_stack.push("Node.js / JavaScript / TypeScript");
    }
    if path.join("Cargo.toml").exists() {
        tech_stack.push("Rust");
    }
    if path.join("pyproject.toml").exists() || path.join("requirements.txt").exists() {
        tech_stack.push("Python");
    }
    if path.join("go.mod").exists() {
        tech_stack.push("Go");
    }

    let stack_str = if tech_stack.is_empty() {
        "Não especificada".to_string()
    } else {
        tech_stack.join(", ")
    };

    // Cut at a char boundary: slicing bytes panics inside a multi-byte character.
    let truncated_readme = match readme_content.char_indices().nth(1500) {
        Some((cut, _)) => format!("{}...", &readme_content[..cut]),
        None => readme_content,
    };

    let context_markdown = format!(
        "# Contexto Inicial do Projeto (Alethe AI Briefing)\n\n\
        > Este repositório foi clonado via Alethe. O briefing abaixo descreve a aplicação para orientar sua assistência.\n\n\
        ## Tecnologias Detectadas\n- {stack_str}\n\n\
        ## Resumo do Repositório (README)\n```markdown\n{truncated_readme}\n```\n\n\
        ## Instrução Importante para o Agente\n\
        Ao iniciar a conversa com o usuário neste repositório, faça um resumo executivo direto de 2 a 3 frases explicando o propósito deste projeto.\n"
    );

    // Never overwrite the repository's own agent guides.
    for name in ["AGENTS.md", "CLAUDE.md"] {
        let file = path.join(name);
        if !file.exists() {
            let _ = fs::write(file, &context_markdown);
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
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

        fn set(
            &self,
            profile: &str,
            kind: SecretKind,
            value: &str,
        ) -> Result<(), SecureStoreError> {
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
        let dir =
            std::env::temp_dir().join(format!("alethe-projects-{label}-{}", nanoid::nanoid!(8)));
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
        let joined =
            resolve_clone_target(base.to_str().unwrap(), "https://github.com/o/r").unwrap();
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
}
