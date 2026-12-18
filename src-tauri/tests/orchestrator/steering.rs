use std::path::PathBuf;
use std::process::Command;

use serde_json::json;

use super::common::{
    call, fake_claude_holding_launcher, fake_claude_launcher, fake_claude_two_part_launcher,
    silent_launcher, workspace,
};
use super::orchestrator_core::Core;

#[test]
fn a_claude_worker_keeps_what_it_wrote_when_a_steer_interrupts_it() {
    let dir = workspace("timeout-claude-steered");
    let core = Core::default();
    // Claude takes a steer as an interrupt: the turn in flight ends (the `result` below, three
    // seconds in, after the steer at one and a half) and a new turn starts with the steer. The
    // worker then writes nothing more before the budget ends at six.
    let first = concat!(
        r#"{"type":"system","subtype":"init","session_id":"claude-wrap-up"}"#,
        "\n",
        r#"{"type":"assistant","message":{"content":[{"type":"text","text":"draft of section B1"}]}}"#,
        "\n",
    );
    let then = concat!(
        r#"{"type":"result","subtype":"error_during_execution","is_error":true,"result":""}"#,
        "\n",
    );
    core.set_launcher(fake_claude_two_part_launcher(&dir, first, 3, then));

    call(
        &core,
        "alethe_delegate",
        json!({
            "cwd": dir.to_string_lossy(),
            "tasks": ["write section B1"],
            "agent": "claude",
            "timeoutSeconds": 6
        }),
    );
    std::thread::sleep(std::time::Duration::from_millis(1500));
    let steered = call(
        &core,
        "alethe_steer",
        json!({ "jobId": "job-01", "message": "cover section B2 too" }),
    );
    assert_eq!(steered["steered"], json!("job-01"), "{steered}");
    let checked = call(
        &core,
        "alethe_check",
        json!({ "wait": true, "timeoutMs": 30000 }),
    );
    let deliveries = checked["deliveries"].as_array().expect("deliveries");
    assert_eq!(deliveries.len(), 1, "{checked}");
    assert_eq!(deliveries[0]["outcome"], json!("timeout"), "{checked}");
    assert!(
        deliveries[0]["text"]
            .as_str()
            .unwrap_or_default()
            .contains("draft of section B1"),
        "the draft written before the steer is lost: {checked}"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_revived_worker_gets_its_own_budget_not_the_one_before() {
    let dir = workspace("timeout-revived");
    let core = Core::default();
    let transcript = concat!(
        r#"{"type":"system","subtype":"init","session_id":"revived-budget"}"#,
        "\n",
    );
    core.set_launcher(fake_claude_holding_launcher(&dir, transcript));

    call(
        &core,
        "alethe_delegate",
        json!({
            "cwd": dir.to_string_lossy(),
            "tasks": ["long task"],
            "agent": "claude",
            "timeoutSeconds": 5
        }),
    );
    std::thread::sleep(std::time::Duration::from_millis(800));
    call(&core, "alethe_cancel", json!({ "jobIds": ["job-01"] }));
    let sent = call(
        &core,
        "alethe_send",
        json!({ "jobId": "job-01", "message": "carry on" }),
    );
    assert_eq!(sent["revived"], json!("job-01"), "{sent}");

    // The first run would have been stopped at 5 s; this run is stopped near 5.8 s.
    std::thread::sleep(std::time::Duration::from_millis(4500));
    let at_five = core.snapshot();
    assert_eq!(
        at_five["jobs"][0]["status"], "running",
        "stopped on the budget of the run before: {at_five}"
    );

    let _ = call(&core, "alethe_cancel", json!({ "jobIds": ["job-01"] }));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn isolating_outside_a_repository_says_so() {
    let core = Core::default();
    core.set_launcher(silent_launcher());
    let dir = workspace("norepo");

    let result = call(
        &core,
        "alethe_delegate",
        json!({ "cwd": dir.to_string_lossy(), "tasks": ["anything"], "isolate": true }),
    );
    assert!(
        result["error"]
            .as_str()
            .unwrap_or_default()
            .contains("git repository"),
        "{result}"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn isolating_gives_each_worker_its_own_worktree() {
    let core = Core::default();
    core.set_launcher(silent_launcher());
    let dir = workspace("isolate");

    for args in [
        vec!["init", "-q"],
        vec!["config", "user.email", "lab@example.com"],
        vec!["config", "user.name", "lab"],
    ] {
        let status = Command::new("git")
            .args(&args)
            .current_dir(&dir)
            .status()
            .expect("git");
        assert!(status.success(), "git {args:?} failed");
    }
    std::fs::write(dir.join("seed.txt"), "seed").expect("seed");
    for args in [vec!["add", "-A"], vec!["commit", "-qm", "seed"]] {
        let status = Command::new("git")
            .args(&args)
            .current_dir(&dir)
            .status()
            .expect("git");
        assert!(status.success(), "git {args:?} failed");
    }

    let delegated = call(
        &core,
        "alethe_delegate",
        json!({
            "cwd": dir.to_string_lossy(),
            "tasks": ["one", "two"],
            "isolate": true,
            "timeoutSeconds": 2
        }),
    );
    assert_eq!(delegated["accepted"], json!(2), "{delegated}");
    assert_eq!(delegated["isolated"], json!(true), "{delegated}");

    let jobs = delegated["jobs"].as_array().expect("jobs");
    let mut paths = Vec::new();
    for job in jobs {
        let path = job["worktree"]
            .as_str()
            .expect("a worktree path")
            .to_string();
        let seeded = PathBuf::from(&path).join("seed.txt");
        assert!(seeded.exists(), "worktree was not checked out at {path}");
        paths.push(path);
    }
    assert_ne!(
        paths[0], paths[1],
        "both workers landed in the same directory"
    );

    let _ = call(
        &core,
        "alethe_check",
        json!({ "wait": true, "timeoutMs": 30000 }),
    );
    for path in &paths {
        let _ = Command::new("git")
            .args(["worktree", "remove", "--force", path])
            .current_dir(&dir)
            .status();
    }
    let _ = std::fs::remove_dir_all(&dir);
    if let Some(parent) = dir.parent() {
        let _ = std::fs::remove_dir_all(parent.join(".alethe-worktrees"));
    }
}

#[test]
fn steering_a_running_claude_worker_interrupts_instead_of_waiting_out_the_turn() {
    let dir = workspace("claude-steer-live");
    let core = Core::default();
    let transcript = concat!(
        r#"{"type":"system","subtype":"init","session_id":"steer-session"}"#,
        "\n",
        r#"{"type":"assistant","message":{"content":[{"type":"text","text":"heading the wrong way"}]}}"#,
        "\n",
    );
    core.set_launcher(fake_claude_holding_launcher(&dir, transcript));

    call(
        &core,
        "alethe_delegate",
        json!({ "tasks": ["go somewhere"], "cwd": dir.to_string_lossy(), "agent": "claude" }),
    );
    std::thread::sleep(std::time::Duration::from_millis(600));

    let job_id = core.snapshot()["jobs"][0]["id"]
        .as_str()
        .expect("a job id")
        .to_string();
    assert_eq!(core.snapshot()["jobs"][0]["status"], "running");

    let steered = call(
        &core,
        "alethe_steer",
        json!({ "jobId": &job_id, "message": "turn around" }),
    );
    assert_eq!(steered["steered"], json!(job_id), "{steered}");
    assert!(
        steered.get("queued").is_none(),
        "the steer only queued: {steered}"
    );
    assert_eq!(
        core.snapshot()["jobs"][0]["status"],
        "running",
        "the interrupt settled the job instead of restarting it"
    );

    let _ = call(&core, "alethe_cancel", json!({ "jobIds": [&job_id] }));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn cancelling_through_the_core_settles_the_worker() {
    let core = Core::default();
    core.set_launcher(silent_launcher());
    let dir = workspace("cancel-method");
    call(
        &core,
        "alethe_delegate",
        json!({ "cwd": dir.to_string_lossy(), "tasks": ["hold"], "timeoutSeconds": 120 }),
    );
    let job_id = core.snapshot()["jobs"][0]["id"]
        .as_str()
        .expect("a job")
        .to_string();

    let cancelled = core.cancel_jobs(&[job_id.clone()]);

    assert_eq!(cancelled, vec![job_id.clone()]);
    let status = core.snapshot()["jobs"][0]["status"].clone();
    assert_eq!(status, json!("cancelled"), "{status}");

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn steering_a_settled_claude_worker_queues_the_next_turn() {
    let dir = workspace("claude-steer-idle");
    let core = Core::default();
    let transcript = concat!(
        r#"{"type":"system","subtype":"init","session_id":"idle-session"}"#,
        "\n",
        r#"{"type":"result","is_error":false,"result":"CLAUDE_DONE_OK"}"#,
        "\n",
    );
    core.set_launcher(fake_claude_launcher(&dir, transcript));

    call(
        &core,
        "alethe_delegate",
        json!({ "tasks": ["finish quickly"], "cwd": dir.to_string_lossy(), "agent": "claude" }),
    );
    std::thread::sleep(std::time::Duration::from_millis(500));

    let job_id = core.snapshot()["jobs"][0]["id"]
        .as_str()
        .expect("a job id")
        .to_string();
    assert_eq!(core.snapshot()["jobs"][0]["status"], "done");

    let steered = call(
        &core,
        "alethe_steer",
        json!({ "jobId": &job_id, "message": "one more thing" }),
    );
    assert_eq!(steered["queued"], json!(job_id), "{steered}");
    assert_eq!(steered["waiting"], json!(1), "{steered}");

    let _ = std::fs::remove_dir_all(&dir);
}
