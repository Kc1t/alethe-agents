use crate::agents::provider_common::run_blocking;
use serde::Serialize;
use std::path::Path;

pub(crate) mod branch_switch;
pub(crate) mod commit_suggest;
mod diff_summary;
pub(crate) mod discover;
mod log_graph;
mod porcelain;
mod process;
mod status_branch;

use diff_summary::git_diff_summary_inner;
pub use diff_summary::DiffSummaryEntry;
use log_graph::git_log_graph_inner;
pub use log_graph::GitCommitEntry;
use porcelain::{detached_head_name, parse_porcelain, run_path_command, seed_gitignore_if_missing};
pub(crate) use process::{
    checked_output, git_command, git_process, main_repository_root, repository_root,
    with_lock_awareness,
};
use process::{frontend_path, resolve_input_directory, validated_root};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFileChange {
    path: String,
    original_path: Option<String>,
    status: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitRepositoryStatus {
    repo_root: String,
    branch: String,
    detached: bool,
    ahead: u32,
    behind: u32,
    staged: Vec<GitFileChange>,
    changes: Vec<GitFileChange>,
    untracked: Vec<GitFileChange>,
    conflicts: Vec<GitFileChange>,
}

/// Hides the console windows git would otherwise flash. No-op outside Windows.
pub(crate) use crate::process::child_env::hide_console;

fn git_init_inner(path: String) -> Result<String, String> {
    if let Ok(root) = repository_root(&path) {
        return Ok(frontend_path(&root));
    }
    let dir = resolve_input_directory(&path)?;
    checked_output(&dir, &["init", "-b", "main"])?;
    seed_gitignore_if_missing(&dir);
    checked_output(&dir, &["add", "-A"])?;
    let identity = [
        "-c",
        "user.name=Alethe",
        "-c",
        "user.email=alethe@localhost",
    ];
    let mut commit_args: Vec<&str> = identity.to_vec();
    commit_args.extend(["commit", "-m", "Commit inicial (Alethe)"]);

    if checked_output(&dir, &commit_args).is_err() {
        let mut empty_args: Vec<&str> = identity.to_vec();
        empty_args.extend(["commit", "--allow-empty", "-m", "Commit inicial (Alethe)"]);
        checked_output(&dir, &empty_args)?;
    }
    repository_root(&path).map(|root| frontend_path(&root))
}

#[tauri::command]
pub async fn git_diff(repo_root: String, path: String, staged: bool) -> Result<String, String> {
    run_blocking("git_diff", move || git_diff_inner(repo_root, path, staged)).await
}

fn git_diff_inner(repo_root: String, path: String, staged: bool) -> Result<String, String> {
    let mut args = vec!["diff"];
    if staged {
        args.push("--staged");
    }
    args.push("--");
    args.push(&path);

    let output = checked_output(Path::new(&repo_root), &args)?;

    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    if stdout.contains("Binary files ") && stdout.contains(" differ") {
        return Err("Binary file cannot be displayed as text".to_string());
    }

    Ok(stdout)
}

#[tauri::command]
pub async fn git_init(path: String) -> Result<String, String> {
    run_blocking("git_init", move || git_init_inner(path)).await
}

fn git_status_inner(path: String) -> Result<GitRepositoryStatus, String> {
    let root = repository_root(&path)?;
    let args = [
        "status",
        "--porcelain=v1",
        "-z",
        "--branch",
        "--untracked-files=all",
    ];
    let status = checked_output(&root, &args)?;
    let (header, entries) = status_branch::split_header(&status.stdout);
    let (staged, changes, untracked, conflicts) = parse_porcelain(entries);
    let header = header.unwrap_or_default();
    let detached = header.name.is_none();
    let branch = header.name.unwrap_or_else(|| detached_head_name(&root));
    let (ahead, behind) = (header.ahead, header.behind);
    Ok(GitRepositoryStatus {
        repo_root: frontend_path(&root),
        branch,
        detached,
        ahead,
        behind,
        staged,
        changes,
        untracked,
        conflicts,
    })
}

#[tauri::command]
pub async fn git_status(path: String) -> Result<GitRepositoryStatus, String> {
    run_blocking("git_status", move || git_status_inner(path)).await
}

fn git_stage_inner(repo_root: String, paths: Vec<String>) -> Result<(), String> {
    let root = validated_root(&repo_root)?;
    run_path_command(&root, &["add"], &paths)
}

#[tauri::command]
pub async fn git_stage(repo_root: String, paths: Vec<String>) -> Result<(), String> {
    run_blocking("git_stage", move || git_stage_inner(repo_root, paths)).await
}

fn git_unstage_inner(repo_root: String, paths: Vec<String>) -> Result<(), String> {
    let root = validated_root(&repo_root)?;
    let has_head = git_command(&root, &["rev-parse", "--verify", "HEAD"])
        .map(|output| output.status.success())
        .unwrap_or(false);
    if has_head {
        run_path_command(&root, &["restore", "--staged"], &paths)
            .or_else(|_| run_path_command(&root, &["reset", "HEAD"], &paths))
    } else {
        run_path_command(&root, &["rm", "-r", "--cached"], &paths)
    }
}

#[tauri::command]
pub async fn git_unstage(repo_root: String, paths: Vec<String>) -> Result<(), String> {
    run_blocking("git_unstage", move || git_unstage_inner(repo_root, paths)).await
}

fn git_discard_inner(repo_root: String, paths: Vec<String>, untracked: bool) -> Result<(), String> {
    let root = validated_root(&repo_root)?;
    if untracked {
        run_path_command(&root, &["clean", "-fd"], &paths)
    } else {
        run_path_command(&root, &["restore", "--worktree"], &paths)
    }
}

#[tauri::command]
pub async fn git_discard(
    repo_root: String,
    paths: Vec<String>,
    untracked: bool,
) -> Result<(), String> {
    run_blocking("git_discard", move || {
        git_discard_inner(repo_root, paths, untracked)
    })
    .await
}

fn git_commit_inner(repo_root: String, message: String) -> Result<String, String> {
    let root = validated_root(&repo_root)?;
    let trimmed = message.trim();
    if trimmed.is_empty() {
        return Err("empty_commit_message".to_string());
    }
    let output = checked_output(&root, &["commit", "-m", trimmed])?;
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

#[tauri::command]
pub async fn git_commit(repo_root: String, message: String) -> Result<String, String> {
    run_blocking("git_commit", move || git_commit_inner(repo_root, message)).await
}

/// Git command that talks to the remote (push/pull); `GIT_TERMINAL_PROMPT=0` keeps it from prompting.
fn remote_command(root: &Path, args: &[&str]) -> Result<String, String> {
    with_lock_awareness(root, || {
        let mut command = git_process(&root.to_string_lossy(), args);
        command.current_dir(root).env("GIT_TERMINAL_PROMPT", "0");
        hide_console(&mut command);
        let output = command.output().map_err(|error| {
            if error.kind() == std::io::ErrorKind::NotFound {
                "git_not_found".to_string()
            } else {
                format!("git_exec_failed:{error}")
            }
        })?;
        if output.status.success() {
            let stdout = String::from_utf8_lossy(&output.stdout);
            let stderr = String::from_utf8_lossy(&output.stderr);
            Ok(format!("{} {}", stdout.trim(), stderr.trim())
                .trim()
                .to_string())
        } else {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            Err(format!("git_command_failed:{stderr}"))
        }
    })
}

fn git_push_inner(repo_root: String) -> Result<String, String> {
    let root = validated_root(&repo_root)?;
    match remote_command(&root, &["push"]) {
        Err(error) if error.contains("no upstream") || error.contains("has no upstream") => {
            remote_command(&root, &["push", "--set-upstream", "origin", "HEAD"])
        }
        other => other,
    }
}

#[tauri::command]
pub async fn git_push(repo_root: String) -> Result<String, String> {
    run_blocking("git_push", move || git_push_inner(repo_root)).await
}

fn git_list_branches_inner(repo_root: String) -> Result<Vec<String>, String> {
    let root = repository_root(&repo_root)?;
    let output = checked_output(&root, &["branch", "--format=%(refname:short)"])?;
    Ok(String::from_utf8_lossy(&output.stdout)
        .lines()
        .map(|line| line.trim().to_string())
        .filter(|line| !line.is_empty())
        .collect())
}

#[tauri::command]
pub async fn git_list_branches(repo_root: String) -> Result<Vec<String>, String> {
    run_blocking("git_list_branches", move || {
        git_list_branches_inner(repo_root)
    })
    .await
}

#[tauri::command]
pub async fn git_diff_summary(
    repo_root: String,
    source: String,
    target: String,
    worktree_path: Option<String>,
) -> Result<Vec<DiffSummaryEntry>, String> {
    run_blocking("git_diff_summary", move || {
        git_diff_summary_inner(repo_root, source, target, worktree_path)
    })
    .await
}

#[tauri::command]
pub async fn git_log_graph(repo: String, max_count: u32) -> Result<Vec<GitCommitEntry>, String> {
    run_blocking("git_log_graph", move || {
        git_log_graph_inner(repo, max_count)
    })
    .await
}

// --- Per-commit actions from the graph (context menu) ---

/// Only accepts a hexadecimal hash — rejects anything that looks like a flag
/// (`-...`) or an arbitrary ref, since this value should always come from a
/// `hash` WE generate via `git log` (git_log_graph), never typed freely by
/// the user. Defense in depth against argument injection in the commands
/// below (some of which are destructive: reset --hard).
fn validate_commit_hash(hash: &str) -> Result<(), String> {
    if hash.is_empty() || hash.len() > 40 || !hash.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("invalid_commit_hash".to_string());
    }
    Ok(())
}

/// Rejects an empty branch name, one that looks like a flag, or one with a
/// whitespace/control character — same defense-in-depth as the hash above.
fn validate_branch_name(name: &str) -> Result<(), String> {
    if name.is_empty()
        || name.starts_with('-')
        || name.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err("invalid_branch_name".to_string());
    }
    Ok(())
}

