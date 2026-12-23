use super::*;

#[test]
fn a_codex_message_grows_with_its_deltas_in_one_item() {
    let mut activity = Activity::default();
    let started =
        json!({ "type": "agentMessage", "id": "msg_1", "text": "", "phase": "commentary" });
    codex(
        &mut activity,
        notify("item/started", json!({ "item": started, "turnId": "t1" })),
    );
    assert!(activity.items.is_empty());

    for delta in ["I", "’ll", " run", " the tests"] {
        codex(
            &mut activity,
            notify(
                "item/agentMessage/delta",
                json!({ "itemId": "msg_1", "delta": delta }),
            ),
        );
    }
    assert_eq!(activity.items.len(), 1);
    assert_eq!(item(&activity, "msg_1").kind, Kind::Message);
    assert_eq!(item(&activity, "msg_1").text, "I’ll run the tests");

    let completed =
        json!({ "type": "agentMessage", "id": "msg_1", "text": "I’ll run the tests.\n" });
    codex(
        &mut activity,
        notify("item/completed", json!({ "item": completed })),
    );
    assert_eq!(activity.items.len(), 1);
    assert_eq!(item(&activity, "msg_1").text, "I’ll run the tests.");
    assert_eq!(item(&activity, "msg_1").seq, 1);
}

#[test]
fn a_codex_command_streams_its_output_and_ends_with_its_exit_code() {
    let mut activity = Activity::default();
    let command = r#""C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\pwsh.exe" -Command 'echo hello-activity'"#;
    let started = json!({
        "type": "commandExecution",
        "id": "exec-1",
        "command": command,
        "cwd": CWD,
        "status": "inProgress",
        "commandActions": [{ "type": "unknown", "command": "echo hello-activity" }],
        "aggregatedOutput": null,
        "exitCode": null
    });
    codex(
        &mut activity,
        notify("item/started", json!({ "item": started.clone() })),
    );
    let running = item(&activity, "exec-1");
    assert_eq!(running.kind, Kind::Command);
    assert_eq!(running.text, "echo hello-activity");
    assert_eq!(running.state, Some(State::Running));
    assert_eq!(running.exit_code, None);

    for delta in ["hello-", "activity\r", "\n"] {
        codex(
            &mut activity,
            notify(
                "item/commandExecution/outputDelta",
                json!({ "itemId": "exec-1", "delta": delta }),
            ),
        );
    }
    assert_eq!(
        item(&activity, "exec-1").detail.as_deref(),
        Some("hello-activity\n")
    );

    let mut completed = started;
    completed["status"] = json!("completed");
    completed["exitCode"] = json!(0);
    completed["aggregatedOutput"] = json!("hello-activity\r\n");
    codex(
        &mut activity,
        notify("item/completed", json!({ "item": completed })),
    );
    let done = item(&activity, "exec-1");
    assert_eq!(done.state, Some(State::Done));
    assert_eq!(done.exit_code, Some(0));
    assert_eq!(done.detail.as_deref(), Some("hello-activity"));

    let failing = json!({
        "type": "commandExecution",
        "id": "exec-2",
        "command": "/bin/bash -lc 'exit 3'",
        "status": "failed",
        "commandActions": [],
        "aggregatedOutput": null,
        "exitCode": 3
    });
    codex(
        &mut activity,
        notify("item/completed", json!({ "item": failing })),
    );
    let failed = item(&activity, "exec-2");
    assert_eq!(failed.text, "exit 3");
    assert_eq!(failed.state, Some(State::Failed));
    assert_eq!(failed.exit_code, Some(3));
    assert_eq!(failed.detail, None);
}

