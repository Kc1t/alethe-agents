use serde_json::Value;

use super::text::{
    clean_output, clip, display_command, joined_name, labeled, non_empty, paragraphs, raw_tail,
    relative_path, result_text, text_at,
};
use super::{Activity, Item, Kind, State, HINT_CHARS, LINE_CHARS, PLAN_ID};

pub(super) fn record_codex(activity: &mut Activity, message: &Value, cwd: &str, now: u64) {
    let method = text_at(message, "method");
    if method.is_empty() {
        if let Some(error) = message.get("error") {
            let text = clip(
                non_empty(text_at(error, "message").trim())
                    .unwrap_or("The worker refused a request"),
                LINE_CHARS,
            );
            let code = error.get("code").and_then(Value::as_i64);
            activity.push("error", Kind::Error, now, |item| {
                item.text = text;
                item.detail = code.map(|code| format!("code {code}"));
            });
        }
        return;
    }
    if message.get("id").is_some() {
        return;
    }
    let params = message.get("params").unwrap_or(&Value::Null);
    match method {
        "turn/started" => {
            if let Some(turn) = params
                .get("turn")
                .and_then(|turn| non_empty(text_at(turn, "id")))
            {
                activity.upsert(&format!("turn:{turn}:started"), Kind::Status, now, |item| {
                    item.text = "Turn started".to_string();
                });
            }
        }
        "turn/completed" | "turn/failed" => turn_ended(activity, method, params, now),
        "turn/plan/updated" => {
            let steps = plan_steps(params.get("plan"), "step");
            let explanation = non_empty(text_at(params, "explanation").trim());
            record_plan(activity, &steps, explanation, now);
        }
        "item/started" | "item/completed" => {
            if let Some(item) = params.get("item") {
                codex_item(activity, item, method == "item/completed", cwd, now);
            }
        }
        "item/agentMessage/delta" | "item/plan/delta" => {
            append_text(activity, params, Kind::Message, now);
        }
        "item/reasoning/summaryTextDelta" => append_text(activity, params, Kind::Reasoning, now),
        "item/reasoning/summaryPartAdded" => {
            activity.update(text_at(params, "itemId"), now, |item| {
                if !item.text.is_empty() && !item.text.ends_with("\n\n") {
                    item.text.push_str("\n\n");
                }
            });
        }
        "item/commandExecution/outputDelta" => {
            let delta = text_at(params, "delta");
            if !delta.is_empty() {
                activity.update(text_at(params, "itemId"), now, |item| {
                    let mut output = item.detail.take().unwrap_or_default();
                    output.push_str(delta);
                    item.detail = Some(clean_output(&output));
                });
            }
        }
        "item/fileChange/patchUpdated" => {
            activity.update(text_at(params, "itemId"), now, |item| {
                describe_changes(item, params.get("changes"), cwd);
            });
        }
        "item/mcpToolCall/progress" => {
            let progress = text_at(params, "message").trim();
            if !progress.is_empty() {
                activity.update(text_at(params, "itemId"), now, |item| {
                    item.detail = Some(progress.to_string());
                });
            }
        }
        "error" => {
            let error = params.get("error").unwrap_or(&Value::Null);
            let mut text = clip(
                non_empty(text_at(error, "message").trim())
                    .unwrap_or("The worker reported an error"),
                LINE_CHARS,
            );
            if params.get("willRetry").and_then(Value::as_bool) == Some(true) {
                text.push_str(" (retrying)");
            }
            let detail = non_empty(text_at(error, "additionalDetails").trim()).map(str::to_string);
            activity.push("error", Kind::Error, now, |item| {
                item.text = text;
                item.detail = detail;
            });
        }
        "model/rerouted" => {
            let (from, to) = (text_at(params, "fromModel"), text_at(params, "toModel"));
            if !to.is_empty() {
                activity.push("status", Kind::Status, now, |item| {
                    item.text = format!("Model rerouted: {from} → {to}");
                });
            }
        }
        _ => {}
    }
}

fn turn_ended(activity: &mut Activity, method: &str, params: &Value, now: u64) {
    let turn = params.get("turn").unwrap_or(&Value::Null);
    let error = turn.get("error").unwrap_or(&Value::Null);
    let reason = non_empty(text_at(error, "message").trim());
    let (text, state) = match (method, text_at(turn, "status")) {
        ("turn/failed", _) | (_, "failed") => (
            match reason {
                Some(reason) => format!("Turn failed: {}", clip(reason, LINE_CHARS)),
                None => "Turn failed".to_string(),
            },
            State::Failed,
        ),
        (_, "interrupted") => ("Turn interrupted".to_string(), State::Failed),
        _ => ("Turn completed".to_string(), State::Done),
    };
    let detail = non_empty(text_at(error, "additionalDetails").trim()).map(str::to_string);
    let apply = |item: &mut Item| {
        item.text = text;
        item.state = Some(state);
        item.detail = detail;
    };
    match non_empty(text_at(turn, "id")) {
        Some(id) => activity.upsert(&format!("turn:{id}:ended"), Kind::Status, now, apply),
        None => activity.push("status", Kind::Status, now, apply),
    }
}

