use super::*;

use super::git_commit_inner as git_commit;
use super::git_diff_inner as git_diff;
use super::git_diff_summary_inner as git_diff_summary;
use super::git_discard_inner as git_discard;
use super::git_init_inner as git_init;
use super::git_stage_inner as git_stage;
use super::git_status_inner as git_status;
use super::git_unstage_inner as git_unstage;
use super::porcelain::validate_paths;
use std::fs;
use std::path::PathBuf;
use std::thread::sleep;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[test]
fn parses_staged_unstaged_untracked_conflict_and_rename() {
    let input = b"M  staged.txt\0 M changed file.txt\0?? new.txt\0UU conflict.txt\0R  renamed.txt\0old.txt\0";
    let (staged, changes, untracked, conflicts) = parse_porcelain(input);
    assert_eq!(staged.len(), 2);
    assert_eq!(staged[1].path, "renamed.txt");
    assert_eq!(staged[1].original_path.as_deref(), Some("old.txt"));
    assert_eq!(changes[0].path, "changed file.txt");
    assert_eq!(untracked[0].path, "new.txt");
    assert_eq!(conflicts[0].path, "conflict.txt");
}

#[test]
fn keeps_both_sides_of_partially_staged_file() {
    let (staged, changes, _, _) = parse_porcelain(b"MM both.txt\0");
    assert_eq!(staged[0].path, "both.txt");
    assert_eq!(changes[0].path, "both.txt");
}

#[test]
fn main_repository_root_resolves_same_root_from_a_linked_worktree() {
    let suffix = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let root = std::env::temp_dir().join(format!("alethe-main-repo-root-{suffix}"));
    fs::create_dir_all(&root).unwrap();
    checked_output(&root, &["init", "-b", "main"]).unwrap();
    checked_output(&root, &["config", "user.name", "Alethe Test"]).unwrap();
    checked_output(&root, &["config", "user.email", "alethe@example.invalid"]).unwrap();
    fs::write(root.join("a.txt"), "a\n").unwrap();
    checked_output(&root, &["add", "-A"]).unwrap();
    checked_output(&root, &["commit", "-m", "base"]).unwrap();

    let worktree = root.join("wt");
    checked_output(
        &root,
        &[
            "worktree",
            "add",
            "-b",
            "agent-branch",
            worktree.to_str().unwrap(),
            "HEAD",
        ],
    )
    .unwrap();

    let from_main = main_repository_root(&root.to_string_lossy()).unwrap();
    let from_worktree = main_repository_root(&worktree.to_string_lossy()).unwrap();
    assert_eq!(
        from_main, from_worktree,
        "deve resolver a mesma raiz principal a partir de qualquer worktree"
    );
    let toplevel_from_worktree = repository_root(&worktree.to_string_lossy()).unwrap();
    assert_ne!(from_worktree, toplevel_from_worktree);

    fs::remove_dir_all(&root).unwrap();
}

#[test]
fn rejects_paths_outside_repository() {
    assert!(validate_paths(&["../secret".to_string()]).is_err());
    assert!(validate_paths(&["..\\secret".to_string()]).is_err());
    // Absolute Unix path: rejected on every platform.
    assert!(validate_paths(&["/etc/secret".to_string()]).is_err());

    #[cfg(windows)]
    assert!(validate_paths(&["C:\\secret".to_string()]).is_err());
    assert!(validate_paths(&["/secret".to_string()]).is_err());
    assert!(validate_paths(&["\\\\server\\share".to_string()]).is_err());
    assert!(validate_paths(&["src/main.rs".to_string()]).is_ok());
    assert!(validate_paths(&["src\\main.rs".to_string()]).is_ok());
}