#[test]
fn a_codex_file_change_names_its_paths_and_their_kinds() {
    let mut activity = Activity::default();
    let changes = json!([
        { "path": r"D:\work\app\src\a.ts", "kind": { "type": "update", "move_path": null }, "diff": "" },
        { "path": r"D:\work\app\src\b.ts", "kind": { "type": "add" }, "diff": "" },
        { "path": r"D:\work\app\src\c.ts", "kind": { "type": "delete" }, "diff": "" },
        { "path": r"D:\work\app\old.ts", "kind": { "type": "update", "move_path": r"D:\work\app\new.ts" }, "diff": "" }
    ]);
    let patch = json!({ "type": "fileChange", "id": "patch-1", "changes": changes, "status": "inProgress" });
    codex(
        &mut activity,
        notify("item/started", json!({ "item": patch.clone() })),
    );
    let running = item(&activity, "patch-1");
    assert_eq!(running.kind, Kind::File);
    assert_eq!(running.text, r"src\a.ts, src\b.ts (+2)");
    assert_eq!(
        running.detail.as_deref(),
        Some("update src\\a.ts\nadd src\\b.ts\ndelete src\\c.ts\nupdate old.ts → new.ts")
    );
    assert_eq!(running.state, Some(State::Running));

    let mut completed = patch;
    completed["status"] = json!("completed");
    codex(
        &mut activity,
        notify("item/completed", json!({ "item": completed })),
    );
    assert_eq!(item(&activity, "patch-1").state, Some(State::Done));
    assert_eq!(activity.items.len(), 1);
}

#[test]
fn a_codex_plan_is_one_item_updated_in_place() {
    let mut activity = Activity::default();
    let steps = [
        "Read the code",
        "Write the fix",
        "Add a test",
        "Run the tests",
        "Report",
    ];
    let plan = |statuses: [&str; 5]| {
        let plan: Vec<Value> = steps
            .iter()
            .zip(statuses)
            .map(|(step, status)| json!({ "step": step, "status": status }))
            .collect();
        notify(
            "turn/plan/updated",
            json!({ "turnId": "t1", "explanation": null, "plan": plan }),
        )
    };
    codex(
        &mut activity,
        plan(["completed", "completed", "inProgress", "pending", "pending"]),
    );
    let first = item(&activity, PLAN_ID);
    assert_eq!(first.kind, Kind::Plan);
    assert_eq!(first.text, "2/5 · Add a test");
    assert_eq!(
        first.detail.as_deref(),
        Some("✓ Read the code\n✓ Write the fix\n• Add a test\n• Run the tests\n• Report")
    );

    codex(&mut activity, plan(["completed"; 5]));
    assert_eq!(activity.items.len(), 1);
    assert_eq!(item(&activity, PLAN_ID).text, "5/5 · Report");
    assert_eq!(item(&activity, PLAN_ID).seq, 1);
}

#[test]
fn codex_turns_and_errors_become_status_and_error_items() {
    let mut activity = Activity::default();
    codex(
        &mut activity,
        notify(
            "turn/started",
            json!({ "turn": { "id": "t1", "status": "inProgress" } }),
        ),
    );
    codex(
        &mut activity,
        notify(
            "turn/completed",
            json!({ "turn": { "id": "t1", "status": "failed", "error": { "message": "boom" } } }),
        ),
    );
    codex(
        &mut activity,
        notify(
            "turn/completed",
            json!({ "turn": { "id": "t2", "status": "completed" } }),
        ),
    );
    codex(
        &mut activity,
        notify(
            "error",
            json!({ "error": { "message": "stream disconnected" }, "willRetry": true, "turnId": "t3" }),
        ),
    );
    codex(
        &mut activity,
        json!({ "id": 3, "error": { "code": -32600, "message": "unknown model" } }),
    );
    codex(
        &mut activity,
        json!({ "id": 7, "method": "item/commandExecution/requestApproval", "params": { "command": "rm" } }),
    );

    assert_eq!(
        ids(&activity.items()),
        [
            "turn:t1:started",
            "turn:t1:ended",
            "turn:t2:ended",
            "error-4",
            "error-5"
        ]
    );
    assert_eq!(item(&activity, "turn:t1:started").text, "Turn started");
    assert_eq!(item(&activity, "turn:t1:started").state, None);
    assert_eq!(item(&activity, "turn:t1:ended").text, "Turn failed: boom");
    assert_eq!(item(&activity, "turn:t1:ended").state, Some(State::Failed));
    assert_eq!(item(&activity, "turn:t2:ended").text, "Turn completed");
    assert_eq!(item(&activity, "turn:t2:ended").state, Some(State::Done));
    assert_eq!(item(&activity, "error-4").kind, Kind::Error);
    assert_eq!(
        item(&activity, "error-4").text,
        "stream disconnected (retrying)"
    );
    assert_eq!(item(&activity, "error-5").text, "unknown model");
    assert_eq!(
        item(&activity, "error-5").detail.as_deref(),
        Some("code -32600")
    );
}