/// Parses the output of `--name-status -z` (git diff/diff-tree) into
/// `GitFileChange` — the same format used by `git_status`/`git_diff_summary`,
/// extracted here to be reused by the 3 new functions below (files of a
/// commit, incoming, outgoing) without duplicating the parsing.
fn parse_name_status_z(raw: &[u8]) -> Vec<GitFileChange> {
    let text = String::from_utf8_lossy(raw);
    let fields: Vec<&str> = text.split('\0').filter(|s| !s.is_empty()).collect();
    let mut entries = Vec::new();
    let mut i = 0;
    while i < fields.len() {
        let status = fields[i].chars().next().unwrap_or('M').to_string();
        i += 1;
        if i >= fields.len() {
            break;
        }
        let mut path = fields[i].to_string();
        i += 1;
        let mut original_path = None;
        if status.starts_with('R') || status.starts_with('C') {
            if i >= fields.len() {
                break;
            }
            original_path = Some(path.clone());
            path = fields[i].to_string();
            i += 1;
        }
        entries.push(GitFileChange {
            path,
            original_path,
            status,
        });
    }
    entries
}

fn git_show_commit_files_inner(
    repo_root: String,
    hash: String,
) -> Result<Vec<GitFileChange>, String> {
    let root = repository_root(&repo_root)?;
    validate_commit_hash(&hash)?;
    // `--root` covers the root commit (no parent), which `diff-tree` alone
    // ignores.
    let output = checked_output(
        &root,
        &[
            "diff-tree",
            "--no-commit-id",
            "--name-status",
            "-r",
            "--root",
            "-z",
            &hash,
        ],
    )?;
    Ok(parse_name_status_z(&output.stdout))
}

