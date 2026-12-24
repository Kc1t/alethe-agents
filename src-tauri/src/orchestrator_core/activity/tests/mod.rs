use super::text::{clean_output, display_command, relative_path};
use super::*;
use serde_json::json;
use std::time::Instant;

const CWD: &str = r"D:\work\app";

fn codex(activity: &mut Activity, message: Value) {
    record_codex(activity, &message, CWD, 1_000);
}

fn claude(activity: &mut Activity, message: Value) {
    record_claude(activity, &message, CWD, 1_000);
}

fn notify(method: &str, params: Value) -> Value {
    json!({ "method": method, "params": params })
}

fn item<'a>(activity: &'a Activity, id: &str) -> &'a Item {
    activity
        .items
        .iter()
        .find(|item| item.id == id)
        .unwrap_or_else(|| panic!("no item {id}"))
}

fn ids(items: &[Item]) -> Vec<&str> {
    items.iter().map(|item| item.id.as_str()).collect()
}

fn assistant(uuid: &str, parent: Option<&str>, block: Value) -> Value {
    json!({
        "type": "assistant",
        "message": { "id": "msg_01", "role": "assistant", "content": [block] },
        "parent_tool_use_id": parent,
        "uuid": uuid
    })
}

fn tool_result(id: &str, content: Value, is_error: Option<bool>) -> Value {
    let mut block = json!({ "type": "tool_result", "tool_use_id": id, "content": content });
    if let Some(is_error) = is_error {
        block["is_error"] = json!(is_error);
    }
    json!({ "type": "user", "message": { "role": "user", "content": [block] } })
}

mod antigravity;
mod claude;
mod codex;
mod opencode;

#[test]
fn the_buffer_keeps_the_newest_items_within_its_caps() {
    let mut activity = Activity::default();
    for n in 0..MAX_ITEMS + 10 {
        activity.push("status", Kind::Status, n as u64, |item| {
            item.text = format!("step {n}")
        });
    }
    assert_eq!(activity.items.len(), MAX_ITEMS);
    assert_eq!(
        activity.items.front().map(|item| item.text.as_str()),
        Some("step 10")
    );
    assert_eq!(
        activity.items.back().map(|item| item.seq),
        Some((MAX_ITEMS + 10) as u64)
    );

    let mut heavy = Activity::default();
    for n in 0..100 {
        heavy.upsert(&format!("msg-{n}"), Kind::Message, 0, |item| {
            item.text = "x".repeat(TEXT_CHARS)
        });
    }
    assert!(heavy.bytes <= MAX_BYTES);
    assert_eq!(
        heavy.bytes,
        heavy.items.iter().map(Item::weight).sum::<usize>()
    );
    assert_eq!(heavy.items.len(), MAX_BYTES / TEXT_CHARS);
    assert_eq!(
        heavy.items.back().map(|item| item.id.as_str()),
        Some("msg-99")
    );

    let mut tight = Activity::default();
    tight.upsert(PLAN_ID, Kind::Plan, 0, |item| {
        item.text = "plan".to_string()
    });
    for n in 0..MAX_BYTES / TEXT_CHARS {
        tight.upsert(&format!("msg-{n}"), Kind::Message, 0, |item| {
            item.text = "x".repeat(TEXT_CHARS)
        });
    }
    assert_eq!(tight.items.len(), MAX_BYTES / TEXT_CHARS + 1);
    tight.update(PLAN_ID, 0, |item| item.text = "y".repeat(TEXT_CHARS));
    assert_eq!(
        tight.items.front().map(|item| item.id.as_str()),
        Some(PLAN_ID)
    );
    assert!(tight.position("msg-0").is_none());
    assert!(tight.bytes <= MAX_BYTES);
}

