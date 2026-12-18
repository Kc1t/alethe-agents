//! RFC-007 — Conflict Resolution (ephemeral merge environment).
//!
//! Second stage of the safe merge cycle. The Merge Analyzer (RFC-006) decided
//! there's integration work to do; this module provisions an **ephemeral
//! environment** (worktree `alethe/merge-<id>`) with the real merge applied —
//! including the conflict markers — and the **minimal context**
//! (`ALETHE_CONFLICT.md`) for the Conflict Resolution Agent to work with:
//!
//! - the agent is ephemeral and provider-agnostic: the FRONTEND spawns the
//!   configured CLI (Claude/Codex/OpenCode) with `cwd = env.path`; it's born,
//!   resolves, dies;
//! - the agent NEVER decides whether there's a conflict (that's the
//!   Analyzer's job) and NEVER implements features (the prompt locks the
//!   scope);
//! - `merge_finalize` is the gate: it checks that no marker was left behind,
//!   runs the Validation Pipeline (RFC-008, `validation.rs`), and only then
//!   commits and integrates into the target branch via `--ff-only` — the
//!   user's worktree only ever advances cleanly;
//! - `merge_abort` destroys the environment without leaving a trace.
//!
//! Cycle metadata lives OUTSIDE the worktree (`merge-envs/<id>.json`) so it
//! doesn't contaminate the merge commit; the prompt lives inside (the agent
//! needs to read it), but it's removed before the commit.

use crate::agents::provider_common::run_blocking;
use serde::{Deserialize, Serialize};
use std::path::Path;

use crate::git::control::{checked_output, git_command, repository_root};
use crate::git::merge_analyzer::{classify_path, merge_envs_dir, unmerged_files, ConflictFile};
use crate::git::worktrees::git_arg;

mod env;
mod finalize;