#[tauri::command]
pub async fn git_show_commit_files(
    repo: String,
    hash: String,
) -> Result<Vec<GitFileChange>, String> {
    run_blocking("git_show_commit_files", move || {
        git_show_commit_files_inner(repo, hash)
    })
    .await
}

/// The FULL commit message (`%B` — subject + body), for the commit detail
/// screen (`git_log_graph` only returns `%s`, a single line).
fn git_show_commit_message_inner(repo_root: String, hash: String) -> Result<String, String> {
    let root = repository_root(&repo_root)?;
    validate_commit_hash(&hash)?;
    let output = checked_output(&root, &["show", "-s", "--format=%B", &hash])?;
    Ok(String::from_utf8_lossy(&output.stdout)
        .trim_end()
        .to_string())
}

#[tauri::command]
pub async fn git_show_commit_message(repo: String, hash: String) -> Result<String, String> {
    run_blocking("git_show_commit_message", move || {
        git_show_commit_message_inner(repo, hash)
    })
    .await
}

fn git_create_branch_from_commit_inner(
    repo_root: String,
    hash: String,
    branch_name: String,
) -> Result<(), String> {
    let root = validated_root(&repo_root)?;
    validate_commit_hash(&hash)?;
    validate_branch_name(&branch_name)?;
    checked_output(&root, &["branch", &branch_name, &hash])?;
    Ok(())
}

#[tauri::command]
pub async fn git_create_branch_from_commit(
    repo: String,
    hash: String,
    branch_name: String,
) -> Result<(), String> {
    run_blocking("git_create_branch_from_commit", move || {
        git_create_branch_from_commit_inner(repo, hash, branch_name)
    })
    .await
}