fn codex_item(activity: &mut Activity, item: &Value, completed: bool, cwd: &str, now: u64) {
    let id = text_at(item, "id");
    if id.is_empty() {
        return;
    }
    let status = text_at(item, "status");
    match text_at(item, "type") {
        "" | "userMessage" | "hookPrompt" | "functionCallOutput" => {}
        "agentMessage" | "plan" => {
            let text = text_at(item, "text").trim();
            if !text.is_empty() {
                activity.upsert(id, Kind::Message, now, |entry| {
                    entry.text = text.to_string()
                });
            }
        }
        "reasoning" => {
            if let Some(text) =
                paragraphs(item.get("summary")).or_else(|| paragraphs(item.get("content")))
            {
                activity.upsert(id, Kind::Reasoning, now, |entry| entry.text = text);
            }
        }
        "commandExecution" => {
            let command = display_command(text_at(item, "command"), item.get("commandActions"));
            let exit_code = item.get("exitCode").and_then(Value::as_i64);
            let output = item
                .get("aggregatedOutput")
                .and_then(Value::as_str)
                .map(|output| clean_output(raw_tail(output)).trim_end().to_string())
                .filter(|output| !output.is_empty());
            activity.upsert(id, Kind::Command, now, |entry| {
                entry.text = command;
                entry.state = Some(item_state(status, completed));
                entry.exit_code = exit_code.or(entry.exit_code);
                match output {
                    Some(output) => entry.detail = Some(output),
                    None if completed => {
                        if let Some(detail) = entry.detail.as_mut() {
                            let kept = detail.trim_end().len();
                            detail.truncate(kept);
                        }
                    }
                    None => {}
                }
                if status == "declined" && entry.detail.is_none() {
                    entry.detail = Some("Declined".to_string());
                }
            });
        }
        "fileChange" => {
            activity.upsert(id, Kind::File, now, |entry| {
                describe_changes(entry, item.get("changes"), cwd);
                entry.state = Some(item_state(status, completed));
            });
        }
        "mcpToolCall" => {
            let text = joined_name(text_at(item, "server"), text_at(item, "tool"));
            let detail = item
                .get("error")
                .and_then(|error| non_empty(text_at(error, "message").trim()))
                .map(str::to_string)
                .or_else(|| {
                    result_text(item.get("result").and_then(|result| result.get("content")))
                });
            tool_item(
                activity,
                id,
                text,
                item_state(status, completed),
                detail,
                now,
            );
        }
        "dynamicToolCall" => {
            let text = joined_name(text_at(item, "namespace"), text_at(item, "tool"));
            let detail = result_text(item.get("contentItems"));
            tool_item(
                activity,
                id,
                text,
                item_state(status, completed),
                detail,
                now,
            );
        }
        "collabAgentToolCall" => {
            let prompt =
                non_empty(text_at(item, "prompt").trim()).map(|prompt| clip(prompt, HINT_CHARS));
            let text = labeled(&format!("Agent {}", text_at(item, "tool")), prompt);
            tool_item(activity, id, text, item_state(status, completed), None, now);
        }
        "subAgentActivity" => {
            let kind = text_at(item, "kind");
            let state = match kind {
                "completed" => Some(State::Done),
                "interrupted" => Some(State::Failed),
                _ => None,
            };
            let text = format!("Subagent {} {kind}", text_at(item, "agentPath"));
            activity.upsert(id, Kind::Tool, now, |entry| {
                entry.text = text;
                entry.state = state;
            });
        }
        "webSearch" => {
            let text = web_search_text(item);
            tool_item(activity, id, text, item_state("", completed), None, now);
        }
        "imageView" => {
            let path = non_empty(text_at(item, "path")).map(|path| relative_path(path, cwd));
            tool_item(
                activity,
                id,
                labeled("View image", path),
                item_state("", completed),
                None,
                now,
            );
        }
        "imageGeneration" => {
            let prompt = non_empty(text_at(item, "revisedPrompt").trim()).map(str::to_string);
            let text = "Generate image".to_string();
            tool_item(
                activity,
                id,
                text,
                item_state(status, completed),
                prompt,
                now,
            );
        }
        "sleep" => {
            let seconds = item.get("durationMs").and_then(Value::as_u64).unwrap_or(0) / 1000;
            let text = format!("Wait {seconds}s");
            tool_item(activity, id, text, item_state("", completed), None, now);
        }
        "contextCompaction" => {
            activity.upsert(id, Kind::Status, now, |entry| {
                entry.text = if completed {
                    "Context compacted"
                } else {
                    "Compacting context"
                }
                .to_string();
                entry.state = Some(item_state("", completed));
            });
        }
        "enteredReviewMode" | "exitedReviewMode" => {
            let text = if text_at(item, "type") == "enteredReviewMode" {
                "Review started"
            } else {
                "Review finished"
            };
            activity.upsert(id, Kind::Status, now, |entry| entry.text = text.to_string());
        }
        other => {
            tool_item(
                activity,
                id,
                other.to_string(),
                item_state(status, completed),
                None,
                now,
            );
        }
    }
}

