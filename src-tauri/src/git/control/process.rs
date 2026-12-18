//! Running git: the index/admin lock retry, safe.directory for WSL shares, and resolving the
//! repository root from a user-typed path.

use super::hide_console;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::thread::sleep;
use std::time::Duration;

pub(super) const INDEX_LOCK_RETRY_DELAYS_MS: [u64; 3] = [200, 400, 800];

pub(super) fn git_admin_dir(dir: &Path) -> Option<PathBuf> {
    let dot_git = dir.join(".git");
    if dot_git.is_dir() {
        return Some(dot_git);
    }
    if dot_git.is_file() {
        let content = std::fs::read_to_string(&dot_git).ok()?;
        let gitdir = content
            .lines()
            .find_map(|line| line.trim().strip_prefix("gitdir:"))?;
        return Some(PathBuf::from(gitdir.trim()));
    }
    None
}

pub(super) fn admin_lock_reason(dir: &Path) -> Option<String> {
    let locked_file = git_admin_dir(dir)?.join("locked");
    if !locked_file.is_file() {
        return None;
    }
    let reason = std::fs::read_to_string(&locked_file).unwrap_or_default();
    let trimmed = reason.trim();
    Some(if trimmed.is_empty() {
        "no reason given".to_string()
    } else {
        trimmed.to_string()
    })
}

pub(super) fn index_lock_present(dir: &Path) -> bool {
    git_admin_dir(dir)
        .map(|admin_dir| admin_dir.join("index.lock").is_file())
        .unwrap_or(false)
}

pub(crate) fn admin_locked_error(reason: &str) -> String {
    format!("admin_locked:{reason}")
}

///

pub(crate) fn with_lock_awareness<T>(
    lock_target: &Path,
    mut run: impl FnMut() -> Result<T, String>,
) -> Result<T, String> {
    if let Some(reason) = admin_lock_reason(lock_target) {
        return Err(admin_locked_error(&reason));
    }
    let mut attempt = 0;
    loop {
        match run() {
            Ok(value) => return Ok(value),
            Err(error) => {
                if let Some(reason) = admin_lock_reason(lock_target) {
                    return Err(admin_locked_error(&reason));
                }
                if attempt >= INDEX_LOCK_RETRY_DELAYS_MS.len() || !index_lock_present(lock_target) {
                    return Err(error);
                }
                sleep(Duration::from_millis(INDEX_LOCK_RETRY_DELAYS_MS[attempt]));
                attempt += 1;
            }
        }
    }
}

pub(super) fn safe_directory_value(cwd: &str) -> Option<String> {
    safe_directory_value_in(cwd, |candidate| Path::new(candidate).join(".git").exists())
}