fn git_cherry_pick_commit_inner(repo_root: String, hash: String) -> Result<String, String> {
    let root = validated_root(&repo_root)?;
    validate_commit_hash(&hash)?;
    let output = checked_output(&root, &["cherry-pick", &hash])?;
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

#[tauri::command]
pub async fn git_cherry_pick_commit(repo: String, hash: String) -> Result<String, String> {
    run_blocking("git_cherry_pick_commit", move || {
        git_cherry_pick_commit_inner(repo, hash)
    })
    .await
}

fn git_revert_commit_inner(repo_root: String, hash: String) -> Result<String, String> {
    let root = validated_root(&repo_root)?;
    validate_commit_hash(&hash)?;
    let output = checked_output(&root, &["revert", "--no-edit", &hash])?;
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

#[tauri::command]
pub async fn git_revert_commit(repo: String, hash: String) -> Result<String, String> {
    run_blocking("git_revert_commit", move || {
        git_revert_commit_inner(repo, hash)
    })
    .await
}

fn git_reset_to_commit_inner(repo_root: String, hash: String, mode: String) -> Result<(), String> {
    let root = validated_root(&repo_root)?;
    validate_commit_hash(&hash)?;
    let flag = match mode.as_str() {
        "soft" => "--soft",
        "mixed" => "--mixed",
        "hard" => "--hard",
        _ => return Err("invalid_reset_mode".to_string()),
    };
    checked_output(&root, &["reset", flag, &hash])?;
    Ok(())
}

/// `mode`: "soft" (keeps changes staged), "mixed" (keeps changes in the
/// working tree, unstaged), or "hard" (discards everything — destructive,
/// the UI confirms before calling).
#[tauri::command]
pub async fn git_reset_to_commit(repo: String, hash: String, mode: String) -> Result<(), String> {
    run_blocking("git_reset_to_commit", move || {
        git_reset_to_commit_inner(repo, hash, mode)
    })
    .await
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IncomingOutgoing {
    /// Files that change in the working tree when pulling in `@{upstream}` (pull).
    pub incoming: Vec<GitFileChange>,
    /// Files that change on the remote when sending HEAD there (push).
    pub outgoing: Vec<GitFileChange>,
    /// `false` when the current branch has no upstream configured — in that
    /// case `incoming`/`outgoing` come back empty (not an error, it's normal
    /// for a local branch that was never published).
    pub has_upstream: bool,
}

fn git_incoming_outgoing_inner(repo_root: String) -> Result<IncomingOutgoing, String> {
    let root = repository_root(&repo_root)?;
    let has_upstream = git_command(
        &root,
        &[
            "rev-parse",
            "--abbrev-ref",
            "--symbolic-full-name",
            "@{upstream}",
        ],
    )
    .map(|output| output.status.success())
    .unwrap_or(false);
    if !has_upstream {
        return Ok(IncomingOutgoing {
            incoming: Vec::new(),
            outgoing: Vec::new(),
            has_upstream: false,
        });
    }
    let incoming_output = checked_output(
        &root,
        &["diff", "--name-status", "-z", "HEAD", "@{upstream}"],
    )?;
    let outgoing_output = checked_output(
        &root,
        &["diff", "--name-status", "-z", "@{upstream}", "HEAD"],
    )?;
    Ok(IncomingOutgoing {
        incoming: parse_name_status_z(&incoming_output.stdout),
        outgoing: parse_name_status_z(&outgoing_output.stdout),
        has_upstream: true,
    })
}

#[tauri::command]
pub async fn git_incoming_outgoing(repo: String) -> Result<IncomingOutgoing, String> {
    run_blocking("git_incoming_outgoing", move || {
        git_incoming_outgoing_inner(repo)
    })
    .await
}

fn git_pull_inner(repo_root: String) -> Result<String, String> {
    let root = validated_root(&repo_root)?;

    remote_command(&root, &["pull", "--ff-only"])
}

#[tauri::command]
pub async fn git_pull(repo_root: String) -> Result<String, String> {
    run_blocking("git_pull", move || git_pull_inner(repo_root)).await
}

fn strip_url_credentials(url: &str) -> String {
    match url.split_once("://") {
        Some((scheme, rest)) => {
            let (authority, path) = rest.split_at(rest.find('/').unwrap_or(rest.len()));
            let host = authority
                .rsplit_once('@')
                .map_or(authority, |(_, host)| host);
            format!("{scheme}://{host}{path}")
        }
        None => url.to_string(),
    }
}

fn git_remote_origin_inner(path: String) -> Result<Option<String>, String> {
    let root = match repository_root(&path) {
        Ok(root) => root,
        Err(error) if error == "not_a_git_repository" || error == "directory_not_found" => {
            return Ok(None)
        }
        Err(error) => return Err(error),
    };
    let output = git_command(&root, &["remote", "get-url", "origin"])?;
    if !output.status.success() {
        return Ok(None);
    }
    let url = String::from_utf8_lossy(&output.stdout).trim().to_string();
    Ok((!url.is_empty()).then(|| strip_url_credentials(&url)))
}

#[tauri::command]
pub async fn git_remote_origin(path: String) -> Result<Option<String>, String> {
    run_blocking("git_remote_origin", move || git_remote_origin_inner(path)).await
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod remote_origin_tests;

#[cfg(test)]
mod wsl_git_argv_tests;
