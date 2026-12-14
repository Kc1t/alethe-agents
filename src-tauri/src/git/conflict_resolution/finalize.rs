//! The validation gate and the final commit/integration of a merge environment.

use super::env::{emit, env_dir, meta_path, read_meta, validate_env_id, PROMPT_FILE};
use super::{MergeMeta, MergeOutcome};
use crate::git::control::{checked_output, git_command, repository_root};
use crate::git::merge_analyzer::unmerged_files;
use crate::git::worktrees::git_arg;
use std::path::Path;

/// Scans the files that were in conflict for leftover forgotten markers.
pub(super) fn leftover_markers(env: &Path, paths: &[String]) -> Vec<String> {
    let mut leftovers = Vec::new();
    for rel in paths {
        let file = env.join(rel);
        let Ok(content) = std::fs::read_to_string(&file) else {
            continue; // binary/removed — the unmerged stage already covers this
        };
        if content
            .lines()
            .any(|line| line.starts_with("<<<<<<<") || line.starts_with(">>>>>>>"))
        {
            leftovers.push(rel.clone());
        }
    }
    leftovers
}

/// Result of `validate_and_stage`: either it's blocked (with a `MergeOutcome`
/// already ready to return to the caller), or it passed and is ready to
/// commit — carrying whether any real validation command actually ran, so the
/// caller can propagate that honestly instead of assuming "validated" when
/// nothing was actually checked.
pub(super) enum StageOutcome {
    /// Blocked (markers, unmerged, or validation failed) — never integrates.
    Blocked(MergeOutcome),
    /// Validated and staged, ready to commit.
    Proceed { ran_any_command: bool },
}

/// Checks markers/unmerged, stages (`add -A`), and runs the Validation
/// Pipeline — WITHOUT committing or integrating. Shared by `merge_validate`
/// (stops here, manual gate) and `merge_finalize` (continues to commit only
/// after this returns `Proceed`).
pub(super) fn validate_and_stage(
    env: &Path,
    meta: &MergeMeta,
    validation_commands: Vec<String>,
) -> Result<StageOutcome, String> {
    // Conflicts not yet resolved (not staged) count as pending.
    let pending = unmerged_files(env)?;
    let markers = leftover_markers(env, &meta.conflict_paths);
    if !markers.is_empty() {
        return Ok(StageOutcome::Blocked(MergeOutcome {
            merged: false,
            stage: "conflict_markers".to_string(),
            output: format!("Conflict markers remaining in: {}", markers.join(", ")),
            ..Default::default()
        }));
    }

    // Remove the prompt BEFORE `add -A` — it can't enter the commit. Removing
    // it AFTER staging doesn't help: `git add -A` already captured its
    // content in the index, and deleting it from disk afterward doesn't undo
    // that stage on its own (it would need another `add -A`/`rm` to reflect
    // the removal) — confirmed live: `ALETHE_CONFLICT.md` leaked into the
    // final commit because of exactly this wrong ordering, in an earlier
    // version of this same code in this session. It also can't be removed
    // any earlier than this, unconditionally (as it was before this gate
    // existed) — it deleted the file on the first periodic poll (every 7s,
    // see `beginResolvingWatch` in the frontend) even while the agent was
    // still typing/confirming the initial prompt.
    let _ = std::fs::remove_file(env.join(PROMPT_FILE));

    checked_output(env, &["add", "-A"])?;
    if !pending.is_empty() {
        // add -A just staged everything; if unmerged files still remain, something is wrong.
        let still = unmerged_files(env)?;
        if !still.is_empty() {
            return Ok(StageOutcome::Blocked(MergeOutcome {
                merged: false,
                stage: "unmerged".to_string(),
                output: format!("Unresolved files: {}", still.join(", ")),
                ..Default::default()
            }));
        }
    }

    // RFC-008 — Validation Pipeline in the merge environment, before integrating.
    let env_path = env.to_string_lossy().into_owned();
    let validation =
        crate::system::validation::run_validation_blocking(env_path, validation_commands)?;
    if !validation.success {
        emit(
            "MergeValidationFailed",
            meta,
            serde_json::json!({ "stage": validation.stage }),
        );
        return Ok(StageOutcome::Blocked(MergeOutcome {
            merged: false,
            stage: format!("validation:{}", validation.stage),
            output: validation.output,
            ..Default::default()
        }));
    }
    emit("MergeValidated", meta, serde_json::json!({}));
    Ok(StageOutcome::Proceed {
        ran_any_command: validation.ran_any_command,
    })
}

