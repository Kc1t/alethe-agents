use super::super::opencode::record_opencode;
use super::*;

fn opencode(activity: &mut Activity, kind: &str, part: Value) {
    let message = json!({ "type": kind, "sessionID": "ses_1", "part": part });
    record_opencode(activity, &message, "/work/app", 1_000);
}

// Both shapes were recorded from the real CLI: 1.19 and 2.2.
#[test]
fn a_command_reads_the_same_from_both_major_versions() {
    let mut activity = Activity::default();
    opencode(
        &mut activity,
        "tool_use",
        json!({
            "type": "tool", "tool": "bash", "callID": "call_1", "id": "prt_1",
            "state": {
                "status": "completed", "input": { "command": "npm test" }, "output": "1 failed",
                "metadata": { "output": "1 failed", "exit": 1 }
            }
        }),
    );
    opencode(
        &mut activity,
        "tool_use",
        json!({
            "partID": "prt_2", "type": "tool", "id": "call_2", "tool": "shell",
            "state": {
                "status": "completed", "input": { "command": "cat b.txt" }, "output": "ok\n",
                "metadata": { "metadata": { "status": "completed", "exit": 0 } }
            }
        }),
    );

    let failed = item(&activity, "call_1");
    assert_eq!(
        (failed.kind, failed.text.as_str()),
        (Kind::Command, "npm test")
    );
    assert_eq!(
        (failed.state, failed.exit_code),
        (Some(State::Failed), Some(1))
    );
    let done = item(&activity, "call_2");
    assert_eq!(
        (done.kind, done.text.as_str()),
        (Kind::Command, "cat b.txt")
    );
    assert_eq!((done.state, done.exit_code), (Some(State::Done), Some(0)));
    assert_eq!(done.detail.as_deref(), Some("ok\n"));
}

#[test]
fn a_file_is_named_from_the_worker_folder_and_a_reply_is_a_message() {
    let mut activity = Activity::default();
    for (id, key) in [("call_1", "filePath"), ("call_2", "path")] {
        opencode(
            &mut activity,
            "tool_use",
            json!({
                "id": id, "tool": "write",
                "state": { "status": "completed", "input": { key: "/work/app/src/b.txt" } }
            }),
        );
        let written = item(&activity, id);
        assert_eq!(
            (written.kind, written.text.as_str()),
            (Kind::File, "src/b.txt")
        );
    }
    opencode(
        &mut activity,
        "text",
        json!({ "id": "prt_3", "text": "Done.\n" }),
    );
    assert_eq!(item(&activity, "prt_3").text, "Done.");
}

#[test]
fn only_the_end_of_the_turn_is_a_status_line() {
    let mut activity = Activity::default();
    opencode(
        &mut activity,
        "step_finish",
        json!({ "reason": "tool-calls" }),
    );
    assert!(activity.items.is_empty());
    opencode(&mut activity, "step_finish", json!({ "reason": "stop" }));
    assert_eq!(activity.items[0].text, "Completed");
}

#[test]
fn an_error_says_why_in_both_shapes() {
    for error in [
        json!({ "type": "provider.no-route", "message": "Model unavailable: nope/none" }),
        json!({ "name": "UnknownError", "data": { "message": "Model unavailable: nope/none" } }),
    ] {
        let mut activity = Activity::default();
        let message = json!({ "type": "error", "error": error });
        record_opencode(&mut activity, &message, "/work/app", 1_000);
        assert_eq!(activity.items[0].kind, Kind::Error);
        assert_eq!(activity.items[0].text, "Model unavailable: nope/none");
    }
}
