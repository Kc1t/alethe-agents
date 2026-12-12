use crate::provider_common::run_blocking;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::OnceLock;
use tauri::{AppHandle, Emitter};
use tokio::sync::Mutex as AsyncMutex;

use crate::paths::projects_file_path;
use crate::provider_common::now_ms;

static SAVE_MUTEX: OnceLock<AsyncMutex<()>> = OnceLock::new();

static LAST_WRITE_SEQUENCE: AtomicU64 = AtomicU64::new(0);

const STALE_WRITE_THRESHOLD_MS: i64 = 2000;

fn save_mutex() -> &'static AsyncMutex<()> {
    SAVE_MUTEX.get_or_init(|| AsyncMutex::new(()))
}

fn external_todo_path(content: &str) -> Option<PathBuf> {
    let parsed: Value = serde_json::from_str(content).ok()?;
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

fn merge_external_todos(content: String) -> String {
    let Some(path) = external_todo_path(&content) else {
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
    let Ok(mut parsed) = serde_json::from_str::<Value>(&content) else {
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

fn save_external_todos(content: &str) -> Result<(), String> {
    let Some(path) = external_todo_path(content) else {
        return Ok(());
    };
    let Some(parent) = path.parent() else {
        return Ok(());
    };
    fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    let parsed: Value = serde_json::from_str(content).map_err(|error| error.to_string())?;
    let external = serde_json::json!({
        "version": 1,
        "todos": parsed.get("todos").cloned().unwrap_or_else(|| Value::Array(Vec::new())),
    });
    let json = serde_json::to_string_pretty(&external).map_err(|error| error.to_string())?;
    write_if_changed(&path, json.as_bytes(), &path.with_extension("jsonc.tmp")).map(|_| ())
}

#[tauri::command]
pub fn load_projects(app: AppHandle) -> Result<Option<String>, String> {
    let path = projects_file_path(&app)?;
    if !path.exists() {
        return Ok(None);
    }
    let content = fs::read_to_string(&path).map_err(|error| error.to_string())?;
    let profile_id = crate::profiles::ensure_profiles_index(&app)?.active_profile_id;
    let migrated = crate::spotify::migrate_client_secret_content(
        &content,
        &profile_id,
        &crate::secure_store::OsSecretStore,
    )?;
    if migrated != content {
        let temporary = path.with_extension("json.tmp");
        fs::write(&temporary, &migrated).map_err(|error| error.to_string())?;
        fs::rename(&temporary, &path).map_err(|error| error.to_string())?;
    }
    Ok(Some(merge_external_todos(migrated)))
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
    let profile_id = crate::profiles::ensure_profiles_index(&app)?.active_profile_id;
    let content = crate::spotify::migrate_client_secret_content(
        &content,
        &profile_id,
        &crate::secure_store::OsSecretStore,
    )?;
    // Slow disks (network, AV scan) must not block the async runtime.
    let changed = run_blocking("save_projects", move || -> Result<bool, String> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let changed =
            write_if_changed(&path, content.as_bytes(), &path.with_extension("json.tmp"))?;
        save_external_todos(&content)?;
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

        let mut cmd = crate::git_control::git_process(
            &target_dir,
            &[
                "clone",
                "--depth",
                "1",
                normalized.as_str(),
                target_dir.as_str(),
            ],
        );
        crate::git_control::hide_console(&mut cmd);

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

        let _ = crate::graphify::graphify_opencode_config_write_inner(target_dir.clone(), None);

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
        })
        .to_string();
        save_external_todos(&content).unwrap();

        let without_todos = serde_json::json!({
            "preferences": { "todoStoragePath": dir.to_str().unwrap() },
            "todos": [],
        })
        .to_string();
        let merged: Value = serde_json::from_str(&merge_external_todos(without_todos)).unwrap();
        assert_eq!(merged["todos"][0]["id"], "t1");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn merge_without_external_path_returns_content_unchanged() {
        let content = r#"{"preferences":{"todoStoragePath":"  "},"todos":[]}"#.to_string();
        assert_eq!(merge_external_todos(content.clone()), content);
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