pub(crate) fn merge_validate_inner(
    repo: String,
    env_id: String,
    validation_commands: Vec<String>,
) -> Result<MergeOutcome, String> {
    let root = repository_root(&repo)?;
    validate_env_id(&env_id)?;
    let env = env_dir(&root, &env_id);
    if !env.is_dir() {
        return Err("merge_env_not_found".to_string());
    }
    let meta = read_meta(&root, &env_id)?;
    match validate_and_stage(&env, &meta, validation_commands)? {
        StageOutcome::Blocked(outcome) => Ok(outcome),
        StageOutcome::Proceed { ran_any_command } => Ok(MergeOutcome {
            merged: false,
            stage: "validated".to_string(),
            output: if ran_any_command {
                "Validation passed — ready to integrate.".to_string()
            } else {
                "No validation command configured — nothing was checked (not a blocker)."
                    .to_string()
            },
            validation_ran: ran_any_command,
            ..Default::default()
        }),
    }
}

pub(crate) fn merge_finalize_inner(
    repo: String,
    env_id: String,
    validation_commands: Vec<String>,
    health_check_command: Option<String>,
    health_check_path: Option<String>,
) -> Result<MergeOutcome, String> {
    let root = repository_root(&repo)?;
    validate_env_id(&env_id)?;
    let env = env_dir(&root, &env_id);
    if !env.is_dir() {
        return Err("merge_env_not_found".to_string());
    }
    let meta = read_meta(&root, &env_id)?;

    // Revalidates at commit time (idempotent and cheap enough) — covers the
    // case of the user clicking "Integrate" without going through "Validate"
    // first, or something having changed in the environment between the two
    // clicks.
    let ran_any_command = match validate_and_stage(&env, &meta, validation_commands)? {
        StageOutcome::Blocked(outcome) => return Ok(outcome),
        StageOutcome::Proceed { ran_any_command } => ran_any_command,
    };

    // Shield Layer 3 — API Contract Checker (heuristic, best-effort).
    // Never fails the merge: a check error just becomes an empty warning list.
    let contract_warnings =
        crate::projects::contract_check::contract_check(env.to_string_lossy().into_owned())
            .unwrap_or_default();

    // Shield Layer 4 — Health Probe (warning, never blocks): boots the
    // project's start command in the SAME ephemeral environment (never in
    // the user's real worktree) and confirms the app actually responds —
    // and, if it's an Alethe core, that a real terminal works (a
    // write/read round-trip, not just "the process exists").
    // `block_on` is safe here: this function already runs inside a
    // `spawn_blocking` (a thread from tokio's blocking pool, not the async
    // reactor thread), so blocking doesn't stall anything.
    let health_probe_result = health_check_command
        .filter(|cmd| !cmd.trim().is_empty())
        .and_then(|cmd| {
            let path = health_check_path
                .filter(|p| !p.trim().is_empty())
                .unwrap_or_else(|| "/".to_string());
            tokio::runtime::Handle::current()
                .block_on(crate::process::health_probe::health_probe(
                    env.to_string_lossy().into_owned(),
                    cmd,
                    path,
                    8000,
                ))
                .ok()
        });

    let message = format!("merge(alethe): {} -> {}", meta.source, meta.target);
    // After a successful merge_rebase_onto_target, the reconciliation already
    // committed everything — nothing is left staged here, and that's expected
    // (HEAD is already the right commit). `diff --cached --quiet`: exit 0 =
    // nothing staged (git prints "nothing to commit" to STDOUT, which
    // checked_output doesn't even capture — checking staged state up front is
    // more robust than trying to match that message).
    let has_staged_changes = git_command(&env, &["diff", "--cached", "--quiet"])
        .map(|output| !output.status.success())
        .unwrap_or(true);
    if has_staged_changes {
        // `ALETHE_CONFLICT.md` sits on disk (untracked) from BEFORE the agent
        // even starts working (written in `merge_prepare`, above) — if the
        // agent finishes the resolution with the common "stage everything and
        // commit" pattern, this file unintentionally leaks into ITS commit
        // (it doesn't even know this file exists). The removal just above
        // (`validate_and_stage`) then ends up staged here as a real removal —
        // and without this check, that alone was enough to create an ENTIRE
        // second commit just to drop 1 support file, visually duplicating
        // each resolution in the graph (the agent's real commit + a generic
        // "merge(alethe): ..." commit with no new information). When the
        // ONLY staged change is exactly this removal and there's already a
        // prior commit on this branch (the agent's), amend it instead of
        // creating a new commit — fast-forward still works the same, since
        // we only use the ephemeral branch's current HEAD to integrate.
        let staged_files = git_command(&env, &["diff", "--cached", "--name-only"])
            .map(|output| {
                String::from_utf8_lossy(&output.stdout)
                    .lines()
                    .map(str::to_string)
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        let only_prompt_file_removed = staged_files == [PROMPT_FILE.to_string()];
        let has_prior_commit = git_command(&env, &["rev-parse", "--verify", "-q", "HEAD"])
            .map(|output| output.status.success())
            .unwrap_or(false);
        if only_prompt_file_removed && has_prior_commit {
            checked_output(&env, &["commit", "--amend", "--no-edit"])?;
        } else {
            checked_output(&env, &["commit", "-m", &message])?;
        }
    }

    // Integration: the target branch needs to be checked out in the user's
    // repo and the advance must be fast-forward — we never rewrite anything
    // of the user's.
    let head = checked_output(&root, &["symbolic-ref", "--short", "HEAD"])
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();
    if head != meta.target {
        return Ok(MergeOutcome {
            merged: false,
            stage: "target_not_checked_out".to_string(),
            output: format!(
                "The target branch '{}' is not checked out in the repository (current: '{}'). Check it out and finalize again.",
                meta.target, head
            ),
            ..Default::default()
        });
    }
    let branch = format!("alethe/merge-{env_id}");
    // Real bug, confirmed live with a real agent (a branch with no commit
    // relative to the target — nothing was committed above because there was
    // no change at all): without this check, `git merge --ff-only` responds
    // "Already up to date" with exit 0 (success!) even without moving `main`
    // NOR A SINGLE commit — and the code carried on to the end returning
    // `merged: true`. The UI showed "Merge complete" with a real toast, the
    // card turned "Integrated", but `main` never advanced. Compares the
    // ephemeral branch's HEAD with the target's HEAD BEFORE attempting the
    // fast-forward: if they're identical, there's nothing new to integrate —
    // report honestly instead of faking success.
    let branch_sha = git_command(&env, &["rev-parse", "HEAD"])
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();
    let target_sha = git_command(&root, &["rev-parse", "HEAD"])
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();
    if !branch_sha.is_empty() && branch_sha == target_sha {
        return Ok(MergeOutcome {
            merged: false,
            stage: "nothing_to_integrate".to_string(),
            output:
                "Nothing to integrate — the agent's branch has no changes relative to the target branch."
                    .to_string(),
            validation_ran: ran_any_command,
            ..Default::default()
        });
    }
    if let Err(error) = checked_output(&root, &["merge", "--ff-only", &branch]) {
        // Distinguishes "the target advanced since merge_prepare" (recoverable
        // via merge_rebase_onto_target) from a generic/hard error — git uses
        // this message (case variations) specifically for ff-only refused due
        // to divergence, not due to corruption or I/O.
        let lower = error.to_lowercase();
        let stage = if lower.contains("not possible to fast-forward")
            || lower.contains("non-fast-forward")
        {
            "branch_diverged"
        } else {
            "integration"
        };
        return Ok(MergeOutcome {
            merged: false,
            stage: stage.to_string(),
            output: error,
            ..Default::default()
        });
    }

    // Teardown: worktree + temporary branch + metadata.
    let env_arg = git_arg(&env);
    let _ = git_command(&root, &["worktree", "remove", "--force", &env_arg]);
    let _ = git_command(&root, &["branch", "-d", &branch]);
    let _ = std::fs::remove_file(meta_path(&root, &env_id));

    emit(
        "MergeMerged",
        &meta,
        serde_json::json!({ "source": meta.source, "target": meta.target }),
    );

    // The graph is versioned knowledge: automatic post-integration snapshot
    // (best-effort — with no graph in the repo, it's simply skipped). Ties
    // RFC-004 ↔ RFC-006 together.
    let _ = crate::projects::graphify::graphify_snapshot_inner(
        root.to_string_lossy().into_owned(),
        meta.project_id.clone(),
    );

    Ok(MergeOutcome {
        merged: true,
        stage: "merged".to_string(),
        output: message,
        contract_warnings,
        validation_ran: ran_any_command,
        health_probe: health_probe_result,
    })
}
