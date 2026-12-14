use std::path::PathBuf;
use std::process::Command;
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use serde_json::json;

use super::common::{
    call, fake_claude_holding_launcher, fake_claude_two_part_launcher, job_field, silent_launcher,
    wait_for_status, workspace,
};
use super::orchestrator_core::{Core, Launcher};

// A thread Codex refuses to open, e.g. on a model or effort it does not accept, gets no further
// message. The worker has to fail with Codex's reason instead of showing running, holding its
// slot, until its budget runs out, or for good without one.
#[test]
fn a_codex_thread_that_fails_to_open_fails_its_worker() {
    let dir = workspace("thread-start-error");
    let core = Core::default();
    let transcript = concat!(
        r#"{"id":1,"result":{}}"#,
        "\n",
        r#"{"id":2,"error":{"code":-32602,"message":"unknown model: gpt-nope"}}"#,
        "\n",
    );
    core.set_launcher(Launcher {
        kind: "codex".into(),
        ..fake_claude_holding_launcher(&dir, transcript)
    });
    let delegated = call(
        &core,
        "alethe_delegate",
        json!({
            "tasks": ["review the diff"],
            "cwd": dir.to_string_lossy(),
            "agent": "codex",
            "model": "gpt-nope",
            "timeoutSeconds": 0
        }),
    );
    assert_eq!(delegated["accepted"], json!(1), "{delegated}");

    for _ in 0..100 {
        if job_field(&core, "job-01", "status") != "running" {
            break;
        }
        thread::sleep(Duration::from_millis(50));
    }
    assert_eq!(job_field(&core, "job-01", "status"), "failed");
    let summary = job_field(&core, "job-01", "summary");
    assert!(
        summary
            .as_str()
            .unwrap_or_default()
            .contains("unknown model: gpt-nope"),
        "{summary}"
    );
    assert_eq!(core.counts().0, 0, "the failed worker gives its slot back");
}

/// Answers the model list from a fixed reply and counts how often it was started.
fn fake_codex_model_launcher(dir: &std::path::Path, reply: &str) -> Launcher {
    let path = dir.join("models.jsonl");
    std::fs::write(&path, reply).expect("write fake reply");
    let runs = dir.join("runs");
    #[cfg(windows)]
    let (program, args): (&str, Vec<String>) = {
        let script = dir.join("models.bat");
        std::fs::write(
            &script,
            format!(
                "@echo off\r\necho run>>\"{}\"\r\ntype \"{}\"\r\n",
                runs.to_string_lossy(),
                path.to_string_lossy()
            ),
        )
        .expect("write fake script");
        (
            "cmd",
            vec!["/c".into(), script.to_string_lossy().into_owned()],
        )
    };
    #[cfg(not(windows))]
    let (program, args): (&str, Vec<String>) = (
        "sh",
        vec![
            "-c".into(),
            format!("echo run >> '{}'; cat '{}'", runs.display(), path.display()),
        ],
    );
    Launcher {
        kind: "codex".into(),
        program: PathBuf::from(program),
        args,
        env: Vec::new(),
    }
}

// Each ask starts a Codex process, so reopening the settings reuses the last list (#202, #255).
#[test]
fn the_codex_model_list_is_reused_instead_of_asked_again() {
    let dir = workspace("model-list-reuse");
    let core = Core::default();
    let reply = concat!(
        r#"{"id":1,"result":{}}"#,
        "\n",
        r#"{"id":2,"result":{"data":[{"id":"m1","model":"m1","displayName":"M1","defaultReasoningEffort":"low","supportedReasoningEfforts":[{"reasoningEffort":"low"}],"hidden":false}],"nextCursor":null}}"#,
        "\n",
    );
    core.set_launcher(fake_codex_model_launcher(&dir, reply));

    let first = core.list_codex_models().expect("models");
    let again = core.list_codex_models().expect("models");
    assert_eq!(first, again);
    assert_eq!(first[0]["model"], "m1", "{first}");
    let runs = std::fs::read_to_string(dir.join("runs")).unwrap_or_default();
    assert_eq!(runs.lines().count(), 1, "codex was started {runs:?}");
}

fn fake_codex_holding_launcher(dir: &std::path::Path, transcript: &str) -> Launcher {
    Launcher {
        kind: "codex".into(),
        ..fake_claude_holding_launcher(dir, transcript)
    }
}

