use serde_json::Value;

use super::super::opencode_error;
use super::codex::{plan_steps, record_plan};
use super::text::{clean_output, clip, labeled, non_empty, relative_path, text_at};
use super::{Activity, Kind, State, HINT_CHARS, HINT_KEYS, LINE_CHARS};

/// `opencode run --format json`: a tool is printed once, when it has finished.
pub(super) fn record_opencode(activity: &mut Activity, message: &Value, cwd: &str, now: u64) {
    let part = message.get("part").unwrap_or(&Value::Null);
    match text_at(message, "type") {
        "text" => said(activity, part, Kind::Message, now),
        "reasoning" => said(activity, part, Kind::Reasoning, now),
        "tool_use" => tool_used(activity, part, cwd, now),
        "step_finish" if text_at(part, "reason") == "stop" => {
            activity.push("status", Kind::Status, now, |item| {
                item.text = "Completed".to_string();
                item.state = Some(State::Done);
            });
        }
        "error" => {
            let text = clip(&opencode_error(message), LINE_CHARS);
            activity.push("error", Kind::Error, now, |item| item.text = text);
        }
        _ => {}
    }
}

fn said(activity: &mut Activity, part: &Value, kind: Kind, now: u64) {
    let text = text_at(part, "text").trim();
    if let (Some(id), Some(text)) = (non_empty(text_at(part, "id")), non_empty(text)) {
        activity.upsert(id, kind, now, |item| item.text = text.to_string());
    }
}

fn tool_used(activity: &mut Activity, part: &Value, cwd: &str, now: u64) {
    // `id` on OpenCode 2 is the call's, as `callID` is on 1.
    let Some(id) = non_empty(text_at(part, "callID")).or_else(|| non_empty(text_at(part, "id")))
    else {
        return;
    };
    let state = part.get("state").unwrap_or(&Value::Null);
    let input = state.get("input").unwrap_or(&Value::Null);
    let name = text_at(part, "tool");
    if name == "todowrite" {
        record_plan(
            activity,
            &plan_steps(input.get("todos"), "content"),
            None,
            now,
        );
        return;
    }
    let (kind, text) = opencode_tool(name, input, cwd);
    let metadata = state.get("metadata").unwrap_or(&Value::Null);
    let exit_code = [
        metadata.get("exit"),
        metadata
            .get("metadata")
            .and_then(|nested| nested.get("exit")),
    ]
    .into_iter()
    .flatten()
    .find_map(Value::as_i64);
    let failed = text_at(state, "status") == "error" || exit_code.is_some_and(|code| code != 0);
    let output = non_empty(text_at(state, "output"))
        .or_else(|| non_empty(text_at(state, "error")))
        .map(clean_output);
    activity.upsert(id, kind, now, |item| {
        item.text = text;
        item.state = Some(if failed { State::Failed } else { State::Done });
        item.exit_code = exit_code;
        item.detail = output;
    });
}

fn opencode_tool(name: &str, input: &Value, cwd: &str) -> (Kind, String) {
    let field = |key: &str| non_empty(text_at(input, key).trim());
    let path = || {
        field("filePath")
            .or_else(|| field("path"))
            .map(|path| relative_path(path, cwd))
    };
    match name {
        "bash" | "shell" => (Kind::Command, field("command").unwrap_or(name).to_string()),
        "write" | "edit" | "patch" | "apply_patch" => {
            (Kind::File, path().unwrap_or_else(|| name.to_string()))
        }
        "read" | "list" => (Kind::Tool, labeled(name, path())),
        _ => {
            let hint = HINT_KEYS.iter().find_map(|key| field(key));
            (
                Kind::Tool,
                labeled(
                    non_empty(name).unwrap_or("Tool"),
                    hint.map(|value| clip(value, HINT_CHARS)),
                ),
            )
        }
    }
}
