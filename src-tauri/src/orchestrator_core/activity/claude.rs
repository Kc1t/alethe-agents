use serde_json::Value;

use super::codex::{plan_steps, record_plan};
use super::text::{
    clip, exit_code_of, joined_name, labeled, non_empty, relative_path, result_text, text_at,
};
use super::{Activity, Item, Kind, State, HINT_CHARS, HINT_KEYS, LINE_CHARS};

pub(super) fn record_claude(activity: &mut Activity, message: &Value, cwd: &str, now: u64) {
    match text_at(message, "type") {
        "assistant" => claude_assistant(activity, message, cwd, now),
        "user" => claude_results(activity, message, now),
        "result" => claude_result(activity, message, now),
        "system" => match text_at(message, "subtype") {
            "permission_denied" => {
                let text = match non_empty(text_at(message, "message").trim()) {
                    Some(text) => clip(text, LINE_CHARS),
                    None => match non_empty(text_at(message, "tool_name")) {
                        Some(tool) => format!("Permission denied: {tool}"),
                        None => "Permission denied".to_string(),
                    },
                };
                activity.push("error", Kind::Error, now, |item| item.text = text);
            }
            "compact_boundary" => activity.push("status", Kind::Status, now, |item| {
                item.text = "Context compacted".to_string();
            }),
            _ => {}
        },
        _ => {}
    }
}

fn claude_assistant(activity: &mut Activity, message: &Value, cwd: &str, now: u64) {
    let body = message.get("message").unwrap_or(&Value::Null);
    let Some(blocks) = body.get("content").and_then(Value::as_array) else {
        return;
    };
    let nested = message
        .get("parent_tool_use_id")
        .is_some_and(|parent| !parent.is_null());
    // Each content block arrives as its own event sharing the message id, so the uuid keys it.
    let base = non_empty(text_at(message, "uuid"))
        .or_else(|| non_empty(text_at(body, "id")))
        .unwrap_or("assistant");
    for (index, block) in blocks.iter().enumerate() {
        let block_type = text_at(block, "type");
        let (kind, text) = match block_type {
            "text" => (Kind::Message, text_at(block, "text")),
            "thinking" => (Kind::Reasoning, text_at(block, "thinking")),
            "tool_use" => {
                claude_tool_use(activity, block, cwd, now);
                continue;
            }
            _ => continue,
        };
        let text = text.trim();
        if nested || text.is_empty() {
            continue;
        }
        activity.upsert(&format!("{base}:{block_type}:{index}"), kind, now, |item| {
            item.text = text.to_string();
        });
    }
}

fn claude_tool_use(activity: &mut Activity, block: &Value, cwd: &str, now: u64) {
    let id = text_at(block, "id");
    if id.is_empty() {
        return;
    }
    let name = text_at(block, "name");
    let input = block.get("input").unwrap_or(&Value::Null);
    if name == "TodoWrite" {
        record_plan(
            activity,
            &plan_steps(input.get("todos"), "content"),
            None,
            now,
        );
        return;
    }
    let (kind, text) = claude_tool(name, input, cwd);
    activity.upsert(id, kind, now, |item| {
        item.text = text;
        item.state.get_or_insert(State::Running);
    });
}

fn claude_tool(name: &str, input: &Value, cwd: &str) -> (Kind, String) {
    let field = |key: &str| non_empty(text_at(input, key).trim());
    let path = |key: &str| field(key).map(|path| relative_path(path, cwd));
    let hint = |key: &str| field(key).map(|value| clip(value, HINT_CHARS));
    match name {
        "Bash" => (Kind::Command, field("command").unwrap_or(name).to_string()),
        "Edit" | "Write" | "MultiEdit" => (
            Kind::File,
            path("file_path").unwrap_or_else(|| name.to_string()),
        ),
        "NotebookEdit" => (
            Kind::File,
            path("notebook_path").unwrap_or_else(|| name.to_string()),
        ),
        "Read" => (Kind::Tool, labeled(name, path("file_path"))),
        "Grep" => {
            let pattern = hint("pattern").map(|pattern| match path("path") {
                Some(dir) => format!("{pattern} in {dir}"),
                None => pattern,
            });
            (Kind::Tool, labeled(name, pattern))
        }
        "Glob" => (Kind::Tool, labeled(name, hint("pattern"))),
        "WebFetch" => (Kind::Tool, labeled(name, hint("url"))),
        "WebSearch" => (Kind::Tool, labeled(name, hint("query"))),
        "Agent" | "Task" => (Kind::Tool, labeled("Agent", hint("description"))),
        _ => {
            if let Some((server, tool)) = name
                .strip_prefix("mcp__")
                .and_then(|rest| rest.split_once("__"))
            {
                return (Kind::Tool, joined_name(server, tool));
            }
            let summary = HINT_KEYS.iter().find_map(|key| hint(key));
            (
                Kind::Tool,
                labeled(non_empty(name).unwrap_or("Tool"), summary),
            )
        }
    }
}

fn claude_results(activity: &mut Activity, message: &Value, now: u64) {
    let Some(blocks) = message
        .get("message")
        .and_then(|body| body.get("content"))
        .and_then(Value::as_array)
    else {
        return;
    };
    for block in blocks
        .iter()
        .filter(|block| text_at(block, "type") == "tool_result")
    {
        let failed = block
            .get("is_error")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let output = result_text(block.get("content"));
        let exit_code = output.as_deref().filter(|_| failed).and_then(exit_code_of);
        activity.update(text_at(block, "tool_use_id"), now, |item| {
            item.state = Some(if failed { State::Failed } else { State::Done });
            item.exit_code = exit_code.or(item.exit_code);
            item.detail = output;
        });
    }
}

fn claude_result(activity: &mut Activity, message: &Value, now: u64) {
    let failed = message
        .get("is_error")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let reason = text_at(message, "terminal_reason");
    let (headline, state) = if matches!(reason, "aborted_streaming" | "aborted_tools") {
        ("Interrupted".to_string(), State::Failed)
    } else if failed {
        let why = non_empty(text_at(message, "result").trim())
            .map(|text| clip(text, LINE_CHARS))
            .or_else(|| {
                non_empty(reason)
                    .or_else(|| non_empty(text_at(message, "subtype")))
                    .map(|code| code.replace('_', " "))
            });
        let headline = match why {
            Some(why) => format!("Failed: {why}"),
            None => "Failed".to_string(),
        };
        (headline, State::Failed)
    } else {
        ("Completed".to_string(), State::Done)
    };
    let mut parts = vec![headline];
    if let Some(turns) = message.get("num_turns").and_then(Value::as_u64) {
        parts.push(format!(
            "{turns} {}",
            if turns == 1 { "turn" } else { "turns" }
        ));
    }
    if let Some(cost) = message
        .get("total_cost_usd")
        .and_then(Value::as_f64)
        .filter(|cost| cost.is_finite() && *cost > 0.0)
    {
        parts.push(if cost < 0.01 {
            format!("${cost:.4}")
        } else {
            format!("${cost:.2}")
        });
    }
    let text = parts.join(" · ");
    let apply = |item: &mut Item| {
        item.text = text;
        item.state = Some(state);
    };
    match non_empty(text_at(message, "uuid")) {
        Some(uuid) => activity.upsert(&format!("result:{uuid}"), Kind::Status, now, apply),
        None => activity.push("status", Kind::Status, now, apply),
    }
}