#[test]
fn a_playbook_worker_streams_live_activity_through_the_core() {
    let dir = workspace("playbook-activity");
    let core = Core::default();
    let (sender, receiver) = std::sync::mpsc::channel();
    core.set_activity_observer(Arc::new(move |update| {
        let _ = sender.send(update);
    }));
    core.set_playbooks(json!({
        "providers": ["kimi", "claude", "codex"],
        "tiers": { "standard": { "codex": { "model": "gpt-5.5", "effort": "medium" } } },
        "playbooks": { "review": { "name": "Review", "phases": [
            { "id": "read", "role": "reviewer", "provider": "claude", "readOnly": true }
        ] } }
    }));
    let transcript = concat!(
        r#"{"id":1,"result":{}}"#,
        "\n",
        r#"{"id":2,"result":{"thread":{"id":"thread-review"}}}"#,
        "\n",
        r#"{"method":"turn/started","params":{"turn":{"id":"turn-review"}}}"#,
        "\n",
        r#"{"method":"item/agentMessage/delta","params":{"itemId":"report","delta":"Reviewed"}}"#,
        "\n",
        r#"{"method":"item/completed","params":{"item":{"id":"report","type":"agentMessage","text":"Reviewed"}}}"#,
        "\n",
        r#"{"method":"turn/completed","params":{"turn":{"id":"turn-review","status":"completed"}}}"#,
        "\n",
    );
    core.set_launcher(fake_codex_holding_launcher(&dir, transcript));
    let delegated = call(
        &core,
        "alethe_delegate",
        json!({
            "tasks": ["review"], "cwd": dir.to_string_lossy(), "playbook": "review",
            "phase": "read", "timeoutSeconds": 0
        }),
    );
    assert_eq!(delegated["accepted"], 1, "{delegated}");
    assert_eq!(delegated["playbook"]["agent"], "codex");
    assert!(wait_for_status(
        &core,
        "job-01",
        "done",
        Duration::from_secs(5)
    ));
    assert_eq!(job_field(&core, "job-01", "model"), "gpt-5.5");
    assert_eq!(job_field(&core, "job-01", "effort"), "medium");
    assert_eq!(job_field(&core, "job-01", "readOnly"), true);
    assert_eq!(job_field(&core, "job-01", "playbook")["phase"], "read");
    let snapshot = core.job_activity("job-01");
    assert_eq!(snapshot["jobId"], "job-01");
    let items = snapshot["items"].as_array().expect("activity items");
    assert_eq!(items.len(), 3);
    assert_eq!(items[1]["id"], "report");
    assert_eq!(items[1]["text"], "Reviewed");
    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    loop {
        let update = receiver
            .recv_timeout(deadline.saturating_duration_since(std::time::Instant::now()))
            .expect("live activity");
        assert_eq!(update["jobId"], "job-01");
        if update["items"]
            .as_array()
            .expect("changed items")
            .iter()
            .any(|item| item["text"] == "Turn completed")
        {
            break;
        }
    }
    let _ = call(&core, "alethe_cancel", json!({ "jobIds": ["job-01"] }));
    let _ = std::fs::remove_dir_all(&dir);
}

// Codex never sends turn/failed: a failed turn arrives as turn/completed with status failed.
#[test]
fn a_codex_turn_that_completes_as_failed_fails_its_worker() {
    let dir = workspace("codex-turn-failed");
    let core = Core::default();
    let transcript = concat!(
        r#"{"id":1,"result":{}}"#,
        "\n",
        r#"{"id":2,"result":{"thread":{"id":"thread-failed"}}}"#,
        "\n",
        r#"{"method":"turn/started","params":{"turn":{"id":"turn-1","status":"inProgress"}}}"#,
        "\n",
        r#"{"method":"turn/completed","params":{"turn":{"id":"turn-1","status":"failed","error":{"message":"usage limit reached"}}}}"#,
        "\n",
    );
    core.set_launcher(fake_codex_holding_launcher(&dir, transcript));

    call(
        &core,
        "alethe_delegate",
        json!({ "tasks": ["review"], "cwd": dir.to_string_lossy(), "timeoutSeconds": 0 }),
    );
    let checked = call(
        &core,
        "alethe_check",
        json!({ "wait": true, "timeoutMs": 20000 }),
    );
    let deliveries = checked["deliveries"].as_array().expect("deliveries");
    assert_eq!(deliveries.len(), 1, "{checked}");
    assert_eq!(deliveries[0]["outcome"], json!("failed"), "{checked}");
    assert!(
        deliveries[0]["text"]
            .as_str()
            .unwrap_or_default()
            .contains("usage limit reached"),
        "{checked}"
    );
    assert_eq!(job_field(&core, "job-01", "status"), "failed");

    let _ = call(&core, "alethe_release", json!({ "jobIds": ["job-01"] }));
    let _ = std::fs::remove_dir_all(&dir);
}