#[test]
fn long_texts_are_cut_at_character_boundaries() {
    let mut activity = Activity::default();
    for _ in 0..3 {
        codex(
            &mut activity,
            notify(
                "item/agentMessage/delta",
                json!({ "itemId": "m", "delta": "ã€😀".repeat(1500) }),
            ),
        );
    }
    let message = item(&activity, "m");
    assert_eq!(message.text.chars().count(), TEXT_CHARS);
    assert!(message.text.ends_with("ã€😀"));

    let long = format!("echo {}", "é".repeat(TEXT_CHARS));
    let started =
        json!({ "type": "commandExecution", "id": "c", "command": long, "status": "inProgress" });
    codex(
        &mut activity,
        notify("item/started", json!({ "item": started })),
    );
    let command = item(&activity, "c");
    assert_eq!(command.text.chars().count(), TEXT_CHARS + 1);
    assert!(command.text.starts_with("echo é") && command.text.ends_with('…'));

    for _ in 0..5 {
        let delta = format!("{}\n", "ç".repeat(1000));
        codex(
            &mut activity,
            notify(
                "item/commandExecution/outputDelta",
                json!({ "itemId": "c", "delta": delta }),
            ),
        );
    }
    let output = item(&activity, "c").detail.clone().unwrap_or_default();
    assert_eq!(output.chars().count(), DETAIL_CHARS);
    assert!(output.ends_with("ç\n"));

    let completed = json!({ "type": "commandExecution", "id": "c", "command": "x", "status": "completed", "exitCode": 0 });
    codex(
        &mut activity,
        notify("item/completed", json!({ "item": completed })),
    );
    assert!(item(&activity, "c")
        .detail
        .as_deref()
        .is_some_and(|detail| detail.ends_with('ç')));

    let huge = format!("{}end\n", "€".repeat(500_000));
    let completed = json!({ "type": "commandExecution", "id": "big", "command": "x", "status": "completed", "exitCode": 0, "aggregatedOutput": huge });
    codex(
        &mut activity,
        notify("item/completed", json!({ "item": completed })),
    );
    let big = item(&activity, "big").detail.clone().unwrap_or_default();
    assert_eq!(big.chars().count(), DETAIL_CHARS);
    assert!(big.ends_with("€end"));

    claude(
        &mut activity,
        assistant(
            "u1",
            None,
            json!({ "type": "tool_use", "id": "toolu_r", "name": "Read", "input": {} }),
        ),
    );
    claude(
        &mut activity,
        tool_result("toolu_r", json!(format!("é{}", "😀".repeat(300_000))), None),
    );
    assert_eq!(
        item(&activity, "toolu_r")
            .detail
            .as_deref()
            .map(|detail| detail.chars().count()),
        Some(DETAIL_CHARS)
    );
    assert_eq!(
        activity.bytes,
        activity.items.iter().map(Item::weight).sum::<usize>()
    );
}

#[test]
fn identical_items_are_not_emitted_again_or_given_a_new_timestamp() {
    let mut activity = Activity::default();
    let message = notify(
        "item/completed",
        json!({ "item": { "id": "m", "type": "agentMessage", "text": "Done" } }),
    );
    record_codex(&mut activity, &message, CWD, 10);
    let first = activity.take_changed();
    assert_eq!(first.len(), 1);
    record_codex(&mut activity, &message, CWD, 20);
    assert!(!activity.dirty);
    assert!(activity.take_changed().is_empty());
    assert_eq!(item(&activity, "m").at, 10);

    record_codex(
        &mut activity,
        &notify(
            "item/completed",
            json!({ "item": { "id": "m", "type": "agentMessage", "text": "Corrected" } }),
        ),
        CWD,
        30,
    );
    let changed = activity.take_changed();
    assert_eq!(changed.len(), 1);
    assert_eq!(changed[0].text, "Corrected");
    assert_eq!(changed[0].at, 30);
    assert_eq!(changed[0].seq, first[0].seq);
}

