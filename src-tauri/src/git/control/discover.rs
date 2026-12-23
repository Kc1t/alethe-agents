use super::process::{frontend_path, repository_root, resolve_input_directory};
use crate::agents::provider_common::run_blocking;
use serde::Serialize;
use std::path::{Path, PathBuf};

const MAX_DEPTH: usize = 3;
const MAX_REPOSITORIES: usize = 40;
const SKIPPED_DIRS: &[&str] = &[
    "node_modules",
    "target",
    "dist",
    "build",
    "out",
    "vendor",
    "venv",
    "__pycache__",
    "Pods",
    "bin",
    "obj",
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredRepository {
    root: String,
    name: String,
    relative: String,
}

fn skipped(name: &str) -> bool {
    name.starts_with('.') || SKIPPED_DIRS.contains(&name)
}

fn walk(dir: &Path, depth: usize, found: &mut Vec<PathBuf>) {
    if depth > MAX_DEPTH || found.len() >= MAX_REPOSITORIES {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let mut children: Vec<PathBuf> = entries
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter(|entry| !skipped(&entry.file_name().to_string_lossy()))
        .map(|entry| entry.path())
        .collect();
    children.sort();
    for child in children {
        if found.len() >= MAX_REPOSITORIES {
            return;
        }
        if child.join(".git").exists() {
            found.push(child.clone());
        }
        walk(&child, depth + 1, found);
    }
}

pub(super) fn discover_repositories_inner(
    path: String,
) -> Result<Vec<DiscoveredRepository>, String> {
    let base = resolve_input_directory(&path)?;
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Ok(root) = repository_root(&path) {
        roots.push(root);
    }
    let mut nested = Vec::new();
    walk(&base, 1, &mut nested);
    for root in nested {
        let root = root.canonicalize().unwrap_or(root);
        if !roots.contains(&root) {
            roots.push(root);
        }
    }
    Ok(roots
        .into_iter()
        .map(|root| {
            let relative = root
                .strip_prefix(&base)
                .map(|rest| frontend_path(rest).replace('\\', "/"))
                .unwrap_or_default();
            DiscoveredRepository {
                name: root
                    .file_name()
                    .map(|name| name.to_string_lossy().into_owned())
                    .unwrap_or_else(|| frontend_path(&root)),
                root: frontend_path(&root),
                relative,
            }
        })
        .collect())
}

#[tauri::command]
pub async fn git_discover_repositories(path: String) -> Result<Vec<DiscoveredRepository>, String> {
    run_blocking("git_discover_repositories", move || {
        discover_repositories_inner(path)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_nested_repositories_and_skips_dependency_folders() {
        let base = std::env::temp_dir().join(format!("alethe-discover-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        for dir in [
            "app/.git",
            "libs/core/.git",
            "node_modules/dep/.git",
            ".cache/x/.git",
        ] {
            std::fs::create_dir_all(base.join(dir)).unwrap();
        }
        let found = discover_repositories_inner(base.to_string_lossy().into_owned()).unwrap();
        let mut relative: Vec<&str> = found.iter().map(|repo| repo.relative.as_str()).collect();
        relative.sort();
        assert_eq!(relative, vec!["app", "libs/core"]);
        std::fs::remove_dir_all(&base).unwrap();
    }
}