// A worker stopped on a question is reported at once instead of after the whole wait.
#[test]
fn a_blocked_worker_is_delivered_and_ends_the_wait() {
    let dir = workspace("codex-blocked");
    let core = Core::default();
    let transcript = concat!(
        r#"{"id":1,"result":{}}"#,
        "\n",
        r#"{"id":2,"result":{"thread":{"id":"thread-blocked"}}}"#,
        "\n",
        r#"{"method":"turn/started","params":{"turn":{"id":"turn-1","status":"inProgress"}}}"#,
        "\n",
        r#"{"id":7,"method":"item/commandExecution/requestApproval","params":{"command":"git push","cwd":"C:/repo","reason":"needs the network"}}"#,
        "\n",
    );
    core.set_launcher(fake_codex_holding_launcher(&dir, transcript));

    call(
        &core,
        "alethe_delegate",
        json!({
            "tasks": ["publish"],
            "cwd": dir.to_string_lossy(),
            "askForApproval": true,
            "timeoutSeconds": 0
        }),
    );
    let started = std::time::Instant::now();
    let checked = call(
        &core,
        "alethe_check",
        json!({ "wait": true, "timeoutMs": 30000 }),
    );
    assert!(started.elapsed() < Duration::from_secs(20), "{checked}");
    let deliveries = checked["deliveries"].as_array().expect("deliveries");
    assert_eq!(deliveries.len(), 1, "{checked}");
    assert_eq!(deliveries[0]["type"], json!("worker_blocked"), "{checked}");
    assert!(
        deliveries[0]["text"]
            .as_str()
            .unwrap_or_default()
            .contains("git push"),
        "{checked}"
    );
    assert_eq!(checked["workersStillBusy"], json!(1), "{checked}");
    assert!(
        checked["note"]
            .as_str()
            .unwrap_or_default()
            .contains("alethe_answer"),
        "{checked}"
    );

    let answered = call(
        &core,
        "alethe_answer",
        json!({ "jobId": "job-01", "decision": "abort" }),
    );
    assert_eq!(answered["answered"], json!("job-01"), "{answered}");
    assert_eq!(job_field(&core, "job-01", "status"), "running");

    let _ = call(&core, "alethe_cancel", json!({ "jobIds": ["job-01"] }));
    let _ = std::fs::remove_dir_all(&dir);
}

// A follow-up turn Codex refuses fails the worker instead of leaving it running on its slot.
#[test]
fn a_refused_follow_up_turn_fails_the_worker() {
    let dir = workspace("codex-follow-up-refused");
    let core = Core::default();
    let first = concat!(
        r#"{"id":1,"result":{}}"#,
        "\n",
        r#"{"id":2,"result":{"thread":{"id":"thread-follow"}}}"#,
        "\n",
        r#"{"method":"turn/completed","params":{"turn":{"id":"turn-1","status":"completed"}}}"#,
        "\n",
    );
    let then = concat!(
        r#"{"id":11,"error":{"code":-32600,"message":"thread is busy"}}"#,
        "\n",
    );
    core.set_launcher(Launcher {
        kind: "codex".into(),
        ..fake_claude_two_part_launcher(&dir, first, 4, then)
    });

    call(
        &core,
        "alethe_delegate",
        json!({ "tasks": ["first"], "cwd": dir.to_string_lossy(), "timeoutSeconds": 0 }),
    );
    assert!(wait_for_status(
        &core,
        "job-01",
        "done",
        Duration::from_secs(3)
    ));
    let sent = call(
        &core,
        "alethe_send",
        json!({ "jobId": "job-01", "message": "and then" }),
    );
    assert_eq!(sent["sent"], json!("job-01"), "{sent}");
    assert!(
        wait_for_status(&core, "job-01", "failed", Duration::from_secs(10)),
        "{}",
        core.snapshot()
    );
    assert!(job_field(&core, "job-01", "summary")
        .as_str()
        .unwrap_or_default()
        .contains("thread is busy"));
    assert_eq!(core.counts().0, 0, "the refused turn gives its slot back");

    let _ = call(&core, "alethe_release", json!({ "jobIds": ["job-01"] }));
    let _ = std::fs::remove_dir_all(&dir);
}

