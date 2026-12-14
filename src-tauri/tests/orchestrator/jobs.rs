use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde_json::{json, Value};

use super::common::{
    call, fake_claude_holding_launcher, fake_claude_launcher, job_field, rpc, silent_launcher,
    workspace,
};
use super::orchestrator_core::{handle_mcp_body, Core};

#[test]
fn history_outlives_the_process_and_in_flight_work_is_not_reported_as_running() {
    let dir = workspace("persist");
    let store = dir.join("orchestrator-jobs.json");

    let first = Core::default();
    first.set_store(store.clone());
    first.set_launcher(silent_launcher());
    call(
        &first,
        "alethe_delegate",
        json!({ "tasks": ["keep this"], "cwd": dir.to_string_lossy(), "label": "a run" }),
    );
    std::thread::sleep(std::time::Duration::from_millis(300));
    assert!(
        store.exists(),
        "the store must be written as work is created"
    );

    let second = Core::default();
    second.set_store(store);
    second.restore();
    let jobs = second.snapshot();
    let jobs = jobs["jobs"].as_array().expect("jobs");
    assert_eq!(jobs.len(), 1, "the record survives a new process");
    assert_eq!(jobs[0]["spec"], "keep this");
    assert_eq!(jobs[0]["runLabel"], "a run");
    assert_eq!(
        jobs[0]["status"], "interrupted",
        "a worker whose process is gone must not be shown as running"
    );
    assert_eq!(
        second.snapshot()["running"],
        0,
        "restored work holds no slot"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_new_id_never_collides_with_a_restored_one() {
    let dir = workspace("persist-ids");
    let store = dir.join("orchestrator-jobs.json");

    let first = Core::default();
    first.set_store(store.clone());
    first.set_launcher(silent_launcher());
    call(
        &first,
        "alethe_delegate",
        json!({ "tasks": ["one", "two"], "cwd": dir.to_string_lossy() }),
    );
    std::thread::sleep(std::time::Duration::from_millis(300));

    let second = Core::default();
    second.set_store(store);
    second.restore();
    second.set_launcher(silent_launcher());
    let created = call(
        &second,
        "alethe_delegate",
        json!({ "tasks": ["three"], "cwd": dir.to_string_lossy() }),
    );
    let id = created["jobs"][0]["id"].as_str().expect("an id");
    assert_eq!(id, "job-03", "counting resumes past the restored ids");

    let _ = std::fs::remove_dir_all(&dir);
}

/// Delegates one task as the given planner, waits for its worker to settle and returns its id.
fn delegate_as(core: &Core, planner: &str, arguments: Value) -> String {
    let body = json!({
        "jsonrpc": "2.0",
        "id": 10,
        "method": "tools/call",
        "params": { "name": "alethe_delegate", "arguments": arguments }
    });
    let raw = handle_mcp_body(core, &body.to_string(), Some(planner)).expect("a response");
    let response: Value = serde_json::from_str(&raw).expect("valid json");
    let text = response["result"]["content"][0]["text"]
        .as_str()
        .expect("tool text");
    let created: Value = serde_json::from_str(text).expect("a delegation");
    let id = created["jobs"][0]["id"]
        .as_str()
        .expect("a job id")
        .to_string();
    call(
        core,
        "alethe_check",
        json!({ "wait": true, "timeoutMs": 5000 }),
    );
    id
}

#[test]
fn sending_a_task_again_supersedes_the_worker_that_did_not_finish() {
    let dir = workspace("superseded");
    let store = dir.join("orchestrator-jobs.json");
    let core = Core::default();
    core.set_store(store.clone());
    let task = json!({ "tasks": ["fix the parser"], "cwd": dir.to_string_lossy() });

    // No launcher is registered, so each worker fails as it starts.
    let first = delegate_as(&core, "planner-a", task.clone());
    assert_eq!(job_field(&core, &first, "status"), "failed");
    let second = delegate_as(&core, "planner-a", task);

    assert_eq!(job_field(&core, &first, "supersededBy"), json!(second));
    assert_eq!(
        job_field(&core, &second, "supersededBy"),
        Value::Null,
        "the replacement is the current worker"
    );

    let restored = Core::default();
    restored.set_store(store);
    restored.restore();
    assert_eq!(
        job_field(&restored, &first, "supersededBy"),
        json!(second),
        "the mark survives a restart"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_finished_worker_another_planner_and_another_task_are_not_superseded() {
    let dir = workspace("superseded-others");
    let core = Core::default();
    let cwd = dir.to_string_lossy().into_owned();

    let failed = delegate_as(
        &core,
        "planner-a",
        json!({ "tasks": ["task one"], "cwd": cwd }),
    );
    let other_planner = delegate_as(
        &core,
        "planner-b",
        json!({ "tasks": ["task one"], "cwd": cwd }),
    );
    delegate_as(
        &core,
        "planner-a",
        json!({ "tasks": ["task two"], "cwd": cwd }),
    );
    assert_eq!(job_field(&core, &failed, "supersededBy"), Value::Null);
    assert_eq!(
        job_field(&core, &other_planner, "supersededBy"),
        Value::Null
    );

    let transcript = concat!(
        r#"{"type":"system","subtype":"init","session_id":"finished-session"}"#,
        "\n",
        r#"{"type":"result","is_error":false,"result":"CLAUDE_DONE_OK"}"#,
        "\n",
    );
    core.set_launcher(fake_claude_launcher(&dir, transcript));
    let task = json!({ "tasks": ["task three"], "cwd": cwd, "agent": "claude" });
    let finished = delegate_as(&core, "planner-a", task.clone());
    assert_eq!(job_field(&core, &finished, "status"), "done");
    delegate_as(&core, "planner-a", task);
    assert_eq!(
        job_field(&core, &finished, "supersededBy"),
        Value::Null,
        "a worker that finished its task stays on the board"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_superseded_worker_that_gets_more_work_is_current_again() {
    let dir = workspace("superseded-revived");
    let store = dir.join("orchestrator-jobs.json");
    let core = Core::default();
    core.set_store(store.clone());
    let transcript = concat!(
        r#"{"type":"system","subtype":"init","session_id":"revived-session"}"#,
        "\n",
        r#"{"type":"assistant","message":{"content":[{"type":"text","text":"on my way"}]}}"#,
        "\n",
    );
    core.set_launcher(fake_claude_holding_launcher(&dir, transcript));
    let task =
        json!({ "tasks": ["go somewhere"], "cwd": dir.to_string_lossy(), "agent": "claude" });

    call(&core, "alethe_delegate", task.clone());
    std::thread::sleep(std::time::Duration::from_millis(600));
    call(&core, "alethe_cancel", json!({ "jobIds": ["job-01"] }));
    assert_eq!(job_field(&core, "job-01", "status"), "cancelled");
    call(&core, "alethe_delegate", task);
    assert_eq!(job_field(&core, "job-01", "supersededBy"), json!("job-02"));

    let sent = call(
        &core,
        "alethe_send",
        json!({ "jobId": "job-01", "message": "pick it up again" }),
    );
    assert_eq!(sent["revived"], json!("job-01"), "{sent}");
    assert_eq!(
        job_field(&core, "job-01", "supersededBy"),
        Value::Null,
        "a worker that is running again has to show"
    );
    let restored = Core::default();
    restored.set_store(store);
    restored.restore();
    assert_eq!(
        job_field(&restored, "job-01", "supersededBy"),
        Value::Null,
        "and it still shows after a restart"
    );

    let _ = call(
        &core,
        "alethe_cancel",
        json!({ "jobIds": ["job-01", "job-02"] }),
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_settled_worker_reports_its_own_outcome() {
    let dir = workspace("report");
    let core = Core::default();
    core.set_launcher(silent_launcher());
    call(
        &core,
        "alethe_delegate",
        json!({ "tasks": ["do the thing"], "cwd": dir.to_string_lossy(), "timeoutSeconds": 1 }),
    );
    // The fake worker never speaks, so the watchdog is what settles it. Even then the job must
    // carry a readable account of itself rather than falling back to the instruction it was given.
    std::thread::sleep(std::time::Duration::from_millis(2500));
    let snapshot = core.snapshot();
    let job = &snapshot["jobs"][0];
    assert_eq!(job["status"], "failed");
    let summary = job["summary"].as_str().unwrap_or_default();
    assert!(!summary.is_empty(), "a settled job must keep its report");
    assert_ne!(
        summary, "do the thing",
        "the report is what the worker said, never an echo of the task"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn the_handshake_offers_a_way_to_answer_a_blocked_worker() {
    let core = Core::default();
    let tools = rpc(&core, 1, "tools/list", json!({}));
    let names: Vec<&str> = tools["result"]["tools"]
        .as_array()
        .expect("tools")
        .iter()
        .filter_map(|tool| tool["name"].as_str())
        .collect();
    assert!(names.contains(&"alethe_answer"));

    let delegate = tools["result"]["tools"]
        .as_array()
        .expect("tools")
        .iter()
        .find(|tool| tool["name"] == "alethe_delegate")
        .expect("the delegate tool");
    assert!(
        delegate["inputSchema"]["properties"]["askForApproval"].is_object(),
        "delegation has to be able to ask for approval"
    );
}

#[test]
fn answering_is_refused_when_nothing_is_waiting() {
    let dir = workspace("answer");
    let core = Core::default();
    core.set_launcher(silent_launcher());
    call(
        &core,
        "alethe_delegate",
        json!({ "tasks": ["work"], "cwd": dir.to_string_lossy() }),
    );
    std::thread::sleep(std::time::Duration::from_millis(300));

    let refused = core
        .answer("job-01", "accept")
        .expect_err("nothing to answer");
    assert!(refused.contains("not waiting"), "got: {refused}");

    let unknown = core.answer("job-99", "accept").expect_err("no such job");
    assert!(unknown.contains("unknown job"), "got: {unknown}");

    let bad = core.answer("job-01", "maybe").expect_err("not a decision");
    assert!(bad.contains("decision must be"), "got: {bad}");

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn delegating_nothing_is_an_error() {
    let core = Core::default();
    let result = call(&core, "alethe_delegate", json!({ "tasks": [] }));
    assert!(
        result["error"]
            .as_str()
            .unwrap_or_default()
            .contains("at least one"),
        "{result}"
    );
}

#[test]
fn steering_an_unknown_job_is_refused() {
    let core = Core::default();
    let result = call(
        &core,
        "alethe_steer",
        json!({ "jobId": "job-99", "message": "turn left" }),
    );
    assert!(
        result["error"]
            .as_str()
            .unwrap_or_default()
            .contains("unknown job"),
        "{result}"
    );
}

#[test]
fn checking_with_no_work_returns_at_once() {
    let core = Core::default();
    let result = call(&core, "alethe_check", json!({ "wait": true }));
    assert_eq!(result["workersStillBusy"], json!(0), "{result}");
    assert_eq!(
        result["deliveries"].as_array().expect("deliveries").len(),
        0
    );
}

#[test]
fn a_job_fails_cleanly_when_no_launcher_is_configured() {
    let core = Core::default();
    let dir = workspace("nolauncher");
    let delegated = call(
        &core,
        "alethe_delegate",
        json!({ "cwd": dir.to_string_lossy(), "tasks": ["anything"] }),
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
            .contains("launcher"),
        "{checked}"
    );
    assert_eq!(checked["workersStillBusy"], json!(0));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_delivery_stays_until_the_planner_acknowledges_it() {
    let core = Core::default();
    let dir = workspace("ack");
    call(
        &core,
        "alethe_delegate",
        json!({ "cwd": dir.to_string_lossy(), "tasks": ["anything"] }),
    );

    let first = call(
        &core,
        "alethe_check",
        json!({ "wait": true, "timeoutMs": 5000 }),
    );
    let seq = first["deliveries"][0]["seq"].as_u64().expect("a delivery");
    assert_eq!(first["deliveries"][0]["repeat"], json!(false), "{first}");
    assert_eq!(
        first["ack"],
        json!(seq),
        "the response names what to acknowledge: {first}"
    );

    // The client gave up before that response arrived, so the planner never saw it.
    let retried = call(&core, "alethe_check", json!({}));
    let again = retried["deliveries"].as_array().expect("deliveries");
    assert_eq!(
        again.len(),
        1,
        "an unacknowledged delivery was dropped: {retried}"
    );
    assert_eq!(again[0]["seq"], json!(seq), "{retried}");
    assert_eq!(again[0]["repeat"], json!(true), "{retried}");

    let acked = call(&core, "alethe_check", json!({ "ack": seq }));
    assert_eq!(
        acked["deliveries"].as_array().expect("deliveries").len(),
        0,
        "an acknowledged delivery came back: {acked}"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
#[ignore = "waits out the whole cap, about 45 seconds"]
fn a_blocking_check_returns_before_the_mcp_client_gives_up() {
    let core = Core::default();
    core.set_launcher(silent_launcher());
    let dir = workspace("cap");
    call(
        &core,
        "alethe_delegate",
        json!({ "cwd": dir.to_string_lossy(), "tasks": ["hold"], "timeoutSeconds": 120 }),
    );

    let started = std::time::Instant::now();
    let checked = call(
        &core,
        "alethe_check",
        json!({ "wait": true, "timeoutMs": 600000 }),
    );
    let waited = started.elapsed();

    // Claude Code drops an MCP call somewhere past 45 seconds. A check still blocked by then
    // answers into a closed connection, and whatever it handed out is lost with it.
    assert!(
        waited < Duration::from_secs(50),
        "blocked for {waited:?}: {checked}"
    );
    assert_eq!(checked["workersStillBusy"], json!(1), "{checked}");

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn an_unacknowledged_delivery_does_not_cut_short_a_wait_for_the_next_one() {
    let core = Core::default();
    core.set_launcher(silent_launcher());
    let dir = workspace("stale");
    // One worker holds its slot; the other fails at once, since no Claude launcher is set.
    call(
        &core,
        "alethe_delegate",
        json!({ "cwd": dir.to_string_lossy(), "tasks": ["hold"], "timeoutSeconds": 120 }),
    );
    call(
        &core,
        "alethe_delegate",
        json!({ "cwd": dir.to_string_lossy(), "agent": "claude", "tasks": ["fail"] }),
    );

    let wait_for_first = json!({ "wait": true, "untilAllSettled": false, "timeoutMs": 2000 });
    let first = call(&core, "alethe_check", wait_for_first.clone());
    assert_eq!(
        first["deliveries"].as_array().expect("deliveries").len(),
        1,
        "{first}"
    );

    let started = std::time::Instant::now();
    let second = call(&core, "alethe_check", wait_for_first);
    assert!(
        started.elapsed() >= Duration::from_millis(1500),
        "returned at once on a delivery it had already handed out: {second}"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn the_observer_sees_every_state_change() {
    let core = Core::default();
    let seen = Arc::new(Mutex::new(Vec::<Value>::new()));
    let recorder = Arc::clone(&seen);
    core.set_observer(Arc::new(move |snapshot| {
        recorder.lock().expect("seen").push(snapshot);
    }));

    let dir = workspace("observer");
    call(
        &core,
        "alethe_delegate",
        json!({ "cwd": dir.to_string_lossy(), "tasks": ["anything"] }),
    );

    // Snapshots reach the observer on its own thread, so a slow machine may not have delivered
    // them yet when the call returns.
    let deadline = std::time::Instant::now() + Duration::from_secs(10);
    while seen.lock().expect("seen").is_empty() && std::time::Instant::now() < deadline {
        thread::sleep(Duration::from_millis(20));
    }
    let snapshots = seen.lock().expect("seen");
    assert!(!snapshots.is_empty(), "the observer was never called");
    let last = snapshots.last().expect("a snapshot");
    assert!(last["jobs"].as_array().is_some_and(|jobs| !jobs.is_empty()));
    let _ = std::fs::remove_dir_all(&dir);
}