pub(super) fn safe_directory_value_in(
    cwd: &str,
    is_worktree_root: impl Fn(&str) -> bool,
) -> Option<String> {
    // Callers canonicalize, which on Windows yields the extended-length `\\?\UNC\…` spelling.
    let cleaned = crate::system::filesystem::strip_extended_prefix(cwd.trim());
    crate::system::wsl::wsl_target(&cleaned)?;
    let normalized = cleaned.replace('\\', "/");
    let segments: Vec<&str> = normalized
        .split('/')
        .filter(|segment| !segment.is_empty())
        .collect();

    let root = (2..=segments.len())
        .rev()
        .map(|depth| &segments[..depth])
        .find(|prefix| is_worktree_root(&format!(r"\\{}", prefix.join(r"\"))))
        .unwrap_or(&segments);
    // Git spells a UNC path as `%(prefix)//` followed by the forward-slash path.
    Some(format!("%(prefix)///{}", root.join("/")))
}

pub(super) fn git_argv(cwd: &str, args: &[&str]) -> Vec<String> {
    let mut argv = Vec::with_capacity(args.len() + 2);
    if let Some(value) = safe_directory_value(cwd) {
        argv.push("-c".to_string());
        argv.push(format!("safe.directory={value}"));
    }
    argv.extend(args.iter().map(|arg| (*arg).to_string()));
    argv
}

pub(crate) fn git_process(cwd: &str, args: &[&str]) -> Command {
    let mut command = crate::process::child_env::command("git");
    command.args(git_argv(cwd, args));
    command
}

pub(crate) fn git_command(cwd: &Path, args: &[&str]) -> Result<Output, String> {
    let mut command = git_process(&cwd.to_string_lossy(), args);
    command.current_dir(cwd);
    hide_console(&mut command);
    command.output().map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            "git_not_found".to_string()
        } else {
            format!("git_exec_failed:{error}")
        }
    })
}

pub(super) fn push_if_dir(candidates: &mut Vec<PathBuf>, path: PathBuf) {
    if path.is_dir() && !candidates.iter().any(|candidate| candidate == &path) {
        candidates.push(path);
    }
}

pub(super) fn drive_roots() -> Vec<PathBuf> {
    ('A'..='Z')
        .map(|letter| PathBuf::from(format!("{letter}:\\")))
        .filter(|path| path.is_dir())
        .collect()
}

pub(super) fn resolve_input_directory(path: &str) -> Result<PathBuf, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("directory_not_found".to_string());
    }

    let expanded = if trimmed == "~" {
        dirs_next::home_dir().unwrap_or_else(|| PathBuf::from(trimmed))
    } else if let Some(rest) = trimmed
        .strip_prefix("~/")
        .or_else(|| trimmed.strip_prefix("~\\"))
    {
        dirs_next::home_dir()
            .unwrap_or_else(|| PathBuf::from("~"))
            .join(rest.replace('/', "\\"))
    } else {
        PathBuf::from(trimmed)
    };

    if expanded.is_dir() {
        return expanded
            .canonicalize()
            .map_err(|_| "directory_not_found".to_string());
    }

    let mut candidates = Vec::new();
    let looks_unix_root =
        trimmed.starts_with('/') && !trimmed.starts_with("//") && !trimmed.starts_with("/mnt/");
    if looks_unix_root {
        let relative = trimmed.trim_start_matches('/').replace('/', "\\");
        let username = dirs_next::home_dir().and_then(|home| {
            home.file_name()
                .map(|name| name.to_string_lossy().into_owned())
        });
        for drive in drive_roots() {
            push_if_dir(&mut candidates, drive.join(&relative));
            if let Some(name) = username.as_deref() {
                push_if_dir(&mut candidates, drive.join(name).join(&relative));
                push_if_dir(
                    &mut candidates,
                    drive.join("Users").join(name).join(&relative),
                );
            }
        }
    }

    candidates
        .into_iter()
        .next()
        .and_then(|candidate| candidate.canonicalize().ok())
        .ok_or_else(|| "directory_not_found".to_string())
}

pub(crate) fn checked_output(cwd: &Path, args: &[&str]) -> Result<Output, String> {
    with_lock_awareness(cwd, || {
        let output = git_command(cwd, args)?;
        if output.status.success() {
            return Ok(output);
        }
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        Err(if stderr.is_empty() {
            "git_command_failed".to_string()
        } else {
            format!("git_command_failed:{stderr}")
        })
    })
}

pub(crate) fn repository_root(path: &str) -> Result<PathBuf, String> {
    let cwd = resolve_input_directory(path)?;
    let output = git_command(&cwd, &["rev-parse", "--show-toplevel"])?;
    if !output.status.success() {
        return Err("not_a_git_repository".to_string());
    }
    let root = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if root.is_empty() {
        return Err("not_a_git_repository".to_string());
    }
    PathBuf::from(root)
        .canonicalize()
        .map_err(|_| "not_a_git_repository".to_string())
}

/// Like `repository_root`, but resolves to the shared MAIN checkout.
pub(crate) fn main_repository_root(path: &str) -> Result<PathBuf, String> {
    let cwd = resolve_input_directory(path)?;
    let output = git_command(
        &cwd,
        &["rev-parse", "--path-format=absolute", "--git-common-dir"],
    )?;
    if !output.status.success() {
        return Err("not_a_git_repository".to_string());
    }
    let common_dir = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if common_dir.is_empty() {
        return Err("not_a_git_repository".to_string());
    }
    let common_dir = PathBuf::from(common_dir)
        .canonicalize()
        .map_err(|_| "not_a_git_repository".to_string())?;
    common_dir
        .parent()
        .map(|p| p.to_path_buf())
        .ok_or_else(|| "not_a_git_repository".to_string())
}

pub(super) fn frontend_path(path: &Path) -> String {
    crate::system::filesystem::strip_extended_prefix(&path.to_string_lossy())
}

pub(super) fn validated_root(path: &str) -> Result<PathBuf, String> {
    let requested =
        resolve_input_directory(path).map_err(|_| "not_a_git_repository".to_string())?;
    let actual = repository_root(path)?;
    if requested != actual {
        return Err("invalid_repository_root".to_string());
    }
    Ok(actual)
}
