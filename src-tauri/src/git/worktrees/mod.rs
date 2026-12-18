//! RFC-003: worktree manager with two modes, a `git worktree` under `<repo>/.alethe/worktrees/<id>/` or a `git clone --local` copy.

use crate::agents::provider_common::run_blocking;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

use crate::git::control::{
    checked_output, git_command, main_repository_root, repository_root, with_lock_awareness,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum WorktreeMode {
    GitWorktree,
    LocalCopy,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeInfo {
    pub agent_id: String,
    pub path: String,
    pub branch: String,
    pub mode: WorktreeMode,
}

fn sanitize_id(agent_id: &str) -> Result<String, String> {
    let trimmed = agent_id.trim();
    if trimmed.is_empty() {
        return Err("invalid_agent_id".to_string());
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("invalid_agent_id".to_string());
    }
    Ok(trimmed.to_string())
}

fn worktrees_base(root: &Path) -> PathBuf {
    root.join(".alethe").join("worktrees")
}

pub(crate) fn git_arg(path: &Path) -> String {
    crate::system::filesystem::strip_extended_prefix(&path.to_string_lossy())
}

fn detect_mode(dir: &Path) -> Option<WorktreeMode> {
    let marker = dir.join(".git");
    if marker.is_file() {
        Some(WorktreeMode::GitWorktree)
    } else if marker.is_dir() {
        Some(WorktreeMode::LocalCopy)
    } else {
        None
    }
}

fn current_branch(dir: &Path) -> String {
    git_command(dir, &["rev-parse", "--abbrev-ref", "HEAD"])
        .ok()
        .filter(|output| output.status.success())
        .map(|output| String::from_utf8_lossy(&output.stdout).trim().to_string())
        .unwrap_or_default()
}

#[tauri::command]
pub async fn worktree_provision(
    repo: String,
    agent_id: String,
    mode: WorktreeMode,
) -> Result<WorktreeInfo, String> {
    run_blocking("worktree_provision", move || {
        worktree_provision_inner(repo, agent_id, mode)
    })
    .await
}

pub(crate) fn worktree_provision_inner(
    repo: String,
    agent_id: String,
    mode: WorktreeMode,
) -> Result<WorktreeInfo, String> {
    let root = main_repository_root(&repo)?;
    let id = sanitize_id(&agent_id)?;
    let base = worktrees_base(&root);
    std::fs::create_dir_all(&base).map_err(|error| format!("mkdir_failed:{error}"))?;

    let dest = base.join(&id);
    if dest.exists() {
        return Err("worktree_exists".to_string());
    }
    let branch = format!("alethe/agent-{id}");
    let dest_arg = git_arg(&dest);

    match mode {
        WorktreeMode::GitWorktree => {
            checked_output(
                &root,
                &["worktree", "add", "-b", &branch, &dest_arg, "HEAD"],
            )?;
        }
        WorktreeMode::LocalCopy => {
            let root_arg = git_arg(&root);
            // `--local` hardlinks the objects, so the copy is independent of the original repo.
            checked_output(&root, &["clone", "--local", &root_arg, &dest_arg])?;
            checked_output(&dest, &["checkout", "-b", &branch])?;
        }
    }

    Ok(WorktreeInfo {
        agent_id: id,
        path: git_arg(&dest),
        branch,
        mode,
    })
}

#[tauri::command]
pub async fn worktree_list(repo: String) -> Result<Vec<WorktreeInfo>, String> {
    run_blocking("worktree_list", move || worktree_list_inner(repo)).await
}

pub(crate) fn worktree_list_inner(repo: String) -> Result<Vec<WorktreeInfo>, String> {
    let root = repository_root(&repo)?;
    let base = worktrees_base(&root);
    let mut result = Vec::new();
    if !base.is_dir() {
        return Ok(result);
    }
    let entries = std::fs::read_dir(&base).map_err(|error| format!("read_dir_failed:{error}"))?;
    for entry in entries.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let Some(mode) = detect_mode(&dir) else {
            continue;
        };
        let agent_id = dir
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default();
        result.push(WorktreeInfo {
            agent_id,
            path: git_arg(&dir),
            branch: current_branch(&dir),
            mode,
        });
    }
    result.sort_by(|a, b| a.agent_id.cmp(&b.agent_id));
    Ok(result)
}

#[tauri::command]
pub async fn worktree_remove(repo: String, agent_id: String, force: bool) -> Result<(), String> {
    run_blocking("worktree_remove", move || {
        worktree_remove_inner(repo, agent_id, force)
    })
    .await
}

pub(crate) fn worktree_remove_inner(
    repo: String,
    agent_id: String,
    force: bool,
) -> Result<(), String> {
    let root = repository_root(&repo)?;
    let id = sanitize_id(&agent_id)?;
    let base = worktrees_base(&root);
    let dest = base.join(&id);
    if !dest.exists() {
        return Err("worktree_not_found".to_string());
    }

    // Refuse to remove anything outside `<repo>/.alethe/worktrees`.
    let canon_base = base
        .canonicalize()
        .map_err(|_| "invalid_worktree_path".to_string())?;
    let canon_dest = dest
        .canonicalize()
        .map_err(|_| "invalid_worktree_path".to_string())?;
    if !canon_dest.starts_with(&canon_base) {
        return Err("invalid_worktree_path".to_string());
    }

    match detect_mode(&dest) {
        Some(WorktreeMode::GitWorktree) => {
            let dest_arg = git_arg(&canon_dest);

            with_lock_awareness(&canon_dest, || {
                if force {
                    checked_output(&root, &["worktree", "remove", "--force", &dest_arg])
                } else {
                    checked_output(&root, &["worktree", "remove", &dest_arg])
                }
            })?;
        }

        _ => {
            std::fs::remove_dir_all(&canon_dest)
                .map_err(|error| format!("remove_failed:{error}"))?;
        }
    }
    Ok(())
}

/// Locks a worktree (`git worktree lock`) with an optional reason.
#[tauri::command]
pub async fn worktree_lock(
    repo: String,
    agent_id: String,
    reason: Option<String>,
) -> Result<(), String> {
    run_blocking("worktree_lock", move || {
        worktree_lock_inner(repo, agent_id, reason)
    })
    .await
}

pub(crate) fn worktree_lock_inner(
    repo: String,
    agent_id: String,
    reason: Option<String>,
) -> Result<(), String> {
    let root = repository_root(&repo)?;
    let id = sanitize_id(&agent_id)?;
    let dest = worktrees_base(&root).join(&id);
    if !dest.exists() {
        return Err("worktree_not_found".to_string());
    }
    let dest_arg = git_arg(&dest);
    match reason
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        Some(value) => checked_output(&root, &["worktree", "lock", "--reason", value, &dest_arg])?,
        None => checked_output(&root, &["worktree", "lock", &dest_arg])?,
    };
    Ok(())
}