#[test]
fn performs_stage_unstage_discard_and_commit() {
    let suffix = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let root = std::env::temp_dir().join(format!("alethe-git-control-{suffix}"));
    fs::create_dir_all(&root).unwrap();
    let root_string = root.to_string_lossy().into_owned();
    let run = |args: &[&str]| checked_output(&root, args).unwrap();
    run(&["init"]);
    run(&["config", "user.name", "Alethe Test"]);
    run(&["config", "user.email", "alethe@example.invalid"]);

    fs::write(root.join("tracked.txt"), "one\n").unwrap();
    git_stage(root_string.clone(), vec!["tracked.txt".to_string()]).unwrap();
    assert_eq!(git_status(root_string.clone()).unwrap().staged.len(), 1);
    git_unstage(root_string.clone(), vec!["tracked.txt".to_string()]).unwrap();
    assert_eq!(git_status(root_string.clone()).unwrap().untracked.len(), 1);

    git_stage(root_string.clone(), vec!["tracked.txt".to_string()]).unwrap();
    git_commit(root_string.clone(), "initial".to_string()).unwrap();
    fs::write(root.join("tracked.txt"), "two\n").unwrap();
    assert_eq!(git_status(root_string.clone()).unwrap().changes.len(), 1);
    git_discard(root_string.clone(), vec!["tracked.txt".to_string()], false).unwrap();
    assert_eq!(
        fs::read_to_string(root.join("tracked.txt")).unwrap().trim(),
        "one"
    );

    fs::write(root.join("untracked.txt"), "remove me\n").unwrap();
    git_discard(root_string, vec!["untracked.txt".to_string()], true).unwrap();
    assert!(!root.join("untracked.txt").exists());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn git_init_adopts_existing_files_into_a_first_commit() {
    let root = temp_dir("init-adopt");
    fs::write(root.join("existing.txt"), "already here\n").unwrap();
    let root_string = root.to_string_lossy().into_owned();

    let reported_root = git_init(root_string.clone()).unwrap();
    assert!(!reported_root.starts_with(r"\\?\"));
    assert_eq!(
        fs::canonicalize(&reported_root).unwrap(),
        root.canonicalize().unwrap()
    );

    let status = git_status(root_string).unwrap();
    assert!(!status.repo_root.starts_with(r"\\?\"));
    assert!(status.staged.is_empty() && status.changes.is_empty() && status.untracked.is_empty());
    let log = checked_output(&root, &["log", "--oneline"]).unwrap();
    assert_eq!(String::from_utf8_lossy(&log.stdout).lines().count(), 1);

    fs::remove_dir_all(root).unwrap();
}

#[test]
fn git_init_excludes_heavy_dirs_from_the_first_commit() {
    let root = temp_dir("init-gitignore");
    fs::write(root.join("src.txt"), "real code\n").unwrap();
    fs::create_dir_all(root.join("node_modules").join("some-dep")).unwrap();
    fs::write(
        root.join("node_modules").join("some-dep").join("index.js"),
        "// dep\n",
    )
    .unwrap();
    let root_string = root.to_string_lossy().into_owned();

    git_init(root_string.clone()).unwrap();

    assert!(root.join(".gitignore").is_file());
    let tracked = checked_output(&root, &["ls-tree", "-r", "--name-only", "HEAD"]).unwrap();
    let tracked_names = String::from_utf8_lossy(&tracked.stdout);
    assert!(tracked_names.contains("src.txt"));
    assert!(!tracked_names.contains("node_modules"));

    fs::remove_dir_all(root).unwrap();
}

#[test]
fn git_init_is_idempotent_on_an_existing_repo() {
    let root = temp_dir("init-idempotent");
    checked_output(&root, &["init"]).unwrap();
    checked_output(&root, &["config", "user.name", "Alethe Test"]).unwrap();
    checked_output(&root, &["config", "user.email", "alethe@example.invalid"]).unwrap();
    fs::write(root.join("a.txt"), "a\n").unwrap();
    checked_output(&root, &["add", "-A"]).unwrap();
    checked_output(&root, &["commit", "-m", "first"]).unwrap();

    let root_string = root.to_string_lossy().into_owned();
    git_init(root_string.clone()).unwrap();

    let log = checked_output(&root, &["log", "--oneline"]).unwrap();
    assert_eq!(String::from_utf8_lossy(&log.stdout).lines().count(), 1);

    fs::remove_dir_all(root).unwrap();
}

#[test]
fn git_diff_summary_lists_added_modified_and_renamed_files_between_branches() {
    let root = temp_dir("diff-summary");
    checked_output(&root, &["init", "-b", "main"]).unwrap();
    checked_output(&root, &["config", "user.name", "Alethe Test"]).unwrap();
    checked_output(&root, &["config", "user.email", "alethe@example.invalid"]).unwrap();
    fs::write(root.join("kept.txt"), "same on both\n").unwrap();
    fs::write(root.join("old-name.txt"), "will be renamed\n").unwrap();
    checked_output(&root, &["add", "-A"]).unwrap();
    checked_output(&root, &["commit", "-m", "base"]).unwrap();

    checked_output(&root, &["checkout", "-b", "feature"]).unwrap();
    fs::write(root.join("kept.txt"), "changed on feature\n").unwrap();
    fs::write(root.join("new.txt"), "brand new\n").unwrap();
    checked_output(&root, &["add", "-A"]).unwrap();
    checked_output(&root, &["mv", "old-name.txt", "new-name.txt"]).unwrap();
    checked_output(&root, &["commit", "-m", "feature work"]).unwrap();

    let root_string = root.to_string_lossy().into_owned();
    let entries =
        git_diff_summary(root_string, "feature".to_string(), "main".to_string(), None).unwrap();

    let find = |path: &str| entries.iter().find(|e| e.path == path);
    assert!(find("kept.txt").is_some_and(|e| e.status == "M"));
    assert!(find("new.txt").is_some_and(|e| e.status == "A"));
    assert!(
        find("new-name.txt").is_some(),
        "rename should show up under the new name: {entries:?}"
    );
    assert!(
        find("old-name.txt").is_none(),
        "rename should not duplicate the old name: {entries:?}"
    );

    fs::remove_dir_all(root).unwrap();
}

#[test]
fn git_diff_summary_includes_uncommitted_worktree_changes() {
    let root = temp_dir("diff-summary-uncommitted");
    checked_output(&root, &["init", "-b", "main"]).unwrap();
    checked_output(&root, &["config", "user.name", "Alethe Test"]).unwrap();
    checked_output(&root, &["config", "user.email", "alethe@example.invalid"]).unwrap();
    fs::write(root.join("base.txt"), "base\n").unwrap();
    checked_output(&root, &["add", "-A"]).unwrap();
    checked_output(&root, &["commit", "-m", "base"]).unwrap();
    checked_output(&root, &["checkout", "-b", "feature"]).unwrap();

    let root_string = root.to_string_lossy().into_owned();
    let without_worktree = git_diff_summary(
        root_string.clone(),
        "feature".to_string(),
        "main".to_string(),
        None,
    )
    .unwrap();
    assert!(
        without_worktree.is_empty(),
        "without worktree_path, the commit diff should be empty"
    );

    fs::write(root.join("novo.txt"), "").unwrap();

    fs::create_dir_all(root.join(".planning")).unwrap();
    fs::write(root.join(".planning").join("goal.md"), "").unwrap();
    fs::create_dir_all(root.join(".opencode").join("plugins")).unwrap();
    fs::write(
        root.join(".opencode")
            .join("plugins")
            .join("alethe-gsd-state.ts"),
        "",
    )
    .unwrap();
    fs::write(root.join("opencode.json"), "{}").unwrap();

    let with_worktree = git_diff_summary(
        root_string,
        "feature".to_string(),
        "main".to_string(),
        Some(root.to_string_lossy().into_owned()),
    )
    .unwrap();
    assert!(
        with_worktree.iter().any(|e| e.path == "novo.txt"),
        "with worktree_path, an uncommitted file should show up: {with_worktree:?}"
    );
    assert!(
            with_worktree.iter().all(|e| !e.path.starts_with(".planning/") && !e.path.starts_with(".opencode/") && e.path != "opencode.json"),
            "Alethe infrastructure (.planning/, .opencode/, opencode.json) should never show up: {with_worktree:?}"
        );

    fs::remove_dir_all(root).unwrap();
}

fn temp_dir(label: &str) -> PathBuf {
    let suffix = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let root = std::env::temp_dir().join(format!("alethe-git-control-{label}-{suffix}"));
    fs::create_dir_all(&root).unwrap();
    root
}

#[test]
fn admin_lock_takes_precedence_and_is_never_retried() {
    let root = temp_dir("adminlock");
    checked_output(&root, &["init"]).unwrap();
    fs::write(root.join(".git").join("locked"), "Aguardando homologacao\n").unwrap();

    let start = std::time::Instant::now();
    let error = checked_output(&root, &["status"]).unwrap_err();

    assert!(start.elapsed() < Duration::from_millis(150));
    assert_eq!(error, "admin_locked:Aguardando homologacao");

    fs::remove_dir_all(root).unwrap();
}

#[test]
fn transient_index_lock_is_retried_and_recovers() {
    let root = temp_dir("indexlock");
    checked_output(&root, &["init"]).unwrap();
    let lock_file = root.join(".git").join("index.lock");
    fs::write(&lock_file, b"").unwrap();

    // Simulates another git process briefly holding index.lock — it goes away

    let lock_file_clone = lock_file.clone();
    std::thread::spawn(move || {
        sleep(Duration::from_millis(250));
        let _ = fs::remove_file(&lock_file_clone);
    });

    let result = checked_output(&root, &["status"]);
    assert!(
        result.is_ok(),
        "expected success after the transient lock disappears: {result:?}"
    );

    fs::remove_dir_all(root).unwrap();
}

#[test]
fn git_diff_returns_unstaged_changes() {
    let root = temp_dir("diff-unstaged");
    let root_string = root.to_string_lossy().into_owned();
    checked_output(&root, &["init"]).unwrap();
    checked_output(&root, &["config", "user.name", "Alethe Test"]).unwrap();
    checked_output(&root, &["config", "user.email", "alethe@example.invalid"]).unwrap();
    fs::write(root.join("file.txt"), "line1\n").unwrap();
    checked_output(&root, &["add", "file.txt"]).unwrap();
    checked_output(&root, &["commit", "-m", "initial"]).unwrap();
    fs::write(root.join("file.txt"), "line1\nline2\n").unwrap();

    let diff = git_diff(root_string.clone(), "file.txt".to_string(), false).unwrap();
    assert!(diff.contains("+line2"), "diff must contain the added line");

    fs::remove_dir_all(root).unwrap();
}

#[test]
fn git_diff_returns_staged_changes() {
    let root = temp_dir("diff-staged");
    let root_string = root.to_string_lossy().into_owned();
    checked_output(&root, &["init"]).unwrap();
    checked_output(&root, &["config", "user.name", "Alethe Test"]).unwrap();
    checked_output(&root, &["config", "user.email", "alethe@example.invalid"]).unwrap();
    fs::write(root.join("file.txt"), "line1\n").unwrap();
    checked_output(&root, &["add", "file.txt"]).unwrap();
    checked_output(&root, &["commit", "-m", "initial"]).unwrap();
    fs::write(root.join("file.txt"), "line1\nline2\n").unwrap();
    checked_output(&root, &["add", "file.txt"]).unwrap();

    let diff = git_diff(root_string.clone(), "file.txt".to_string(), true).unwrap();
    assert!(
        diff.contains("+line2"),
        "staged diff must contain the added line"
    );

    fs::remove_dir_all(root).unwrap();
}

#[test]
fn git_diff_rejects_binary_file() {
    let root = temp_dir("diff-binary");
    let root_string = root.to_string_lossy().into_owned();
    checked_output(&root, &["init"]).unwrap();
    checked_output(&root, &["config", "user.name", "Alethe Test"]).unwrap();
    checked_output(&root, &["config", "user.email", "alethe@example.invalid"]).unwrap();
    fs::write(root.join("bin.dat"), 0u8.to_le_bytes()).unwrap();
    checked_output(&root, &["add", "bin.dat"]).unwrap();
    checked_output(&root, &["commit", "-m", "initial"]).unwrap();
    // Modify binary content
    fs::write(root.join("bin.dat"), [0u8, 1, 2, 3]).unwrap();
    checked_output(&root, &["add", "bin.dat"]).unwrap();

    let result = git_diff(root_string.clone(), "bin.dat".to_string(), true);
    assert!(result.is_err(), "binary file should return an error");
    assert!(
        result.unwrap_err().contains("Binary file"),
        "error must mention binary file"
    );

    fs::remove_dir_all(root).unwrap();
}
