use super::*;
use crate::git::merge_analyzer::tests::conflicting_repo;
use std::fs;
use std::path::PathBuf;

// Tests call the synchronous logic directly, no need for an async runtime
// — the async `#[tauri::command]`s above are just thin wrappers in
// `spawn_blocking`. Explicit shadowing wins over the `use super::*`
// above without conflict (Rust's standard name-resolution rule).
use super::merge_abort_inner as merge_abort;
use super::merge_finalize_inner as merge_finalize;
use super::merge_force_cleanup_inner as merge_force_cleanup;
use super::merge_preflight_abort_inner as merge_preflight_abort;
use super::merge_prepare_inner as merge_prepare;
use super::merge_rebase_onto_target_inner as merge_rebase_onto_target;

#[test]
fn full_cycle_conflict_resolution_validation_and_ff() {
    let (root, root_str) = conflicting_repo();
    // Integration target: agent-a needs to be checked out in the repo.
    checked_output(&root, &["checkout", "agent-a"]).unwrap();

    let env = merge_prepare(root_str.clone(), "agent-b".into(), "agent-a".into(), None).unwrap();
    assert!(!env.clean);
    assert_eq!(env.conflicts.len(), 1);
    let env_path = PathBuf::from(&env.path);
    // Minimal context prompt exists and locks the scope.
    let prompt = fs::read_to_string(env.prompt_path.as_ref().unwrap()).unwrap();
    assert!(prompt.contains("shared.ts"));
    assert!(prompt.contains("NEVER implement"));
    // The file has real conflict markers.
    let conflicted = fs::read_to_string(env_path.join("shared.ts")).unwrap();
    assert!(conflicted.contains("<<<<<<<"));

    // Finalize BEFORE resolving → blocked on markers, environment preserved.
    let blocked = merge_finalize(root_str.clone(), env.id.clone(), vec![], None, None).unwrap();
    assert!(!blocked.merged);
    assert_eq!(blocked.stage, "conflict_markers");
    assert!(env_path.is_dir());

    // "Agent" resolves preserving both intentions.
    fs::write(
        env_path.join("shared.ts"),
        "export const value = 'from-a+from-b'\n",
    )
    .unwrap();

    // Validation that fails → merge blocked, environment preserved.
    let failed = merge_finalize(
        root_str.clone(),
        env.id.clone(),
        vec!["exit 1".into()],
        None,
        None,
    )
    .unwrap();
    assert!(!failed.merged);
    assert!(failed.stage.starts_with("validation:"));
    assert!(env_path.is_dir());

    // Validation that passes → commit + ff on agent-a + teardown.
    let ok = merge_finalize(
        root_str.clone(),
        env.id.clone(),
        vec!["echo ok".into()],
        None,
        None,
    )
    .unwrap();
    assert!(
        ok.merged,
        "expected a merge, got: {} / {}",
        ok.stage, ok.output
    );
    assert!(!env_path.exists());
    let merged = fs::read_to_string(root.join("shared.ts")).unwrap();
    assert!(merged.contains("from-a+from-b"));
    // other.rs came along from branch B in the merge.
    let other = fs::read_to_string(root.join("other.rs")).unwrap();
    assert!(other.contains("from_b"));
    // ALETHE_CONFLICT.md (the ephemeral prompt) must never leak into the
    // final commit — real regression: `git add -A` staged the file
    // BEFORE it was removed from disk, so deleting it afterward didn't
    // undo the stage and it still ended up in the commit (fixed: removal
    // now happens before `add -A`).
    assert!(!root.join("ALETHE_CONFLICT.md").exists());
    // Temporary branch removed.
    let branches = checked_output(&root, &["branch", "--list", "alethe/merge-*"]).unwrap();
    assert!(String::from_utf8_lossy(&branches.stdout).trim().is_empty());

    fs::remove_dir_all(root).unwrap();
}

#[test]
fn clean_merge_skips_agent_and_integrates() {
    let (root, root_str) = conflicting_repo();
    // main is an ancestor of agent-a → merge is clean right away.
    let env = merge_prepare(root_str.clone(), "agent-a".into(), "main".into(), None).unwrap();
    assert!(env.clean);
    assert!(env.prompt_path.is_none());
    let ok = merge_finalize(root_str.clone(), env.id, vec!["echo ok".into()], None, None).unwrap();
    assert!(
        ok.merged,
        "expected a merge, got: {} / {}",
        ok.stage, ok.output
    );
    let value = fs::read_to_string(root.join("shared.ts")).unwrap();
    assert!(value.contains("from-a"));
    fs::remove_dir_all(root).unwrap();
}

