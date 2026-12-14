use super::*;
use std::fs;
use std::time::{SystemTime, UNIX_EPOCH};

use super::worktree_cleanup_inner as worktree_cleanup;
use super::worktree_fetch_branch_inner as worktree_fetch_branch;
use super::worktree_list_inner as worktree_list;
use super::worktree_provision_inner as worktree_provision;
use super::worktree_remove_inner as worktree_remove;
use super::worktree_unlock_inner as worktree_unlock;

fn temp_repo() -> PathBuf {
    let suffix = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let root = std::env::temp_dir().join(format!("alethe-worktrees-{suffix}"));
    fs::create_dir_all(&root).unwrap();
    let run = |args: &[&str]| checked_output(&root, args).unwrap();
    run(&["init"]);
    run(&["config", "user.name", "Alethe Test"]);
    run(&["config", "user.email", "alethe@example.invalid"]);
    fs::write(root.join("file.txt"), "one\n").unwrap();
    run(&["add", "file.txt"]);
    run(&["commit", "-m", "init"]);
    root
}

#[test]
fn rejects_unsafe_ids() {
    assert!(sanitize_id("../evil").is_err());
    assert!(sanitize_id("a/b").is_err());
    assert!(sanitize_id("has space").is_err());
    assert!(sanitize_id("").is_err());
    assert!(sanitize_id("agent-01_x").is_ok());
}