fn tool_item(
    activity: &mut Activity,
    id: &str,
    text: String,
    state: State,
    detail: Option<String>,
    now: u64,
) {
    activity.upsert(id, Kind::Tool, now, |entry| {
        entry.text = text;
        entry.state = Some(state);
        if detail.is_some() {
            entry.detail = detail;
        }
    });
}

fn item_state(status: &str, completed: bool) -> State {
    match status {
        "failed" | "declined" | "interrupted" => State::Failed,
        _ if completed => State::Done,
        "completed" => State::Done,
        _ => State::Running,
    }
}

fn append_text(activity: &mut Activity, params: &Value, kind: Kind, now: u64) {
    let (id, delta) = (text_at(params, "itemId"), text_at(params, "delta"));
    if !id.is_empty() && !delta.is_empty() {
        activity.upsert(id, kind, now, |item| item.text.push_str(delta));
    }
}

fn describe_changes(item: &mut Item, changes: Option<&Value>, cwd: &str) {
    let changes: Vec<(String, &str, Option<String>)> = changes
        .and_then(Value::as_array)
        .map(|changes| {
            changes
                .iter()
                .filter_map(|change| {
                    let path = non_empty(text_at(change, "path"))?;
                    let kind = change.get("kind").unwrap_or(&Value::Null);
                    let label = kind
                        .as_str()
                        .or_else(|| kind.get("type").and_then(Value::as_str))
                        .unwrap_or("update");
                    let moved =
                        non_empty(text_at(kind, "move_path")).map(|to| relative_path(to, cwd));
                    Some((relative_path(path, cwd), label, moved))
                })
                .collect()
        })
        .unwrap_or_default();
    if changes.is_empty() {
        if item.text.is_empty() {
            item.text = "File changes".to_string();
        }
        return;
    }
    let paths: Vec<&str> = changes.iter().map(|(path, _, _)| path.as_str()).collect();
    item.text = summarize_paths(&paths);
    item.detail = Some(
        changes
            .iter()
            .map(|(path, label, moved)| match moved {
                Some(to) => format!("{label} {path} → {to}"),
                None => format!("{label} {path}"),
            })
            .collect::<Vec<_>>()
            .join("\n"),
    );
}

fn summarize_paths(paths: &[&str]) -> String {
    match paths {
        [] => String::new(),
        [one] => one.to_string(),
        [first, second] => format!("{first}, {second}"),
        [first, second, rest @ ..] => format!("{first}, {second} (+{})", rest.len()),
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Step {
    Pending,
    Active,
    Completed,
}

pub(super) fn plan_steps(list: Option<&Value>, field: &str) -> Vec<(String, Step)> {
    list.and_then(Value::as_array)
        .map(|steps| {
            steps
                .iter()
                .filter_map(|step| {
                    let text = non_empty(text_at(step, field).trim())?;
                    let state = match text_at(step, "status") {
                        "completed" => Step::Completed,
                        "inProgress" | "in_progress" => Step::Active,
                        _ => Step::Pending,
                    };
                    Some((text.to_string(), state))
                })
                .collect()
        })
        .unwrap_or_default()
}

pub(super) fn record_plan(
    activity: &mut Activity,
    steps: &[(String, Step)],
    explanation: Option<&str>,
    now: u64,
) {
    let Some(last) = steps.last() else {
        return;
    };
    let done = steps
        .iter()
        .filter(|(_, step)| *step == Step::Completed)
        .count();
    let current = steps
        .iter()
        .find(|(_, step)| *step == Step::Active)
        .or_else(|| steps.iter().find(|(_, step)| *step == Step::Pending))
        .unwrap_or(last);
    let text = format!("{done}/{} · {}", steps.len(), current.0);
    let detail = explanation
        .map(str::to_string)
        .into_iter()
        .chain(steps.iter().map(|(text, step)| {
            let mark = if *step == Step::Completed {
                "✓"
            } else {
                "•"
            };
            format!("{mark} {text}")
        }))
        .collect::<Vec<_>>()
        .join("\n");
    activity.upsert(PLAN_ID, Kind::Plan, now, |item| {
        item.text = text;
        item.detail = Some(detail);
    });
}

fn web_search_text(item: &Value) -> String {
    let action = item.get("action").unwrap_or(&Value::Null);
    let first_query = action
        .get("queries")
        .and_then(Value::as_array)
        .and_then(|queries| {
            queries
                .iter()
                .filter_map(Value::as_str)
                .find(|query| !query.trim().is_empty())
        });
    let query = non_empty(text_at(item, "query").trim())
        .or_else(|| non_empty(text_at(action, "query").trim()))
        .or(first_query)
        .map(|query| clip(query.trim(), HINT_CHARS));
    let url = non_empty(text_at(action, "url")).map(|url| clip(url, HINT_CHARS));
    match text_at(action, "type") {
        "openPage" => labeled("Open", url),
        "findInPage" => {
            let pattern = non_empty(text_at(action, "pattern")).map(|pattern| match &url {
                Some(url) => format!("{pattern} in {url}"),
                None => pattern.to_string(),
            });
            labeled("Find", pattern)
        }
        _ => labeled("Search", query),
    }
}