#[tauri::command]
pub async fn worktree_unlock(repo: String, agent_id: String) -> Result<(), String> {
    run_blocking("worktree_unlock", move || {
        worktree_unlock_inner(repo, agent_id)
    })
    .await
}

pub(crate) fn worktree_unlock_inner(repo: String, agent_id: String) -> Result<(), String> {
    let root = repository_root(&repo)?;
    let id = sanitize_id(&agent_id)?;
    let dest = worktrees_base(&root).join(&id);
    if !dest.exists() {
        return Err("worktree_not_found".to_string());
    }
    let dest_arg = git_arg(&dest);

    checked_output(&root, &["worktree", "unlock", &dest_arg])?;
    Ok(())
}

#[tauri::command]
pub async fn worktree_fetch_branch(repo: String, agent_id: String) -> Result<(), String> {
    run_blocking("worktree_fetch_branch", move || {
        worktree_fetch_branch_inner(repo, agent_id)
    })
    .await
}

pub(crate) fn worktree_fetch_branch_inner(repo: String, agent_id: String) -> Result<(), String> {
    let root = repository_root(&repo)?;
    let id = sanitize_id(&agent_id)?;
    let env = worktrees_base(&root).join(&id);
    let branch = format!("alethe/agent-{id}");

    match detect_mode(&env) {
        Some(WorktreeMode::LocalCopy) => {
            let env_arg = git_arg(&env);
            let refspec = format!("+refs/heads/{branch}:refs/heads/{branch}");
            checked_output(&root, &["fetch", &env_arg, &refspec])?;
            Ok(())
        }
        Some(WorktreeMode::GitWorktree) => Ok(()),
        None => Err("worktree_not_found".to_string()),
    }
}

/// `git merge` only moves commits — an agent that wrote files in the worktree
/// without ever running `git commit` leaves its branch with no new commit
/// relative to the target, so the merge silently no-ops (`merged: true`
/// reported, nothing actually changes upstream). Called before
/// `merge_prepare`/`merge_analyze` in the "Integrate" flow to auto-commit
/// whatever is pending, so the user/agent never has to remember to commit by
/// hand. No-op on an already-clean worktree.
#[tauri::command]
pub async fn worktree_commit_pending(repo: String, agent_id: String) -> Result<bool, String> {
    run_blocking("worktree_commit_pending", move || {
        worktree_commit_pending_inner(repo, agent_id)
    })
    .await
}