#[test]
fn fetch_branch_brings_local_copy_work_into_main_repo() {
    let root = temp_repo();
    let root_str = root.to_string_lossy().into_owned();

    let lc =
        worktree_provision(root_str.clone(), "fetchme".into(), WorktreeMode::LocalCopy).unwrap();
    let env = Path::new(&lc.path);

    fs::write(env.join("file.txt"), "changed in copy\n").unwrap();
    checked_output(env, &["config", "user.name", "Alethe Test"]).unwrap();
    checked_output(env, &["config", "user.email", "alethe@example.invalid"]).unwrap();
    checked_output(env, &["commit", "-am", "copy work"]).unwrap();

    let missing = git_command(
        &root,
        &["rev-parse", "--verify", "refs/heads/alethe/agent-fetchme"],
    )
    .unwrap();
    assert!(
        !missing.status.success(),
        "branch should not exist before the fetch"
    );

    worktree_fetch_branch(root_str.clone(), "fetchme".into()).unwrap();
    let present = git_command(
        &root,
        &["rev-parse", "--verify", "refs/heads/alethe/agent-fetchme"],
    )
    .unwrap();
    assert!(
        present.status.success(),
        "branch devia existir após o fetch"
    );

    // GitWorktree: no-op ok. Inexistente: erro limpo.
    let wt =
        worktree_provision(root_str.clone(), "wtnoop".into(), WorktreeMode::GitWorktree).unwrap();
    assert_eq!(wt.mode, WorktreeMode::GitWorktree);
    worktree_fetch_branch(root_str.clone(), "wtnoop".into()).unwrap();
    assert!(worktree_fetch_branch(root_str.clone(), "nope".into()).is_err());

    worktree_remove(root_str.clone(), "fetchme".into(), true).unwrap();
    worktree_remove(root_str, "wtnoop".into(), true).unwrap();
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn commit_pending_commits_untracked_and_modified_work() {
    use super::worktree_commit_pending_inner as worktree_commit_pending;

    let root = temp_repo();
    let root_str = root.to_string_lossy().into_owned();
    let wt = worktree_provision(root_str.clone(), "op1".into(), WorktreeMode::GitWorktree).unwrap();
    let env = Path::new(&wt.path);
    checked_output(env, &["config", "user.name", "Alethe Test"]).unwrap();
    checked_output(env, &["config", "user.email", "alethe@example.invalid"]).unwrap();

    // Nothing pending yet — no-op, no new commit.
    assert!(!worktree_commit_pending(root_str.clone(), "op1".into()).unwrap());
    let before = git_command(env, &["rev-parse", "HEAD"]).unwrap();

    // Agent "forgot" to commit: new untracked file.
    fs::write(env.join("README.md"), "agent work\n").unwrap();
    assert!(worktree_commit_pending(root_str.clone(), "op1".into()).unwrap());

    let after = git_command(env, &["rev-parse", "HEAD"]).unwrap();
    assert_ne!(before.stdout, after.stdout, "should have a new commit");
    let status = checked_output(env, &["status", "--porcelain"]).unwrap();
    assert!(
        String::from_utf8_lossy(&status.stdout).trim().is_empty(),
        "worktree should be clean after the commit"
    );

    // Repeat with no change: no-op again.
    assert!(!worktree_commit_pending(root_str.clone(), "op1".into()).unwrap());

    assert!(worktree_commit_pending(root_str.clone(), "nope".into()).is_err());

    worktree_remove(root_str, "op1".into(), true).unwrap();
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn pending_changes_lists_without_mutating_and_commit_worktree_uses_chosen_message() {
    use super::worktree_commit_worktree_inner as worktree_commit_worktree;
    use super::worktree_pending_changes_inner as worktree_pending_changes;

    let root = temp_repo();
    let root_str = root.to_string_lossy().into_owned();
    let wt = worktree_provision(root_str.clone(), "op2".into(), WorktreeMode::GitWorktree).unwrap();
    let env = Path::new(&wt.path);
    checked_output(env, &["config", "user.name", "Alethe Test"]).unwrap();
    checked_output(env, &["config", "user.email", "alethe@example.invalid"]).unwrap();

    assert!(worktree_pending_changes(root_str.clone(), "op2".into())
        .unwrap()
        .is_empty());

    fs::write(env.join("README.md"), "agent work\n").unwrap();
    let pending = worktree_pending_changes(root_str.clone(), "op2".into()).unwrap();
    assert_eq!(pending.len(), 1);
    assert_eq!(pending[0].path, "README.md");
    assert_eq!(pending[0].status, "??");
    // Listing must not touch anything — still untracked, no new commit.
    let status_after_list = checked_output(env, &["status", "--porcelain"]).unwrap();
    assert!(!String::from_utf8_lossy(&status_after_list.stdout)
        .trim()
        .is_empty());

    assert!(
        worktree_commit_worktree(root_str.clone(), "op2".into(), "real work summary".into())
            .unwrap()
    );
    let log = git_command(env, &["log", "-1", "--format=%s"]).unwrap();
    assert_eq!(
        String::from_utf8_lossy(&log.stdout).trim(),
        "real work summary"
    );
    assert!(worktree_pending_changes(root_str.clone(), "op2".into())
        .unwrap()
        .is_empty());

    // Blank message falls back to the generic text instead of failing the commit.
    fs::write(env.join("README.md"), "one more change\n").unwrap();
    assert!(worktree_commit_worktree(root_str.clone(), "op2".into(), "   ".into()).unwrap());
    let log2 = git_command(env, &["log", "-1", "--format=%s"]).unwrap();
    assert_eq!(
        String::from_utf8_lossy(&log2.stdout).trim(),
        "Agent work (auto-commit before integration)"
    );

    worktree_remove(root_str, "op2".into(), true).unwrap();
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn infra_files_never_show_up_pending_and_never_get_committed() {
    use super::worktree_commit_worktree_inner as worktree_commit_worktree;
    use super::worktree_pending_changes_inner as worktree_pending_changes;

    let root = temp_repo();
    let root_str = root.to_string_lossy().into_owned();
    let wt = worktree_provision(root_str.clone(), "op3".into(), WorktreeMode::GitWorktree).unwrap();
    let env = Path::new(&wt.path);
    checked_output(env, &["config", "user.name", "Alethe Test"]).unwrap();
    checked_output(env, &["config", "user.email", "alethe@example.invalid"]).unwrap();

    // Only Alethe infrastructure pending (GSD plugin + OpenCode config
    // auto-written on spawn) — no real agent work.
    fs::create_dir_all(env.join(".opencode").join("plugins")).unwrap();
    fs::write(
        env.join(".opencode")
            .join("plugins")
            .join("alethe-gsd-state.ts"),
        "// alethe-managed: v1\n",
    )
    .unwrap();
    fs::create_dir_all(env.join(".planning")).unwrap();
    fs::write(env.join(".planning").join("goal.md"), "goal\n").unwrap();
    fs::write(env.join("opencode.json"), "{}\n").unwrap();

    assert!(
        worktree_pending_changes(root_str.clone(), "op3".into())
            .unwrap()
            .is_empty(),
        "Alethe infrastructure files must not show up as pending"
    );
    assert!(
        !worktree_commit_worktree(root_str.clone(), "op3".into(), "infra only".into()).unwrap(),
        "with no real work, no commit should be created"
    );

    // Mix of infra + real work: only the real part enters the list and the commit.
    fs::write(env.join("README.md"), "real work\n").unwrap();
    let pending = worktree_pending_changes(root_str.clone(), "op3".into()).unwrap();
    assert_eq!(pending.len(), 1);
    assert_eq!(pending[0].path, "README.md");

    assert!(worktree_commit_worktree(root_str.clone(), "op3".into(), "summary".into()).unwrap());
    let committed = checked_output(env, &["show", "--stat", "--format=", "HEAD"]).unwrap();
    let committed_files = String::from_utf8_lossy(&committed.stdout);
    assert!(committed_files.contains("README.md"));
    assert!(!committed_files.contains("opencode.json"));
    assert!(!committed_files.contains(".planning"));
    assert!(!committed_files.contains(".opencode"));
    // Infra stays untracked (never committed), nothing else broken.
    let final_status = checked_output(env, &["status", "--porcelain"]).unwrap();
    assert!(String::from_utf8_lossy(&final_status.stdout).contains("opencode.json"));

    worktree_remove(root_str, "op3".into(), true).unwrap();
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn provisions_lists_and_removes_both_modes() {
    let root = temp_repo();
    let root_str = root.to_string_lossy().into_owned();

    let wt = worktree_provision(root_str.clone(), "wt1".into(), WorktreeMode::GitWorktree).unwrap();
    assert_eq!(wt.mode, WorktreeMode::GitWorktree);
    assert!(Path::new(&wt.path).join(".git").is_file());

    let lc = worktree_provision(root_str.clone(), "lc1".into(), WorktreeMode::LocalCopy).unwrap();
    assert_eq!(lc.mode, WorktreeMode::LocalCopy);
    assert!(Path::new(&lc.path).join(".git").is_dir());

    let listed = worktree_list(root_str.clone()).unwrap();
    assert_eq!(listed.len(), 2);

    // Reprovisioning the same id should fail (destination already exists).
    assert!(worktree_provision(root_str.clone(), "wt1".into(), WorktreeMode::GitWorktree).is_err());

    worktree_remove(root_str.clone(), "wt1".into(), false).unwrap();
    worktree_remove(root_str.clone(), "lc1".into(), false).unwrap();
    assert_eq!(worktree_list(root_str.clone()).unwrap().len(), 0);

    worktree_cleanup(root_str).unwrap();
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn worktree_remove_reports_admin_lock_reason_without_retry() {
    let root = temp_repo();
    let root_str = root.to_string_lossy().into_owned();

    let wt = worktree_provision(
        root_str.clone(),
        "ambiente-a".into(),
        WorktreeMode::GitWorktree,
    )
    .unwrap();

    // Real administrative lock via `git worktree lock --reason`, like a
    // user would do outside Alethe.
    checked_output(
        &root,
        &[
            "worktree",
            "lock",
            "--reason",
            "Aguardando homologacao",
            &wt.path,
        ],
    )
    .unwrap();

    let error = worktree_remove(root_str.clone(), "ambiente-a".into(), true).unwrap_err();
    assert_eq!(error, "admin_locked:Aguardando homologacao");

    worktree_unlock(root_str.clone(), "ambiente-a".into()).unwrap();
    worktree_remove(root_str.clone(), "ambiente-a".into(), true).unwrap();
    assert_eq!(worktree_list(root_str).unwrap().len(), 0);

    fs::remove_dir_all(root).unwrap();
}

// Manual e2e: `cargo test --lib worktrees::tests::opencode_e2e -- --ignored --nocapture`.
#[cfg(test)]
mod opencode_e2e {
    use super::temp_repo;
    use crate::git::worktrees::WorktreeMode;
    use crate::git::worktrees::{
        worktree_list_inner as worktree_list, worktree_provision_inner as worktree_provision,
        worktree_remove_inner as worktree_remove,
    };
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::process::{Command, Stdio};
    use std::time::{SystemTime, UNIX_EPOCH};

    fn opencode_binary() -> Option<PathBuf> {
        crate::agents::cli_resolver::find_windows_cli_launcher("opencode")
    }

    const FREE_MODEL: &str = "opencode/deepseek-v4-flash-free";

    fn task_pool() -> Vec<(&'static str, &'static str, &'static str)> {
        vec![
                (
                    "Create a file named resultado.txt containing exactly the word ALFA (uppercase, nothing else). Do not ask for confirmation, just create it.",
                    "resultado.txt",
                    "ALFA",
                ),
                (
                    "Create a file named resultado.txt containing exactly the word BETA (uppercase, nothing else). Do not ask for confirmation, just create it.",
                    "resultado.txt",
                    "BETA",
                ),
                (
                    "Create a file named resultado.txt containing exactly the word GAMA (uppercase, nothing else). Do not ask for confirmation, just create it.",
                    "resultado.txt",
                    "GAMA",
                ),
            ]
    }

    fn pick_pseudo_random<T: Copy>(pool: &[T], salt: u128) -> T {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos()
            .wrapping_add(salt);
        pool[(nanos as usize) % pool.len()]
    }

    struct OpenCodeRunOutcome {
        session_id: String,
        raw_events: Vec<serde_json::Value>,
    }

    /// Runs `opencode run` non-interactively, without --pure (graphify needs
    /// to show up), with --auto (approves permissions without stalling the
    /// script), and captures the --format json stream line by line.
    fn run_opencode(
        bin: &Path,
        cwd: &Path,
        prompt: &str,
        session_id: Option<&str>,
    ) -> Result<OpenCodeRunOutcome, String> {
        let mut cmd = Command::new(bin);
        cmd.current_dir(cwd)
            .args(["run", "--format", "json", "--auto", "-m", FREE_MODEL]);
        if let Some(id) = session_id {
            cmd.args(["--session", id]);
        }
        cmd.arg(prompt);
        cmd.stdout(Stdio::piped());
        cmd.stderr(Stdio::piped());

        let output = cmd
            .output()
            .map_err(|e| format!("failed to run opencode: {e}"))?;
        if !output.status.success() {
            return Err(format!(
                "opencode run saiu com codigo {:?}\nstderr: {}\nstdout (ultimos 2000 chars): {}",
                output.status.code(),
                String::from_utf8_lossy(&output.stderr),
                String::from_utf8_lossy(&output.stdout)
                    .chars()
                    .rev()
                    .take(2000)
                    .collect::<String>()
                    .chars()
                    .rev()
                    .collect::<String>()
            ));
        }

        let mut raw_events = Vec::new();
        let mut session_id_found: Option<String> = None;
        for line in String::from_utf8_lossy(&output.stdout).lines() {
            let line = line.trim();
            if line.is_empty() {
                continue;
            }
            let Ok(value) = serde_json::from_str::<serde_json::Value>(line) else {
                continue;
            };
            if session_id_found.is_none() {
                if let Some(sid) = value.get("sessionID").and_then(|v| v.as_str()) {
                    session_id_found = Some(sid.to_string());
                }
            }
            raw_events.push(value);
        }

        let session_id = session_id_found
            .ok_or_else(|| "sessionID nunca apareceu no stream de eventos".to_string())?;
        Ok(OpenCodeRunOutcome {
            session_id,
            raw_events,
        })
    }

    #[test]
    #[ignore]
    fn parallel_opencode_agents_respect_worktree_isolation_and_session_continuity() {
        let Some(bin) = opencode_binary() else {
            eprintln!(
                "[e2e] opencode not found on PATH, skipping (install the CLI to run this test)"
            );
            return;
        };

        const N: usize = 2; // paralelismo real, mas contido (custo/tempo de rede).
        let root = temp_repo();
        let root_str = root.to_string_lossy().into_owned();

        let pool = task_pool();

        // 1) Provision N worktrees.
        let mut worktrees = Vec::new();
        for i in 0..N {
            let agent_id = format!("e2e-{i}");
            let wt = worktree_provision(
                root_str.clone(),
                agent_id.clone(),
                WorktreeMode::GitWorktree,
            )
            .expect("worktree_provision failed");
            let wt_path = PathBuf::from(&wt.path);

            let _ = crate::projects::graphify::graphify_opencode_config_write_inner(
                wt_path.to_string_lossy().into_owned(),
                None,
            );
            let (prompt, expected_file, expected_content) =
                pick_pseudo_random(&pool, i as u128 * 7919);
            worktrees.push((agent_id, wt_path, prompt, expected_file, expected_content));
        }

        // 2) Run the N `opencode run` processes truly in parallel.
        let handles: Vec<_> = worktrees
            .iter()
            .map(|(agent_id, wt_path, prompt, _, _)| {
                let bin = bin.clone();
                let wt_path = wt_path.clone();
                let prompt = prompt.to_string();
                let agent_id = agent_id.clone();
                std::thread::spawn(move || {
                    let result = run_opencode(&bin, &wt_path, &prompt, None);
                    (agent_id, result)
                })
            })
            .collect();

        let mut outcomes = std::collections::HashMap::new();
        for h in handles {
            let (agent_id, result) = h
                .join()
                .expect("thread do opencode paralelo entrou em pânico");
            match result {
                Ok(outcome) => {
                    outcomes.insert(agent_id, outcome);
                }
                Err(e) => panic!("agent {agent_id} failed: {e}"),
            }
        }

        //    no repo principal.
        for (agent_id, wt_path, _, expected_file, expected_content) in &worktrees {
            let own_file = wt_path.join(expected_file);
            assert!(
                own_file.is_file(),
                "agente {agent_id} devia ter criado {expected_file} na própria worktree"
            );
            let content = fs::read_to_string(&own_file).unwrap_or_default();
            assert!(
                    content.contains(expected_content),
                    "{expected_file} content from agent {agent_id} does not match the expected ({expected_content}): {content:?}"
                );

            for (other_id, other_path, _, _, other_expected_content) in &worktrees {
                if other_id == agent_id || expected_content == other_expected_content {
                    continue;
                }
                let other_file = other_path.join(expected_file);
                if !other_file.is_file() {
                    continue;
                }
                let other_content = fs::read_to_string(&other_file).unwrap_or_default();
                assert!(
                        !other_content.contains(expected_content),
                        "vazamento: conteúdo do agente {agent_id} ({expected_content}) apareceu na worktree do agente {other_id}"
                    );
            }
            assert!(
                !root.join(expected_file).is_file(),
                "leak: agent {agent_id} file showed up in the main repo (outside any worktree)"
            );
        }

        for (agent_id, wt_path, _, _, _) in &worktrees {
            let outcome = outcomes.get(agent_id).unwrap();
            let resumed = run_opencode(
                &bin,
                wt_path,
                "Confirm quickly: which file did you just create?",
                Some(&outcome.session_id),
            )
            .unwrap_or_else(|e| panic!("session resume failed for agent {agent_id}: {e}"));
            assert_eq!(
                    resumed.session_id, outcome.session_id,
                    "resume with --session {} should continue the SAME session for agent {agent_id}, not create a new one",
                    outcome.session_id
                );
            assert!(
                !resumed.raw_events.is_empty(),
                "session resume for agent {agent_id} produced no events"
            );
        }

        for (agent_id, _, _, _, _) in &worktrees {
            worktree_remove(root_str.clone(), agent_id.clone(), true)
                .unwrap_or_else(|e| panic!("worktree_remove failed for agent {agent_id}: {e}"));
        }
        assert_eq!(
            worktree_list(root_str).unwrap().len(),
            0,
            "nenhuma worktree deveria sobrar depois da limpeza"
        );

        fs::remove_dir_all(root).unwrap();
    }
}