#[test]
fn only_items_changed_since_the_last_take_are_handed_out() {
    let mut activity = Activity::default();
    codex(
        &mut activity,
        notify("turn/started", json!({ "turn": { "id": "t1" } })),
    );
    codex(
        &mut activity,
        notify(
            "item/agentMessage/delta",
            json!({ "itemId": "m", "delta": "Hi" }),
        ),
    );
    assert!(activity.dirty);
    assert_eq!(ids(&activity.take_changed()), ["turn:t1:started", "m"]);
    assert!(!activity.dirty);
    assert!(activity.take_changed().is_empty());

    codex(
        &mut activity,
        notify(
            "item/agentMessage/delta",
            json!({ "itemId": "m", "delta": " there" }),
        ),
    );
    let changed = activity.take_changed();
    assert_eq!(ids(&changed), ["m"]);
    assert_eq!((changed[0].text.as_str(), changed[0].seq), ("Hi there", 2));

    codex(
        &mut activity,
        notify(
            "turn/completed",
            json!({ "turn": { "id": "t1", "status": "completed" } }),
        ),
    );
    assert_eq!(ids(&activity.take_changed()), ["turn:t1:ended"]);
    assert_eq!(activity.items.len(), 3);
}

#[test]
fn the_hub_hands_each_job_its_own_changes_and_its_full_buffer() {
    let hub = Hub::default();
    hub.record(
        "job-01",
        CWD,
        Backend::Codex,
        &notify("turn/started", json!({ "turn": { "id": "t1" } })),
    );
    hub.record(
        "job-02",
        CWD,
        Backend::Claude,
        &assistant(
            "u1",
            None,
            json!({ "type": "tool_use", "id": "toolu_1", "name": "Bash", "input": { "command": "ls x" } }),
        ),
    );
    hub.record(
        "job-02",
        CWD,
        Backend::Claude,
        &tool_result(
            "toolu_1",
            json!("Exit code 2\nls: x: No such file"),
            Some(true),
        ),
    );

    let (observer, updates) = hub.drain();
    assert!(observer.is_none());
    let jobs: Vec<(&str, usize)> = updates
        .iter()
        .map(|update| (update.job_id.as_str(), update.items.len()))
        .collect();
    assert_eq!(jobs, [("job-01", 1), ("job-02", 1)]);
    assert!(hub.drain().1.is_empty());

    let status = hub.snapshot("job-01");
    assert_eq!(status["jobId"], "job-01");
    let keys: Vec<&str> = status["items"][0]
        .as_object()
        .map(|item| item.keys().map(String::as_str).collect())
        .unwrap_or_default();
    assert_eq!(keys, ["id", "seq", "at", "kind", "text"]);
    assert_eq!(status["items"][0]["kind"], "status");

    let command = &hub.snapshot("job-02")["items"][0];
    assert_eq!(command["kind"], "command");
    assert_eq!(command["state"], "failed");
    assert_eq!(command["exitCode"], 2);
    assert_eq!(command["detail"], "Exit code 2\nls: x: No such file");
    assert!(command["at"].as_u64().is_some_and(|at| at > 0));

    assert_eq!(
        hub.snapshot("job-99"),
        json!({ "jobId": "job-99", "items": [] })
    );
}

#[test]
fn the_hub_forgets_the_least_recently_active_job_past_its_limit() {
    let hub = Hub::default();
    for n in 0..=MAX_JOBS {
        hub.record(
            &format!("job-{n:02}"),
            CWD,
            Backend::Codex,
            &notify("turn/started", json!({ "turn": { "id": "t" } })),
        );
    }
    {
        let state = guard(&hub.state);
        assert_eq!(state.jobs.len(), MAX_JOBS);
        assert!(!state.jobs.contains_key("job-00"));
        assert!(state.jobs.contains_key(&format!("job-{MAX_JOBS:02}")));
        assert!(!state.pending.iter().any(|id| id == "job-00"));
    }

    let error = json!({ "error": { "message": "back again" } });
    hub.record("job-00", CWD, Backend::Codex, &notify("error", error));
    let revived = hub.snapshot("job-00");
    assert_eq!(revived["items"][0]["id"], "error-2");
    assert_eq!(revived["items"][0]["seq"], 2);
}

