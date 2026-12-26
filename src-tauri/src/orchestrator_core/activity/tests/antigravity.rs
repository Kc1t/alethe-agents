use super::super::antigravity::record_antigravity;
use super::*;

fn step(activity: &mut Activity, update: Value) {
    let message = json!({ "event": "step_update", "step_update": update });
    record_antigravity(activity, &message, "/work/app", 1_000);
}

// Shapes recorded from the real CLI, agy 1.6.
#[test]
fn a_command_runs_and_then_shows_its_code_apart_from_its_output() {
    let mut activity = Activity::default();
    let input = json!({ "CommandLine": "pwd" });
    step(
        &mut activity,
        json!({
            "step_index": 2, "state": "ACTIVE", "step_type": "tool", "tool_name": "run_command",
            "tool_info": { "name": "run_command", "parameters": input }
        }),
    );
    assert_eq!(item(&activity, "step:2").state, Some(State::Running));

    step(
        &mut activity,
        json!({
            "step_index": 2, "state": "DONE", "step_type": "tool", "tool_name": "run_command",
            "tool_info": {
                "name": "run_command", "parameters": input,
                "output": "Command exited with code 0.\n\nCommand output:\n/work/app\r\n"
            }
        }),
    );
    let ran = item(&activity, "step:2");
    assert_eq!((ran.kind, ran.text.as_str()), (Kind::Command, "pwd"));
    assert_eq!((ran.state, ran.exit_code), (Some(State::Done), Some(0)));
    assert_eq!(ran.detail.as_deref(), Some("/work/app\n"));
    assert_eq!(activity.items.len(), 1);
}

#[test]
fn a_refused_tool_is_failed_and_says_why() {
    let mut activity = Activity::default();
    step(
        &mut activity,
        json!({
            "step_index": 3, "state": "ERROR", "step_type": "tool", "tool_name": "write_file",
            "tool_info": {
                "name": "write_file", "parameters": { "Path": "/work/app/x.txt" },
                "error": { "type": "TOOL_ERROR", "message": "permission check failed" }
            }
        }),
    );
    let refused = item(&activity, "step:3");
    assert_eq!((refused.kind, refused.text.as_str()), (Kind::File, "x.txt"));
    assert_eq!(refused.state, Some(State::Failed));
    assert_eq!(refused.detail.as_deref(), Some("permission check failed"));
}

#[test]
fn a_reply_grows_piece_by_piece_and_a_silent_step_leaves_nothing() {
    let mut activity = Activity::default();
    step(
        &mut activity,
        json!({ "step_index": 1, "state": "DONE", "step_type": "agent_response" }),
    );
    assert!(activity.items.is_empty());
    for delta in ["Both ", "worked."] {
        step(
            &mut activity,
            json!({
                "step_index": 5, "state": "ACTIVE", "step_type": "agent_response",
                "text_delta": delta
            }),
        );
    }
    assert_eq!(item(&activity, "step:5").text, "Both worked.");
}

#[test]
fn a_turn_ends_with_a_status_line() {
    let mut activity = Activity::default();
    for result in [
        json!({ "status": "SUCCESS", "response": "done" }),
        json!({ "status": "ERROR", "error": "model not found" }),
    ] {
        let message = json!({ "event": "result", "result": result });
        record_antigravity(&mut activity, &message, "/work/app", 1_000);
    }
    let lines: Vec<&str> = activity
        .items
        .iter()
        .map(|item| item.text.as_str())
        .collect();
    assert_eq!(lines, ["Completed", "Failed: model not found"]);
}