// A follow-up turn gets its own budget, and the first turn's watchdog does not stop it.
#[test]
fn a_follow_up_turn_gets_its_own_budget() {
    let dir = workspace("timeout-follow-up");
    let core = Core::default();
    let transcript = concat!(
        r#"{"type":"system","subtype":"init","session_id":"follow-up-budget"}"#,
        "\n",
        r#"{"type":"result","is_error":false,"result":"first part done"}"#,
        "\n",
    );
    core.set_launcher(fake_claude_holding_launcher(&dir, transcript));

    let delegated_at = std::time::Instant::now();
    call(
        &core,
        "alethe_delegate",
        json!({
            "tasks": ["two parts"],
            "cwd": dir.to_string_lossy(),
            "agent": "claude",
            "timeoutSeconds": 4
        }),
    );
    assert!(wait_for_status(
        &core,
        "job-01",
        "done",
        Duration::from_secs(2)
    ));
    thread::sleep(Duration::from_secs(2).saturating_sub(delegated_at.elapsed()));
    let sent = call(
        &core,
        "alethe_send",
        json!({ "jobId": "job-01", "message": "second part" }),
    );
    assert_eq!(sent["sent"], json!("job-01"), "{sent}");

    // The first turn's budget ends at 4 s; the follow-up's at 6 s.
    thread::sleep(Duration::from_secs(5).saturating_sub(delegated_at.elapsed()));
    assert_eq!(
        job_field(&core, "job-01", "status"),
        "running",
        "stopped on the budget of the turn before"
    );
    assert!(
        wait_for_status(&core, "job-01", "failed", Duration::from_secs(6)),
        "the follow-up never got a budget"
    );
    assert_eq!(job_field(&core, "job-01", "outcome"), "timeout");

    let _ = std::fs::remove_dir_all(&dir);
}

// The dev and the installed app count jobs separately, so a leftover branch must not block isolation.
#[test]
fn isolating_next_to_a_leftover_branch_of_the_same_id_still_works() {
    let core = Core::default();
    core.set_launcher(silent_launcher());
    let dir = workspace("isolate-leftover");
    for args in [
        vec!["init", "-q"],
        vec!["config", "user.email", "lab@example.com"],
        vec!["config", "user.name", "lab"],
    ] {
        assert!(Command::new("git")
            .args(&args)
            .current_dir(&dir)
            .status()
            .expect("git")
            .success());
    }
    std::fs::write(dir.join("seed.txt"), "seed").expect("seed");
    for args in [
        vec!["add", "-A"],
        vec!["commit", "-qm", "seed"],
        vec!["branch", "alethe/agent-job-01"],
    ] {
        assert!(Command::new("git")
            .args(&args)
            .current_dir(&dir)
            .status()
            .expect("git")
            .success());
    }
    std::fs::create_dir_all(dir.join(".alethe").join("worktrees").join("job-01"))
        .expect("leftover");

    let delegated = call(
        &core,
        "alethe_delegate",
        json!({
            "cwd": dir.to_string_lossy(),
            "tasks": ["one"],
            "isolate": true,
            "timeoutSeconds": 2
        }),
    );
    assert_eq!(delegated["accepted"], json!(1), "{delegated}");
    let path = delegated["jobs"][0]["worktree"]
        .as_str()
        .expect("a worktree path")
        .to_string();
    assert!(PathBuf::from(&path).join("seed.txt").exists(), "{path}");
    assert!(!path.ends_with("job-01"), "{path}");

    let _ = call(
        &core,
        "alethe_check",
        json!({ "wait": true, "timeoutMs": 30000 }),
    );
    let _ = Command::new("git")
        .args(["worktree", "remove", "--force", &path])
        .current_dir(&dir)
        .status();
    let _ = std::fs::remove_dir_all(&dir);
}
