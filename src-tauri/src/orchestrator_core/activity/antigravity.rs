use serde_json::Value;

use super::text::{clean_output, clip, labeled, non_empty, relative_path, text_at};
use super::{Activity, Kind, State, HINT_CHARS, LINE_CHARS};

const PATH_KEYS: [&str; 5] = [
    "Path",
    "AbsolutePath",
    "TargetFile",
    "DirectoryPath",
    "SearchPath",
];

pub(super) fn record_antigravity(activity: &mut Activity, message: &Value, cwd: &str, now: u64) {
    match text_at(message, "event") {
        "step_update" => {
            if let Some(step) = message.get("step_update") {
                step_update(activity, step, cwd, now);
            }
        }
        "result" => {
            let result = message.get("result").unwrap_or(&Value::Null);
            let (text, state) = if text_at(result, "status") == "SUCCESS" {
                ("Completed".to_string(), State::Done)
            } else {
                let why = non_empty(text_at(result, "error").trim());
                let why = why.map(|why| format!("Failed: {}", clip(why, LINE_CHARS)));
                (why.unwrap_or_else(|| "Failed".to_string()), State::Failed)
            };
            activity.push("status", Kind::Status, now, |item| {
                item.text = text;
                item.state = Some(state);
            });
        }
        _ => {}
    }
}

fn step_update(activity: &mut Activity, step: &Value, cwd: &str, now: u64) {
    // Counted from the start of the conversation, so a resumed worker never reuses one.
    let Some(index) = step.get("step_index").and_then(Value::as_u64) else {
        return;
    };
    let id = format!("step:{index}");
    match text_at(step, "step_type") {
        "agent_response" => {
            let delta = text_at(step, "text_delta");
            if !delta.trim().is_empty() || activity.position(&id).is_some() {
                activity.upsert(&id, Kind::Message, now, |item| item.text.push_str(delta));
            }
        }
        "tool" => {
            let info = step.get("tool_info").unwrap_or(&Value::Null);
            let input = info.get("parameters").unwrap_or(&Value::Null);
            let (kind, text) = antigravity_tool(text_at(step, "tool_name"), input, cwd);
            let state = match text_at(step, "state") {
                "DONE" => State::Done,
                "ERROR" => State::Failed,
                _ => State::Running,
            };
            let printed = text_at(info, "output");
            let (exit_code, printed) = split_exit_code(printed);
            let detail = non_empty(printed)
                .or_else(|| {
                    info.get("error")
                        .and_then(|e| non_empty(text_at(e, "message")))
                })
                .map(clean_output);
            activity.upsert(&id, kind, now, |item| {
                item.text = text;
                item.state = Some(if exit_code.is_some_and(|code| code != 0) {
                    State::Failed
                } else {
                    state
                });
                item.exit_code = exit_code;
                item.detail = detail;
            });
        }
        _ => {}
    }
}

/// `Command exited with code 0.\n\nCommand output:\n…`: the code apart from what was printed.
fn split_exit_code(output: &str) -> (Option<i64>, &str) {
    let Some(rest) = output.strip_prefix("Command exited with code ") else {
        return (None, output);
    };
    let Some((code, rest)) = rest.split_once('.') else {
        return (None, output);
    };
    let Ok(code) = code.parse::<i64>() else {
        return (None, output);
    };
    let printed = rest.trim_start();
    let printed = printed.strip_prefix("Command output:").unwrap_or(printed);
    (Some(code), printed.trim_start_matches(['\r', '\n']))
}

fn antigravity_tool(name: &str, input: &Value, cwd: &str) -> (Kind, String) {
    let field = |key: &str| non_empty(text_at(input, key).trim());
    let path = PATH_KEYS
        .iter()
        .find_map(|key| field(key))
        .map(|path| relative_path(path, cwd));
    match name {
        "run_command" => (
            Kind::Command,
            field("CommandLine").unwrap_or(name).to_string(),
        ),
        "write_file"
        | "write_to_file"
        | "replace_file_content"
        | "multi_replace_file_content"
        | "notebook_edit" => (Kind::File, path.unwrap_or_else(|| name.to_string())),
        _ => {
            // Its tools name their inputs their own way; the first short text says enough.
            let hint = field("Query")
                .or_else(|| field("Pattern"))
                .or_else(|| field("Url"))
                .map(ToOwned::to_owned)
                .or(path)
                .or_else(|| {
                    input
                        .as_object()?
                        .values()
                        .filter_map(Value::as_str)
                        .find(|value| !value.trim().is_empty())
                        .map(ToOwned::to_owned)
                });
            (
                Kind::Tool,
                labeled(
                    non_empty(name).unwrap_or("Tool"),
                    hint.map(|hint| clip(&hint, HINT_CHARS)),
                ),
            )
        }
    }
}