pub(crate) fn worktree_commit_pending_inner(
    repo: String,
    agent_id: String,
) -> Result<bool, String> {
    let env = resolve_worktree_env(&repo, &agent_id)?;
    commit_all_pending(&env, "Agent work (auto-commit before integration)")
}

/// Shared by the three pending-commit operations (auto/list/commit-with-message).
fn resolve_worktree_env(repo: &str, agent_id: &str) -> Result<PathBuf, String> {
    // main_repository_root, not repository_root: same reason as
    // worktree_provision_inner — `repo` may already be an isolated worktree
    // if the project has no "plain" terminal left to use as a reference.
    let root = main_repository_root(repo)?;
    let id = sanitize_id(agent_id)?;
    let env = worktrees_base(&root).join(&id);
    if detect_mode(&env).is_none() {
        return Err("worktree_not_found".to_string());
    }
    Ok(env)
}

/// Mirrors `isRealWork()` in `assets/opencode-plugins/alethe-gsd-state.ts` —
/// Alethe's own infrastructure (GSD plugin in `.opencode/`, GSD Sync state in
/// `.planning/`, the `opencode.json` Alethe writes on every spawn) is never
/// real agent work in this worktree and must not be auto-committed/merged.
fn is_real_work(path: &str) -> bool {
    !path.is_empty()
        && !path.starts_with(".planning/")
        && !path.starts_with(".opencode/")
        && path != "opencode.json"
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingChange {
    pub path: String,
    pub status: String,
}

fn parse_porcelain(output: &str) -> Vec<PendingChange> {
    output
        .lines()
        .filter(|line| !line.trim().is_empty())
        .map(|line| PendingChange {
            status: line.get(0..2).unwrap_or("").trim().to_string(),
            path: line.get(3..).unwrap_or("").trim().to_string(),
        })
        .filter(|change| is_real_work(&change.path))
        .collect()
}

fn commit_all_pending(env: &Path, message: &str) -> Result<bool, String> {
    let status = checked_output(env, &["status", "--porcelain"])?;
    let changes = parse_porcelain(&String::from_utf8_lossy(&status.stdout));
    if changes.is_empty() {
        return Ok(false);
    }
    let message = if message.trim().is_empty() {
        "Agent work (auto-commit before integration)"
    } else {
        message
    };
    // Never `add -A`: stage only the real paths (filtered above) so Alethe's
    // own infrastructure never rides along into the commit.
    let mut add_args: Vec<&str> = vec!["add", "--"];
    add_args.extend(changes.iter().map(|change| change.path.as_str()));
    checked_output(env, &add_args)?;
    checked_output(env, &["commit", "-m", message])?;
    Ok(true)
}

/// Lists what's pending (staged/unstaged/untracked) in an agent worktree
/// without touching anything — used by the confirmation dialog before
/// integrating, so the user can review and write the commit message before
/// `worktree_commit_worktree` actually runs.
#[tauri::command]
pub async fn worktree_pending_changes(
    repo: String,
    agent_id: String,
) -> Result<Vec<PendingChange>, String> {
    run_blocking("worktree_pending_changes", move || {
        worktree_pending_changes_inner(repo, agent_id)
    })
    .await
}

pub(crate) fn worktree_pending_changes_inner(
    repo: String,
    agent_id: String,
) -> Result<Vec<PendingChange>, String> {
    let env = resolve_worktree_env(&repo, &agent_id)?;
    let status = checked_output(&env, &["status", "--porcelain"])?;
    Ok(parse_porcelain(&String::from_utf8_lossy(&status.stdout)))
}

/// Like `worktree_commit_pending`, but with the message the user chose in the
/// confirmation dialog instead of the generic text — still a no-op on an
/// already-clean worktree.
#[tauri::command]
pub async fn worktree_commit_worktree(
    repo: String,
    agent_id: String,
    message: String,
) -> Result<bool, String> {
    run_blocking("worktree_commit_worktree", move || {
        worktree_commit_worktree_inner(repo, agent_id, message)
    })
    .await
}

pub(crate) fn worktree_commit_worktree_inner(
    repo: String,
    agent_id: String,
    message: String,
) -> Result<bool, String> {
    let env = resolve_worktree_env(&repo, &agent_id)?;
    commit_all_pending(&env, &message)
}

#[tauri::command]
pub async fn worktree_cleanup(repo: String) -> Result<(), String> {
    run_blocking("worktree_cleanup", move || worktree_cleanup_inner(repo)).await
}

pub(crate) fn worktree_cleanup_inner(repo: String) -> Result<(), String> {
    let root = repository_root(&repo)?;
    checked_output(&root, &["worktree", "prune"])?;
    Ok(())
}

#[cfg(test)]
mod tests;