/// Real bug, confirmed live with a real OpenCode agent: a branch WITHOUT
/// any commit relative to the target (`git merge --ff-only` responds
/// "Already up to date", exit 0) made `merge_finalize_inner` return
/// `merged: true` all the same — the UI showed "Merge complete" without
/// `main` advancing even a single commit. Locks in this fix: a branch
/// created from `main`, with no changes at all, needs to honestly report
/// that there's nothing to integrate.
#[test]
fn finalize_reports_nothing_to_integrate_for_branch_without_changes() {
    let (root, root_str) = conflicting_repo();
    // New branch, created on top of `main`, with no commit of its own.
    checked_output(&root, &["checkout", "-b", "agent-empty"]).unwrap();
    checked_output(&root, &["checkout", "main"]).unwrap();

    let env = merge_prepare(root_str.clone(), "agent-empty".into(), "main".into(), None).unwrap();
    assert!(env.clean);
    let outcome =
        merge_finalize(root_str.clone(), env.id, vec!["echo ok".into()], None, None).unwrap();
    assert!(
        !outcome.merged,
        "should not report a merge — nothing changed: {} / {}",
        outcome.stage, outcome.output
    );
    assert_eq!(outcome.stage, "nothing_to_integrate");
    // Ephemeral environment preserved (same rule as the other blocked
    // stages) — no teardown for a "merge" that didn't happen.
    assert!(PathBuf::from(&env.path).is_dir());

    fs::remove_dir_all(root).unwrap();
}

#[test]
fn preflight_abort_is_a_safe_noop_when_nothing_in_progress() {
    let (root, root_str) = conflicting_repo();
    let env = merge_prepare(root_str.clone(), "agent-b".into(), "agent-a".into(), None).unwrap();
    // Nothing in progress — should not fail even without a pending merge/rebase.
    merge_preflight_abort(root_str.clone(), env.id.clone()).unwrap();
    merge_abort(root_str, env.id).unwrap();
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn rebase_onto_target_recovers_from_concurrent_commit_on_target() {
    let (root, root_str) = conflicting_repo();
    checked_output(&root, &["checkout", "agent-a"]).unwrap();

    // Normal conflict between agent-b and agent-a, like in the full cycle.
    let env = merge_prepare(root_str.clone(), "agent-b".into(), "agent-a".into(), None).unwrap();
    assert!(!env.clean);
    let env_path = PathBuf::from(&env.path);

    // "Agent" resolves preserving both intentions.
    fs::write(
        env_path.join("shared.ts"),
        "export const value = 'from-a+from-b'\n",
    )
    .unwrap();

    // CONCURRENT commit on agent-a (the target) — simulates another
    // integration that advanced the branch while the merge was in
    // progress. Needs to be in a different file so it doesn't also
    // generate a rebase conflict.
    fs::write(root.join("concurrent.txt"), "concurrent commit\n").unwrap();
    checked_output(&root, &["add", "concurrent.txt"]).unwrap();
    checked_output(&root, &["commit", "-m", "concurrent commit"]).unwrap();

    // Finalize now fails due to divergence, not markers/validation.
    let diverged = merge_finalize(
        root_str.clone(),
        env.id.clone(),
        vec!["echo ok".into()],
        None,
        None,
    )
    .unwrap();
    assert!(!diverged.merged);
    assert_eq!(diverged.stage, "branch_diverged");
    assert!(env_path.is_dir(), "environment must be preserved for retry");

    // Preventive abort (Manual Retry) — nothing in progress yet, no-op ok.
    merge_preflight_abort(root_str.clone(), env.id.clone()).unwrap();

    // Rebase onto the target's new tip — no conflict (different file).
    let rebased = merge_rebase_onto_target(root_str.clone(), env.id.clone()).unwrap();
    assert_eq!(rebased.stage, "rebase_ok", "output: {}", rebased.output);

    // Reintegrates — the ff-only should work now.
    let ok = merge_finalize(
        root_str.clone(),
        env.id.clone(),
        vec!["echo ok".into()],
        None,
        None,
    )
    .unwrap();
    assert!(
        ok.merged,
        "expected a merge, got: {} / {}",
        ok.stage, ok.output
    );

    // Critical assertion: the concurrent commit is present in the final target.
    assert!(root.join("concurrent.txt").is_file());
    let merged = fs::read_to_string(root.join("shared.ts")).unwrap();
    assert!(merged.contains("from-a+from-b"));

    fs::remove_dir_all(root).unwrap();
}

#[test]
fn force_cleanup_deletes_and_prunes_then_is_idempotent() {
    let (root, root_str) = conflicting_repo();
    let env = merge_prepare(root_str.clone(), "agent-b".into(), "agent-a".into(), None).unwrap();
    let env_path = PathBuf::from(&env.path);
    assert!(env_path.is_dir());

    let result = merge_force_cleanup(root_str.clone(), env.id.clone()).unwrap();
    assert!(result.deleted);
    assert!(result.pruned);
    assert!(!env_path.exists());

    // Running again (folder already gone) still reports success — this is
    // exactly the `pruneOnly` scenario the frontend catalogs as orphaned.
    let again = merge_force_cleanup(root_str.clone(), env.id).unwrap();
    assert!(again.deleted);

    fs::remove_dir_all(root).unwrap();
}

#[test]
fn abort_destroys_environment() {
    let (root, root_str) = conflicting_repo();
    let env = merge_prepare(root_str.clone(), "agent-b".into(), "agent-a".into(), None).unwrap();
    let env_path = PathBuf::from(&env.path);
    assert!(env_path.is_dir());
    merge_abort(root_str.clone(), env.id.clone()).unwrap();
    assert!(!env_path.exists());
    // Forged id is rejected.
    assert!(merge_abort(root_str, "../evil".into()).is_err());
    fs::remove_dir_all(root).unwrap();
}