#[test]
fn the_flush_thread_batches_a_burst_into_few_updates() {
    let hub = Arc::new(Hub::default());
    let seen: Arc<Mutex<Vec<Value>>> = Arc::default();
    let sink = Arc::clone(&seen);
    Hub::set_observer(&hub, Arc::new(move |update| guard(&sink).push(update)));
    for n in 0..50 {
        let delta = format!("{n} ");
        hub.record(
            "job-01",
            CWD,
            Backend::Codex,
            &notify(
                "item/agentMessage/delta",
                json!({ "itemId": "m", "delta": delta }),
            ),
        );
    }
    let deadline = Instant::now() + Duration::from_secs(5);
    while guard(&seen).is_empty() && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(20));
    }
    thread::sleep(FLUSH_EVERY * 3);
    let seen = guard(&seen);
    assert!(
        !seen.is_empty() && seen.len() <= 3,
        "{} updates",
        seen.len()
    );
    let last = seen.last().cloned().unwrap_or_default();
    assert_eq!(last["jobId"], "job-01");
    assert!(last["items"][0]["text"]
        .as_str()
        .is_some_and(|text| text.ends_with("49 ")));
}

#[test]
fn the_core_serves_and_emits_the_activity_its_workers_recorded() {
    let core = super::super::Core::default();
    let emitted: Arc<Mutex<Vec<Value>>> = Arc::default();
    let sink = Arc::clone(&emitted);
    core.set_activity_observer(Arc::new(move |update| guard(&sink).push(update)));
    core.activity.record(
        "job-01",
        CWD,
        Backend::Codex,
        &notify("turn/started", json!({ "turn": { "id": "t1" } })),
    );
    let served = core.job_activity("job-01");
    assert_eq!(served["jobId"], "job-01");
    assert_eq!(served["items"][0]["text"], "Turn started");
    assert_eq!(
        core.job_activity("job-02"),
        json!({ "jobId": "job-02", "items": [] })
    );

    let deadline = Instant::now() + Duration::from_secs(5);
    while guard(&emitted).is_empty() && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(guard(&emitted).first(), Some(&served));
}

#[test]
fn command_output_loses_terminal_escapes_and_carriage_returns() {
    assert_eq!(clean_output("\u{1b}[32mok\u{1b}[0m\r\nnext"), "ok\nnext");
    assert_eq!(clean_output("\u{1b}]0;title\u{7}done"), "done");
    assert_eq!(clean_output("50%\r100%"), "50%\n100%");
    assert_eq!(clean_output("line\r"), "line\r");
    assert_eq!(clean_output("half\u{1b}[3"), "half\u{1b}[3");
    assert_eq!(
        clean_output(&format!("{}2mgreen", clean_output("half\u{1b}[3"))),
        "halfgreen"
    );
    assert_eq!(clean_output("a\u{1b}ébc"), "aébc");
}

#[test]
fn a_wrapped_shell_command_is_shown_as_the_script_it_runs() {
    assert_eq!(
        display_command(
            r#""C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command 'cargo test'"#,
            None
        ),
        "cargo test"
    );
    assert_eq!(
        display_command(
            r#"powershell.exe -NoProfile -Command "Set-Content -Path a.txt -Value 'x'""#,
            None
        ),
        "Set-Content -Path a.txt -Value 'x'"
    );
    assert_eq!(
        display_command(r#"/bin/bash -lc "echo \"hi\" && ls""#, None),
        r#"echo "hi" && ls"#
    );
    assert_eq!(display_command("cmd.exe /c dir /b", None), "dir /b");
    assert_eq!(display_command("cargo build", None), "cargo build");
    assert_eq!(
        display_command(
            r"C:\tools\run.exe --flag",
            Some(&json!([{ "type": "unknown", "command": "run --flag" }]))
        ),
        "run --flag"
    );
    assert_eq!(
        display_command("bash -lc 'it'\"'\"'s'", None),
        "'it'\"'\"'s'"
    );
}

#[test]
fn paths_inside_the_worker_folder_are_shown_relative_to_it() {
    assert_eq!(relative_path(r"D:\work\app\src\a.ts", CWD), r"src\a.ts");
    assert_eq!(relative_path("d:/WORK/app/src/a.ts", CWD), "src/a.ts");
    assert_eq!(
        relative_path(r"D:\work\application\a.ts", CWD),
        r"D:\work\application\a.ts"
    );
    assert_eq!(
        relative_path("/home/me/app/lib.rs", "/home/me/app/"),
        "lib.rs"
    );
    assert_eq!(relative_path("README.md", CWD), "README.md");
}