#[test]
fn codex_reasoning_shows_its_summary_as_it_streams() {
    let mut activity = Activity::default();
    let reasoning = json!({ "type": "reasoning", "id": "rs_1", "summary": [], "content": [] });
    codex(
        &mut activity,
        notify("item/started", json!({ "item": reasoning })),
    );
    assert!(activity.items.is_empty());

    let delta = |text: &str| {
        notify(
            "item/reasoning/summaryTextDelta",
            json!({ "itemId": "rs_1", "delta": text, "summaryIndex": 0 }),
        )
    };
    codex(&mut activity, delta("Looking at"));
    codex(&mut activity, delta(" the parser"));
    codex(
        &mut activity,
        notify(
            "item/reasoning/summaryPartAdded",
            json!({ "itemId": "rs_1", "summaryIndex": 1 }),
        ),
    );
    codex(&mut activity, delta("Then the tests"));
    assert_eq!(item(&activity, "rs_1").kind, Kind::Reasoning);
    assert_eq!(
        item(&activity, "rs_1").text,
        "Looking at the parser\n\nThen the tests"
    );

    let completed = json!({
        "type": "reasoning",
        "id": "rs_1",
        "summary": ["Looking at the parser", "Then the tests"],
        "content": []
    });
    codex(
        &mut activity,
        notify("item/completed", json!({ "item": completed })),
    );
    assert_eq!(
        item(&activity, "rs_1").text,
        "Looking at the parser\n\nThen the tests"
    );
    assert_eq!(activity.items.len(), 1);
}

#[test]
fn a_codex_mcp_call_is_a_tool_item_with_its_result() {
    let mut activity = Activity::default();
    let call = json!({
        "type": "mcpToolCall",
        "id": "call-1",
        "server": "github",
        "tool": "search_issues",
        "status": "inProgress",
        "arguments": { "query": "crash" }
    });
    codex(
        &mut activity,
        notify("item/started", json!({ "item": call.clone() })),
    );
    assert_eq!(item(&activity, "call-1").kind, Kind::Tool);
    assert_eq!(item(&activity, "call-1").text, "github/search_issues");
    assert_eq!(item(&activity, "call-1").state, Some(State::Running));

    codex(
        &mut activity,
        notify(
            "item/mcpToolCall/progress",
            json!({ "itemId": "call-1", "message": "page 2" }),
        ),
    );
    assert_eq!(item(&activity, "call-1").detail.as_deref(), Some("page 2"));

    let mut completed = call.clone();
    completed["status"] = json!("completed");
    completed["result"] = json!({ "content": [{ "type": "text", "text": "3 issues" }] });
    codex(
        &mut activity,
        notify("item/completed", json!({ "item": completed })),
    );
    assert_eq!(item(&activity, "call-1").state, Some(State::Done));
    assert_eq!(
        item(&activity, "call-1").detail.as_deref(),
        Some("3 issues")
    );

    let mut failed = call;
    failed["id"] = json!("call-2");
    failed["status"] = json!("failed");
    failed["error"] = json!({ "message": "rate limited" });
    codex(
        &mut activity,
        notify("item/completed", json!({ "item": failed })),
    );
    assert_eq!(item(&activity, "call-2").state, Some(State::Failed));
    assert_eq!(
        item(&activity, "call-2").detail.as_deref(),
        Some("rate limited")
    );
}
