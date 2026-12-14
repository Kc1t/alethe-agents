use super::*;

#[test]
fn claude_tool_calls_run_until_their_results_come_back() {
    let mut activity = Activity::default();
    claude(
        &mut activity,
        assistant(
            "u1",
            None,
            json!({ "type": "thinking", "thinking": "", "signature": "s" }),
        ),
    );
    claude(
        &mut activity,
        assistant(
            "u2",
            None,
            json!({ "type": "text", "text": "Running it now." }),
        ),
    );
    claude(
        &mut activity,
        assistant(
            "u3",
            None,
            json!({ "type": "tool_use", "id": "toolu_1", "name": "Bash", "input": { "command": "echo hello-activity", "description": "Print" } }),
        ),
    );
    assert_eq!(item(&activity, "toolu_1").state, Some(State::Running));
    claude(
        &mut activity,
        tool_result("toolu_1", json!("hello-activity"), Some(false)),
    );
    claude(
        &mut activity,
        assistant(
            "u4",
            None,
            json!({ "type": "tool_use", "id": "toolu_2", "name": "Read", "input": { "file_path": r"D:\work\app\notes.txt" } }),
        ),
    );
    claude(
        &mut activity,
        tool_result("toolu_2", json!("1\tline one\n2\tline two\n3\t"), None),
    );
    claude(
        &mut activity,
        assistant(
            "u5",
            None,
            json!({ "type": "tool_use", "id": "toolu_3", "name": "Bash", "input": { "command": "exit 3" } }),
        ),
    );
    claude(
        &mut activity,
        tool_result("toolu_3", json!("Exit code 3"), Some(true)),
    );
    claude(
        &mut activity,
        assistant(
            "u6",
            None,
            json!({ "type": "tool_use", "id": "toolu_4", "name": "Edit", "input": { "file_path": r"D:\work\app\src\main.rs", "old_string": "a", "new_string": "b" } }),
        ),
    );
    claude(
        &mut activity,
        tool_result(
            "toolu_4",
            json!([{ "type": "text", "text": "The file was updated." }]),
            None,
        ),
    );

    assert_eq!(
        ids(&activity.items()),
        ["u2:text:0", "toolu_1", "toolu_2", "toolu_3", "toolu_4"]
    );
    assert_eq!(item(&activity, "u2:text:0").kind, Kind::Message);
    assert_eq!(item(&activity, "u2:text:0").text, "Running it now.");

    let echo = item(&activity, "toolu_1");
    assert_eq!(
        (echo.kind, echo.text.as_str()),
        (Kind::Command, "echo hello-activity")
    );
    assert_eq!((echo.state, echo.exit_code), (Some(State::Done), None));
    assert_eq!(echo.detail.as_deref(), Some("hello-activity"));

    let read = item(&activity, "toolu_2");
    assert_eq!(
        (read.kind, read.text.as_str()),
        (Kind::Tool, "Read notes.txt")
    );
    assert_eq!(read.state, Some(State::Done));
    assert_eq!(read.detail.as_deref(), Some("1\tline one\n2\tline two\n3"));

    let exit = item(&activity, "toolu_3");
    assert_eq!((exit.state, exit.exit_code), (Some(State::Failed), Some(3)));
    assert_eq!(exit.detail.as_deref(), Some("Exit code 3"));

    let edit = item(&activity, "toolu_4");
    assert_eq!(
        (edit.kind, edit.text.as_str()),
        (Kind::File, r"src\main.rs")
    );
    assert_eq!(edit.state, Some(State::Done));
    assert_eq!(edit.detail.as_deref(), Some("The file was updated."));
}

#[test]
fn claude_todos_results_denials_and_subagents_map_to_their_kinds() {
    let mut activity = Activity::default();
    let todos = json!({
        "type": "tool_use",
        "id": "toolu_t",
        "name": "TodoWrite",
        "input": { "todos": [
            { "content": "Read", "status": "completed", "activeForm": "Reading" },
            { "content": "Fix", "status": "in_progress", "activeForm": "Fixing" },
            { "content": "Test", "status": "pending", "activeForm": "Testing" }
        ] }
    });
    claude(&mut activity, assistant("u1", None, todos));
    claude(
        &mut activity,
        tool_result("toolu_t", json!("Todos have been modified"), None),
    );
    assert_eq!(ids(&activity.items()), [PLAN_ID]);
    assert_eq!(item(&activity, PLAN_ID).text, "1/3 · Fix");
    assert_eq!(
        item(&activity, PLAN_ID).detail.as_deref(),
        Some("✓ Read\n• Fix\n• Test")
    );

    claude(
        &mut activity,
        assistant(
            "u2",
            Some("toolu_agent"),
            json!({ "type": "text", "text": "subagent chatter" }),
        ),
    );
    claude(
        &mut activity,
        assistant(
            "u3",
            Some("toolu_agent"),
            json!({ "type": "tool_use", "id": "toolu_sub", "name": "Grep", "input": { "pattern": "fn main", "path": r"D:\work\app\src" } }),
        ),
    );
    assert_eq!(item(&activity, "toolu_sub").text, "Grep fn main in src");

    claude(
        &mut activity,
        json!({ "type": "system", "subtype": "permission_denied", "tool_name": "Bash", "tool_use_id": "toolu_x", "message": "Permission to use Bash has been denied." }),
    );
    claude(
        &mut activity,
        json!({ "type": "result", "subtype": "success", "is_error": false, "num_turns": 4, "total_cost_usd": 0.0315464, "result": "done", "terminal_reason": "completed", "uuid": "r1" }),
    );
    claude(
        &mut activity,
        json!({ "type": "result", "subtype": "error_max_turns", "is_error": true, "num_turns": 1, "terminal_reason": "max_turns", "uuid": "r2" }),
    );
    claude(
        &mut activity,
        json!({ "type": "result", "subtype": "error_during_execution", "is_error": true, "terminal_reason": "aborted_streaming", "uuid": "r3" }),
    );

    assert_eq!(
        ids(&activity.items()),
        [
            PLAN_ID,
            "toolu_sub",
            "error-3",
            "result:r1",
            "result:r2",
            "result:r3"
        ]
    );
    assert_eq!(item(&activity, "error-3").kind, Kind::Error);
    assert_eq!(
        item(&activity, "error-3").text,
        "Permission to use Bash has been denied."
    );
    assert_eq!(
        item(&activity, "result:r1").text,
        "Completed · 4 turns · $0.03"
    );
    assert_eq!(item(&activity, "result:r1").state, Some(State::Done));
    assert_eq!(
        item(&activity, "result:r2").text,
        "Failed: max turns · 1 turn"
    );
    assert_eq!(item(&activity, "result:r2").state, Some(State::Failed));
    assert_eq!(item(&activity, "result:r3").text, "Interrupted");
}
