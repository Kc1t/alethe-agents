use std::process::Command;
use std::time::{Duration, Instant};

use serde_json::json;

use super::common::{
    call, fake_claude_holding_launcher, fake_claude_launcher, silent_launcher, wait_for_status,
    workspace,
};
use super::orchestrator_core::Core;

const CLAUDE_RESULT_TIMEOUT: Duration = Duration::from_secs(5);

#[test]
fn a_claude_worker_reports_its_result_and_tokens() {
    let dir = workspace("claude-worker");
    let core = Core::default();
    let store = dir.join("orchestrator.json");
    core.set_store(store.clone());
    let transcript = concat!(
        r#"{"type":"system","subtype":"init","session_id":"fake-session-1"}"#,
        "\n",
        r#"{"type":"assistant","message":{"content":[{"type":"text","text":"working on it"}]}}"#,
        "\n",
        r#"{"type":"result","is_error":false,"result":"CLAUDE_DONE_OK","total_cost_usd":0.0123,"usage":{"input_tokens":3,"output_tokens":5,"cache_read_input_tokens":7}}"#,
        "\n",
    );
    core.set_launcher(fake_claude_launcher(&dir, transcript));

    call(
        &core,
        "alethe_delegate",
        json!({ "tasks": ["do something"], "cwd": dir.to_string_lossy(), "agent": "claude" }),
    );
    assert!(wait_for_status(
        &core,
        "job-01",
        "done",
        CLAUDE_RESULT_TIMEOUT
    ));

    let snapshot = core.snapshot();
    let job = &snapshot["jobs"][0];
    assert_eq!(job["agent"], "claude");
    assert_eq!(job["status"], "done");
    assert_eq!(job["outcome"], "succeeded");
    assert_eq!(job["threadId"], "fake-session-1");
    assert_eq!(job["summary"], "CLAUDE_DONE_OK");
    assert_eq!(job["tokens"]["total"]["totalTokens"], 15);
    assert_eq!(job["tokens"]["total"]["inputTokens"], 3);
    assert_eq!(job["tokens"]["last"]["outputTokens"], 5);
    assert_eq!(job["costUsd"], 0.0123);

    // The in-memory status is published before finish_turn persists it.
    let deadline = Instant::now() + CLAUDE_RESULT_TIMEOUT;
    let restored_snapshot = loop {
        let restored = Core::default();
        restored.set_store(store.clone());
        restored.restore();
        let snapshot = restored.snapshot();
        if snapshot["jobs"][0]["status"] == "done" {
            break snapshot;
        }
        assert!(Instant::now() < deadline, "completed job was not persisted");
        std::thread::yield_now();
    };
    let restored_job = &restored_snapshot["jobs"][0];
    assert_eq!(restored_job["tokens"]["total"]["totalTokens"], 15);
    assert_eq!(restored_job["costUsd"], 0.0123);

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_claude_worker_picks_up_its_own_uncommitted_changes_as_a_diff() {
    let dir = workspace("claude-diff");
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
    std::fs::write(dir.join("file.txt"), "before\n").expect("seed file");
    for args in [vec!["add", "-A"], vec!["commit", "-qm", "seed"]] {
        let status = Command::new("git")
            .args(&args)
            .current_dir(&dir)
            .status()
            .expect("git");
        assert!(status.success(), "git {args:?} failed");
    }
    std::fs::write(dir.join("file.txt"), "after\n").expect("simulate the worker's edit");

    let core = Core::default();
    let transcript = concat!(
        r#"{"type":"system","subtype":"init","session_id":"fake-session-diff"}"#,
        "\n",
        r#"{"type":"result","is_error":false,"result":"CHANGED_FILE_OK","usage":{"input_tokens":1,"output_tokens":1}}"#,
        "\n",
    );
    core.set_launcher(fake_claude_launcher(&dir, transcript));

    call(
        &core,
        "alethe_delegate",
        json!({ "tasks": ["edit file.txt"], "cwd": dir.to_string_lossy(), "agent": "claude" }),
    );
    assert!(wait_for_status(
        &core,
        "job-01",
        "done",
        Duration::from_secs(5)
    ));

    let snapshot = core.snapshot();
    let job = &snapshot["jobs"][0];
    assert_eq!(job["status"], "done");
    assert_eq!(job["hasDiff"], true, "{snapshot}");

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn delegating_to_an_unconfigured_agent_fails_cleanly_like_any_other_agent() {
    let dir = workspace("claude-unconfigured");
    let core = Core::default();
    // No launcher registered for "claude" at all — same async-failure path as the codex case in
    // `a_job_fails_cleanly_when_no_launcher_is_configured`, just naming a different agent.
    let delegated = call(
        &core,
        "alethe_delegate",
        json!({ "tasks": ["anything"], "cwd": dir.to_string_lossy(), "agent": "claude" }),
    );
    assert_eq!(delegated["accepted"], json!(1), "{delegated}");

    let checked = call(
        &core,
        "alethe_check",
        json!({ "wait": true, "timeoutMs": 5000 }),
    );
    let deliveries = checked["deliveries"].as_array().expect("deliveries");
    assert_eq!(deliveries.len(), 1, "{checked}");
    assert_eq!(deliveries[0]["outcome"], json!("failed"));
    assert!(
        deliveries[0]["text"]
            .as_str()
            .unwrap_or_default()
            .contains("claude"),
        "{checked}"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_worker_that_never_finishes_is_stopped_by_its_budget() {
    let core = Core::default();
    core.set_launcher(silent_launcher());
    let dir = workspace("timeout");

    let delegated = call(
        &core,
        "alethe_delegate",
        json!({
            "cwd": dir.to_string_lossy(),
            "tasks": ["hang forever"],
            "timeoutSeconds": 2
        }),
    );
    assert_eq!(delegated["accepted"], json!(1), "{delegated}");
    assert_eq!(delegated["timeoutSeconds"], json!(2), "{delegated}");

    let checked = call(
        &core,
        "alethe_check",
        json!({ "wait": true, "timeoutMs": 30000 }),
    );
    let deliveries = checked["deliveries"].as_array().expect("deliveries");
    assert_eq!(deliveries.len(), 1, "{checked}");
    assert_eq!(deliveries[0]["outcome"], json!("timeout"), "{checked}");
    assert_eq!(
        checked["workersStillBusy"],
        json!(0),
        "the slot must be freed: {checked}"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_delegated_job_records_the_rule_set_it_was_given() {
    let core = Core::default();
    core.set_launcher(silent_launcher());
    let dir = workspace("rules-name");
    call(
        &core,
        "alethe_delegate",
        json!({ "cwd": dir.to_string_lossy(), "tasks": ["one"], "rules": "backend" }),
    );

    let job = &core.snapshot()["jobs"][0];
    // Resolved, not as typed: the board shows the set that was actually used.
    assert_eq!(job["rules"], json!("Backend"), "{job}");

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn delegating_without_a_rule_set_records_none() {
    let core = Core::default();
    core.set_launcher(silent_launcher());
    let dir = workspace("rules-none");
    call(
        &core,
        "alethe_delegate",
        json!({ "cwd": dir.to_string_lossy(), "tasks": ["one"] }),
    );

    assert_eq!(core.snapshot()["jobs"][0]["rules"], json!(null));

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn an_unknown_rule_set_refuses_the_call_and_starts_no_worker() {
    let core = Core::default();
    core.set_launcher(silent_launcher());
    let dir = workspace("rules-unknown");
    let result = call(
        &core,
        "alethe_delegate",
        json!({ "cwd": dir.to_string_lossy(), "tasks": ["one"], "rules": "Backhand" }),
    );

    let text = result["error"].as_str().unwrap_or_default();
    assert!(
        text.contains("unknown rule set"),
        "the call must be refused: {result}"
    );
    assert!(
        text.contains("Backend"),
        "the refusal lists what exists: {text}"
    );
    assert_eq!(
        core.snapshot()["jobs"].as_array().map(Vec::len),
        Some(0),
        "no worker started"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_worker_stopped_by_its_budget_hands_over_what_it_had_written() {
    let dir = workspace("timeout-partial");
    let core = Core::default();
    let transcript = concat!(
        r#"{"type":"system","subtype":"init","session_id":"partial-session"}"#,
        "\n",
        r#"{"type":"assistant","message":{"content":[{"type":"text","text":"three of the five sources read so far"}]}}"#,
        "\n",
    );
    core.set_launcher(fake_claude_holding_launcher(&dir, transcript));

    call(
        &core,
        "alethe_delegate",
        json!({
            "cwd": dir.to_string_lossy(),
            "tasks": ["read five sources"],
            "agent": "claude",
            "timeoutSeconds": 2
        }),
    );
    let checked = call(
        &core,
        "alethe_check",
        json!({ "wait": true, "timeoutMs": 30000 }),
    );
    let deliveries = checked["deliveries"].as_array().expect("deliveries");
    assert_eq!(deliveries.len(), 1, "{checked}");
    assert_eq!(deliveries[0]["outcome"], json!("timeout"), "{checked}");
    let text = deliveries[0]["text"].as_str().unwrap_or_default();
    assert!(text.contains("2s budget"), "{checked}");
    assert!(
        text.contains("three of the five sources read so far"),
        "what the worker wrote before the budget ended is lost: {checked}"
    );
    let snapshot = core.snapshot();
    assert!(
        snapshot["jobs"][0]["summary"]
            .as_str()
            .unwrap_or_default()
            .contains("three of the five sources read so far"),
        "the board shows only the budget message: {snapshot}"
    );

    let _ = std::fs::remove_dir_all(&dir);
}
