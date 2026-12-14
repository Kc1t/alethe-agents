use serde_json::{json, Value};

use super::common::{call, call_as, workspace};
use super::orchestrator_core::Core;

// What alethe_status returns has to fit a planner; the UI keeps reading the full snapshot (#258).
#[test]
fn the_status_stays_small_however_long_the_tasks_are() {
    let dir = workspace("status-small");
    let core = Core::default();
    // About 6,000 characters each, with accents, like a real review brief.
    let brief = "Revisão do diff com atenção à validação e às exceções — ".repeat(110);
    let tasks: Vec<String> = (0..12).map(|i| format!("{i}: {brief}")).collect();
    call_as(
        &core,
        Some("planner-a"),
        "alethe_delegate",
        json!({ "tasks": tasks, "cwd": dir.to_string_lossy() }),
    );
    // No launcher is registered, so every worker settles at once.
    call_as(
        &core,
        Some("planner-a"),
        "alethe_check",
        json!({ "wait": true, "timeoutMs": 5000 }),
    );

    let status = call_as(&core, Some("planner-a"), "alethe_status", json!({}));
    let size = status.to_string().chars().count();
    assert!(size < 12_000, "the status has {size} characters");
    let jobs = status["jobs"].as_array().expect("jobs");
    assert!(!jobs.is_empty(), "{status}");
    for job in jobs {
        let spec = job["spec"].as_str().unwrap_or_default();
        assert!(spec.chars().count() <= 241, "task text not trimmed: {spec}");
    }
    // Of twelve settled workers, the ten most recent are listed, in order, and two are counted.
    let listed: Vec<&str> = jobs.iter().filter_map(|job| job["id"].as_str()).collect();
    let expected: Vec<String> = (3..=12).map(|n| format!("job-{n:02}")).collect();
    assert_eq!(listed, expected, "{status}");
    assert_eq!(status["omitted"], json!(2), "{status}");

    let snapshot = core.snapshot();
    assert_eq!(
        snapshot["jobs"].as_array().map(Vec::len),
        Some(12),
        "the UI still gets every worker"
    );
    assert!(
        snapshot["jobs"][0]["spec"]
            .as_str()
            .unwrap_or_default()
            .chars()
            .count()
            > 5_000,
        "the UI still gets the whole task text"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_planner_sees_its_own_workers_and_a_count_of_the_rest() {
    let dir = workspace("status-mine");
    let core = Core::default();
    let cwd = dir.to_string_lossy().into_owned();
    call_as(
        &core,
        Some("planner-a"),
        "alethe_delegate",
        json!({ "tasks": ["task of a"], "cwd": cwd }),
    );
    call_as(
        &core,
        Some("planner-b"),
        "alethe_delegate",
        json!({ "tasks": ["task of b"], "cwd": cwd }),
    );

    let mine = call_as(&core, Some("planner-a"), "alethe_status", json!({}));
    let jobs = mine["jobs"].as_array().expect("jobs");
    assert_eq!(jobs.len(), 1, "{mine}");
    assert_eq!(jobs[0]["plannerId"], "planner-a");
    assert_eq!(mine["omitted"], json!(1), "{mine}");

    let all = call_as(
        &core,
        Some("planner-a"),
        "alethe_status",
        json!({ "all": true }),
    );
    assert_eq!(all["jobs"].as_array().map(Vec::len), Some(2), "{all}");
    assert_eq!(all["omitted"], json!(0), "{all}");

    let _ = std::fs::remove_dir_all(&dir);
}

// A planner picks the model, the effort and a read-only sandbox for the workers it delegates (#252).
#[test]
fn a_worker_keeps_the_model_effort_and_read_only_it_was_delegated_with() {
    let dir = workspace("model-options");
    let store = dir.join("orchestrator-jobs.json");
    let core = Core::default();
    core.set_store(store.clone());

    let delegated = call(
        &core,
        "alethe_delegate",
        json!({
            "tasks": ["review the diff"],
            "cwd": dir.to_string_lossy(),
            "model": "gpt-6-astra",
            "effort": "high",
            "readOnly": true
        }),
    );
    assert_eq!(delegated["accepted"], json!(1), "{delegated}");
    // No launcher is registered, so the worker settles at once; what matters is what it was given.
    call(
        &core,
        "alethe_check",
        json!({ "wait": true, "timeoutMs": 5000 }),
    );

    let snapshot = core.snapshot();
    let job = &snapshot["jobs"][0];
    assert_eq!(job["model"], "gpt-6-astra", "{job}");
    assert_eq!(job["effort"], "high", "{job}");
    assert_eq!(job["readOnly"], true, "{job}");

    let restored = Core::default();
    restored.set_store(store);
    restored.restore();
    let restored_snapshot = restored.snapshot();
    let restored_job = &restored_snapshot["jobs"][0];
    assert_eq!(restored_job["model"], "gpt-6-astra", "{restored_job}");
    assert_eq!(restored_job["effort"], "high", "{restored_job}");
    assert_eq!(restored_job["readOnly"], true, "{restored_job}");

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_worker_delegated_without_model_options_runs_as_before() {
    let dir = workspace("model-defaults");
    let core = Core::default();

    let delegated = call(
        &core,
        "alethe_delegate",
        json!({ "tasks": ["anything"], "cwd": dir.to_string_lossy() }),
    );
    assert_eq!(delegated["accepted"], json!(1), "{delegated}");

    let snapshot = core.snapshot();
    let job = &snapshot["jobs"][0];
    assert_eq!(job["model"], Value::Null, "{job}");
    assert_eq!(job["effort"], Value::Null, "{job}");
    assert_eq!(job["readOnly"], false, "{job}");

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn model_options_that_cannot_hold_are_refused_without_creating_a_job() {
    let dir = workspace("model-refused");
    let core = Core::default();
    let cwd = dir.to_string_lossy().into_owned();

    let cases = [
        // The headless Claude launch bypasses permissions: dropping readOnly would let it write.
        (
            "read-only claude worker",
            json!({ "agent": "claude", "readOnly": true }),
        ),
        (
            "read-only worker that asks",
            json!({ "readOnly": true, "askForApproval": true }),
        ),
        // Read as false it would start a writable worker the caller meant to only read.
        ("read-only given as text", json!({ "readOnly": "true" })),
        ("effort with whitespace", json!({ "effort": "very high" })),
        (
            "model read as a flag",
            json!({ "model": "--dangerously-skip-permissions" }),
        ),
        ("model with whitespace", json!({ "model": "gpt 6" })),
        ("empty model", json!({ "model": "" })),
    ];
    for (case, options) in cases {
        let mut arguments = json!({ "tasks": ["anything"], "cwd": cwd });
        for (key, value) in options.as_object().expect("options") {
            arguments[key] = value.clone();
        }
        let result = call(&core, "alethe_delegate", arguments);
        assert!(
            result.get("error").is_some(),
            "{case} must be refused: {result}"
        );
    }
    assert_eq!(
        core.snapshot()["jobs"].as_array().map(Vec::len),
        Some(0),
        "a refused call creates no job"
    );

    let _ = std::fs::remove_dir_all(&dir);
}