use env::{build_prompt, emit, env_dir, meta_path, read_meta, validate_env_id, PROMPT_FILE};
pub(crate) use finalize::{merge_finalize_inner, merge_validate_inner};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MergeMeta {
    id: String,
    source: String,
    target: String,
    project_id: Option<String>,
    conflict_paths: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictEnv {
    pub id: String,
    pub path: String,
    pub branch: String,
    pub clean: bool,
    pub conflicts: Vec<ConflictFile>,
    pub prompt_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MergeOutcome {
    pub merged: bool,
    pub stage: String,
    pub output: String,
    /// Shield Layer 3 (warning, never blocks): endpoints called by the
    /// frontend with no matching backend route found in the ephemeral
    /// environment. Best-effort — a silent failure doesn't block the merge.
    #[serde(default)]
    pub contract_warnings: Vec<crate::projects::contract_check::ContractWarning>,
    /// `false` when the project had no `validationCommands` configured —
    /// distinguishes "validated and passed" from "nothing was checked", so
    /// the frontend never claims an integration was verified when it wasn't.
    #[serde(default)]
    pub validation_ran: bool,
    /// Shield Layer 4 (warning, never blocks): result of the app's real boot
    /// in the ephemeral environment, if `healthCheckCommand` was configured.
    #[serde(default)]
    pub health_probe: Option<crate::process::health_probe::HealthProbeResult>,
}

/// Provisions the ephemeral environment with the merge applied (with markers,
/// if there's a conflict). Publishes `MergeRequested` (+ `MergeConflict` when
/// applicable).
///
/// Commands in this file run real `git`/IO — same as `spawn_pty` in `pty.rs`
/// and the commands in `worktrees.rs` (both already fixed), this can never run
/// directly on the Tauri dispatch thread. Each command's logic lives in a
/// common synchronous `_inner` function (directly testable), and the exposed
/// `#[tauri::command]` is just a thin wrapper in `spawn_blocking`.
#[tauri::command]
pub async fn merge_prepare(
    repo: String,
    source: String,
    target: String,
    project_id: Option<String>,
) -> Result<ConflictEnv, String> {
    run_blocking("merge_prepare", move || {
        merge_prepare_inner(repo, source, target, project_id)
    })
    .await
}

pub(crate) fn merge_prepare_inner(
    repo: String,
    source: String,
    target: String,
    project_id: Option<String>,
) -> Result<ConflictEnv, String> {
    let root = repository_root(&repo)?;
    let id = nanoid::nanoid!(10).replace(['_', '-'], "x");
    let envs = merge_envs_dir(&root);
    std::fs::create_dir_all(&envs).map_err(|e| format!("mkdir_failed:{e}"))?;
    let env = env_dir(&root, &id);
    let env_arg = git_arg(&env);
    let branch = format!("alethe/merge-{id}");

    checked_output(
        &root,
        &["worktree", "add", "-b", &branch, &env_arg, &target],
    )?;
    let merge = git_command(&env, &["merge", "--no-commit", "--no-ff", &source])?;
    let clean = merge.status.success();
    let conflicts: Vec<ConflictFile> = if clean {
        Vec::new()
    } else {
        unmerged_files(&env)?
            .into_iter()
            .map(|path| ConflictFile {
                class: classify_path(&path),
                path,
            })
            .collect()
    };

    let meta = MergeMeta {
        id: id.clone(),
        source,
        target,
        project_id,
        conflict_paths: conflicts.iter().map(|c| c.path.clone()).collect(),
    };
    let meta_body = serde_json::to_string_pretty(&meta).map_err(|e| e.to_string())?;
    std::fs::write(meta_path(&root, &id), meta_body).map_err(|e| format!("write_failed:{e}"))?;

    let prompt_path = if clean {
        None
    } else {
        let path = env.join(PROMPT_FILE);
        std::fs::write(&path, build_prompt(&meta, &conflicts))
            .map_err(|e| format!("write_failed:{e}"))?;
        Some(git_arg(&path))
    };

    emit(
        "MergeRequested",
        &meta,
        serde_json::json!({ "source": meta.source, "target": meta.target, "clean": clean }),
    );
    if !clean {
        emit(
            "MergeConflict",
            &meta,
            serde_json::json!({ "conflict_count": conflicts.len(), "env": env.to_string_lossy() }),
        );
    }

    Ok(ConflictEnv {
        id,
        // `env` comes from a `root` that's already canonicalized (`\\?\`
        // prefix on Windows) — without stripping it here, the frontend uses
        // this `path` as the cwd to spawn the conflict resolution agent, and
        // not every CLI tolerates that prefix as a working directory (same
        // root cause fixed in `worktrees::worktree_provision`/`worktree_list`).
        path: git_arg(&env),
        branch,
        clean,
        conflicts,
        prompt_path,
    })
}

/// Final gate: no markers → Validation Pipeline → commit → `--ff-only` on the
/// target branch → teardown. If any step fails, the environment is PRESERVED
/// for inspection/retry and the reason comes back in `MergeOutcome`.
#[tauri::command]
pub async fn merge_finalize(
    repo: String,
    env_id: String,
    validation_commands: Vec<String>,
    health_check_command: Option<String>,
    health_check_path: Option<String>,
) -> Result<MergeOutcome, String> {
    run_blocking("merge_finalize", move || {
        merge_finalize_inner(
            repo,
            env_id,
            validation_commands,
            health_check_command,
            health_check_path,
        )
    })
    .await
}

/// Only validates (markers + Validation Pipeline), without committing or
/// integrating — manual gate: the user confirms the resolution is good
/// BEFORE `merge_finalize` touches `git commit`/`git merge`. Explicit user
/// request: the automatic 3-layer trigger (see `beginResolvingWatch` in the
/// frontend) integrated on its own as soon as the agent signaled "done", with
/// no human confirming the resolution made sense — confirmed live as
/// reckless (an agent merged incompatible content into a single file without
/// asking, and it was auto-committed/integrated).
#[tauri::command]
pub async fn merge_validate(
    repo: String,
    env_id: String,
    validation_commands: Vec<String>,
) -> Result<MergeOutcome, String> {
    run_blocking("merge_validate", move || {
        merge_validate_inner(repo, env_id, validation_commands)
    })
    .await
}

/// `git merge --abort`/`git rebase --abort` in the ephemeral worktree are
/// expected no-ops when nothing is in progress — only propagates errors that
/// indicate something actually wrong (including an administrative lock, via
/// `checked_output` which is already lock-aware).
fn safe_abort(env: &Path, args: &[&str]) -> Result<(), String> {
    match checked_output(env, args) {
        Ok(_) => Ok(()),
        Err(error) => {
            let lower = error.to_lowercase();
            if lower.contains("no merge") || lower.contains("no rebase") {
                Ok(())
            } else {
                Err(error)
            }
        }
    }
}

/// Preventive abort called by the frontend's "Manual Retry" before
/// reprocessing a merge in `Failed`: cleans up any unfinished merge/rebase in
/// the EPHEMERAL worktree (never the user's). An error here that isn't an
/// administrative lock indicates real environment corruption — the frontend
/// treats it as `TerminalError`.
#[tauri::command]
pub async fn merge_preflight_abort(repo: String, env_id: String) -> Result<(), String> {
    run_blocking("merge_preflight_abort", move || {
        merge_preflight_abort_inner(repo, env_id)
    })
    .await
}

pub(crate) fn merge_preflight_abort_inner(repo: String, env_id: String) -> Result<(), String> {
    let root = repository_root(&repo)?;
    validate_env_id(&env_id)?;
    let env = env_dir(&root, &env_id);
    if !env.is_dir() {
        return Err("merge_env_not_found".to_string());
    }
    safe_abort(&env, &["merge", "--abort"])?;
    safe_abort(&env, &["rebase", "--abort"])?;
    Ok(())
}

/// Called when `merge_finalize` reports `stage == "branch_diverged"`: the
/// target branch advanced since `merge_prepare`. Brings the target's current
/// tip into the EPHEMERAL worktree (local fetch, without touching the user's
/// worktree) and reconciles via `git merge` (not rebase) — the ephemeral
/// branch already has a merge commit formed (made in `merge_finalize`), and
/// REBASing a merge commit is a patch-replay that can generate spurious
/// conflicts even when a normal tree merge would apply cleanly. The practical
/// result is equivalent to what the user would call "RebaseAttempt": the
/// target's new tip becomes an ancestor of the ephemeral branch, which is
/// already enough for the reintegration's `--ff-only` to work.
///
/// - Clean reconciliation → `stage: "rebase_ok"`, ready for the frontend to
///   call `merge_finalize` again.
/// - Conflicts → rewrites `ALETHE_CONFLICT.md`/metadata with the new
///   conflicted files and returns `stage: "rebase_conflict"` — same
///   "resolve" surface as before, frontend goes back to `resolving`.
/// - Hard failure (not a conflict) → aborts and returns `stage: "rebase_failed"`.
#[tauri::command]
pub async fn merge_rebase_onto_target(
    repo: String,
    env_id: String,
) -> Result<MergeOutcome, String> {
    run_blocking("merge_rebase_onto_target", move || {
        merge_rebase_onto_target_inner(repo, env_id)
    })
    .await
}

pub(crate) fn merge_rebase_onto_target_inner(
    repo: String,
    env_id: String,
) -> Result<MergeOutcome, String> {
    let root = repository_root(&repo)?;
    validate_env_id(&env_id)?;
    let env = env_dir(&root, &env_id);
    if !env.is_dir() {
        return Err("merge_env_not_found".to_string());
    }
    let meta = read_meta(&root, &env_id)?;

    let root_arg = git_arg(&root);
    checked_output(&env, &["fetch", &root_arg, &meta.target])?;

    let reconcile = git_command(&env, &["merge", "--no-edit", "FETCH_HEAD"])?;
    if reconcile.status.success() {
        return Ok(MergeOutcome {
            merged: false,
            stage: "rebase_ok".to_string(),
            output: "Reconciled with the updated target — ready to reintegrate.".to_string(),
            ..Default::default()
        });
    }

    let unresolved = unmerged_files(&env).unwrap_or_default();
    if !unresolved.is_empty() {
        // Conflicts: same resolution surface as before — rewrites the prompt
        // and the metadata with the new conflicted files.
        let conflicts: Vec<ConflictFile> = unresolved
            .into_iter()
            .map(|path| ConflictFile {
                class: classify_path(&path),
                path,
            })
            .collect();
        let prompt_path = env.join(PROMPT_FILE);
        let _ = std::fs::write(&prompt_path, build_prompt(&meta, &conflicts));
        let updated_meta = MergeMeta {
            conflict_paths: conflicts.iter().map(|c| c.path.clone()).collect(),
            ..meta
        };
        if let Ok(body) = serde_json::to_string_pretty(&updated_meta) {
            let _ = std::fs::write(meta_path(&root, &env_id), body);
        }
        let paths = conflicts
            .iter()
            .map(|c| c.path.as_str())
            .collect::<Vec<_>>()
            .join(", ");
        return Ok(MergeOutcome {
            merged: false,
            stage: "rebase_conflict".to_string(),
            output: format!("Conflicts while reconciling with the updated target: {paths}"),
            ..Default::default()
        });
    }

    // Hard failure (not a conflict): aborts so the ephemeral environment
    // isn't left with a hanging merge, and propagates git's real message.
    let stderr = String::from_utf8_lossy(&reconcile.stderr)
        .trim()
        .to_string();
    let _ = git_command(&env, &["merge", "--abort"]);
    Ok(MergeOutcome {
        merged: false,
        stage: "rebase_failed".to_string(),
        output: if stderr.is_empty() {
            "rebase_failed".to_string()
        } else {
            stderr
        },
        ..Default::default()
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ForceCleanupResult {
    pub deleted: bool,
    pub pruned: bool,
}

/// Brute-force cleanup of an unrecoverable merge environment (`TerminalError`,
/// when the preventive abort already failed due to real corruption). Direct
/// physical deletion of the directory (double-checked to never leave
/// `.alethe/merge-envs/`) followed by a best-effort `git worktree prune`. The
/// frontend decides `pruneOnly` vs `requiresRawDeletion` based on
/// `deleted`/`pruned`.
#[tauri::command]
pub async fn merge_force_cleanup(
    repo: String,
    env_id: String,
) -> Result<ForceCleanupResult, String> {
    run_blocking("merge_force_cleanup", move || {
        merge_force_cleanup_inner(repo, env_id)
    })
    .await
}

pub(crate) fn merge_force_cleanup_inner(
    repo: String,
    env_id: String,
) -> Result<ForceCleanupResult, String> {
    let root = repository_root(&repo)?;
    validate_env_id(&env_id)?;
    let envs_base = merge_envs_dir(&root);
    let env = env_dir(&root, &env_id);

    let deleted = if !env.exists() {
        true
    } else {
        let canon_base = envs_base
            .canonicalize()
            .map_err(|_| "invalid_merge_env_path".to_string())?;
        let canon_env = env
            .canonicalize()
            .map_err(|_| "invalid_merge_env_path".to_string())?;
        if !canon_env.starts_with(&canon_base) {
            return Err("invalid_merge_env_path".to_string());
        }
        std::fs::remove_dir_all(&canon_env).is_ok()
    };

    let pruned = checked_output(&root, &["worktree", "prune"]).is_ok();
    let _ = std::fs::remove_file(meta_path(&root, &env_id));

    Ok(ForceCleanupResult { deleted, pruned })
}

/// Destroys the ephemeral environment without integrating anything.
#[tauri::command]
pub async fn merge_abort(repo: String, env_id: String) -> Result<(), String> {
    run_blocking("merge_abort", move || merge_abort_inner(repo, env_id)).await
}

pub(crate) fn merge_abort_inner(repo: String, env_id: String) -> Result<(), String> {
    let root = repository_root(&repo)?;
    validate_env_id(&env_id)?;
    let env = env_dir(&root, &env_id);
    let meta = read_meta(&root, &env_id).ok();

    let env_arg = git_arg(&env);
    let _ = git_command(&root, &["worktree", "remove", "--force", &env_arg]);
    let _ = git_command(&root, &["branch", "-D", &format!("alethe/merge-{env_id}")]);
    let _ = std::fs::remove_file(meta_path(&root, &env_id));

    if let Some(meta) = meta {
        emit("MergeAborted", &meta, serde_json::json!({}));
    }
    Ok(())
}

#[cfg(test)]
mod tests;
