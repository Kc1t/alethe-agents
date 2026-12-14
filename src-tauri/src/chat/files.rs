use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;

const FILE_LIST_LIMIT: usize = 20_000;
const SKIPPED_DIRS: [&str; 10] = [
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    ".next",
    ".venv",
    "__pycache__",
    ".turbo",
    ".cache",
];

fn git_files(root: &Path) -> Option<Vec<String>> {
    let mut command = crate::process::child_env::command("git");
    command
        .args(["ls-files", "-co", "--exclude-standard", "-z"])
        .current_dir(root)
        .stdin(Stdio::null())
        .stderr(Stdio::null());
    crate::git::control::hide_console(&mut command);
    let output = command
        .output()
        .ok()
        .filter(|output| output.status.success())?;
    Some(
        output
            .stdout
            .split(|byte| *byte == 0)
            .filter(|entry| !entry.is_empty())
            .take(FILE_LIST_LIMIT)
            .map(|entry| String::from_utf8_lossy(entry).into_owned())
            .collect(),
    )
}

pub(super) fn walk_files(root: &Path, dir: &Path, depth: usize, files: &mut Vec<String>) {
    if depth > 12 || files.len() >= FILE_LIST_LIMIT {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if files.len() >= FILE_LIST_LIMIT {
            return;
        }
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if kind.is_dir() {
            if !SKIPPED_DIRS.contains(&name.as_str()) {
                walk_files(root, &path, depth + 1, files);
            }
        } else if kind.is_file() {
            if let Ok(relative) = path.strip_prefix(root) {
                files.push(relative.to_string_lossy().replace('\\', "/"));
            }
        }
    }
}

pub fn list_files(root: &Path) -> Vec<String> {
    if let Some(files) = git_files(root) {
        return files;
    }
    let mut files = Vec::new();
    walk_files(root, root, 0, &mut files);
    files
}

#[tauri::command]
pub async fn chat_list_files(cwd: String) -> Result<Vec<String>, String> {
    let root = PathBuf::from(&cwd);
    if !root.is_dir() {
        return Err("folder_not_found".into());
    }
    tokio::task::spawn_blocking(move || list_files(&root))
        .await
        .map_err(|error| error.to_string())
}
