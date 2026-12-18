use serde_json::Value;
use std::fs;
use std::io::BufReader;
use std::path::Path;

use super::parse::{
    clipped, content_text, question_text, read_capped_line, remote_questions, thinking_event,
    tool_summary,
};
use super::HandoffEvent;

/// `reasoning` adds the agent's thinking as `thinking` events (the voice narrator's view only:
/// handoffs and the remote view never carry it).
pub(super) fn claude_events(path: &Path, reasoning: bool) -> Result<Vec<HandoffEvent>, String> {
    let file = fs::File::open(path).map_err(|error| error.to_string())?;
    let mut reader = BufReader::with_capacity(64 * 1024, file);
    let mut buf = Vec::with_capacity(8 * 1024);
    let mut events = Vec::new();
    while read_capped_line(&mut reader, &mut buf).map_err(|error| error.to_string())? {
        let Ok(line) = std::str::from_utf8(&buf) else {
            continue;
        };
        let Ok(value) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        if value.get("isSidechain").and_then(Value::as_bool) == Some(true) {
            continue;
        }
        let kind = value.get("type").and_then(Value::as_str).unwrap_or("");
        if kind != "user" && kind != "assistant" {
            continue;
        }
        let content = value
            .get("message")
            .and_then(|message| message.get("content"))
            .unwrap_or(&Value::Null);
        if reasoning && kind == "assistant" {
            // Thinking comes before the text it led to; a redacted block has no text to say.
            for block in content.as_array().into_iter().flatten() {
                if block.get("type").and_then(Value::as_str) != Some("thinking") {
                    continue;
                }
                let thought = block.get("thinking").and_then(Value::as_str).unwrap_or("");
                if !thought.trim().is_empty() {
                    events.push(thinking_event(thought));
                }
            }
        }
        let text = content_text(content);
        if !text.trim().is_empty() {
            events.push(HandoffEvent {
                role: if kind == "user" { "user" } else { "assistant" },
                text: clipped(&text, if kind == "user" { 8_000 } else { 5_000 }),
                question_set_id: None,
                questions: None,
                tool: None,
            });
        }
        let Value::Array(blocks) = content else {
            continue;
        };
        for block in blocks {
            match block.get("type").and_then(Value::as_str).unwrap_or("") {
                "tool_use" => {
                    let name = block.get("name").and_then(Value::as_str).unwrap_or("tool");
                    let input = block.get("input").cloned().unwrap_or(Value::Null);
                    let questions = remote_questions(name, &input);
                    let tool = questions.is_none().then(|| tool_summary(name, &input));
                    let question_set_id = questions.as_ref().map(|_| {
                        clipped(
                            block
                                .get("id")
                                .and_then(Value::as_str)
                                .unwrap_or("claude-question"),
                            160,
                        )
                    });
                    events.push(HandoffEvent {
                        role: if questions.is_some() {
                            "question"
                        } else {
                            "tool"
                        },
                        text: questions
                            .as_deref()
                            .map(question_text)
                            .unwrap_or_else(|| clipped(&format!("{name}: {input}"), 1_200)),
                        question_set_id,
                        questions,
                        tool,
                    });
                }
                "tool_result" => {
                    let output = block.get("content").map(content_text).unwrap_or_default();
                    if !output.trim().is_empty() {
                        events.push(HandoffEvent {
                            role: "tool-result",
                            text: clipped(&output, 800),
                            question_set_id: None,
                            questions: None,
                            tool: None,
                        });
                    }
                }
                _ => {}
            }
        }
    }
    Ok(events)
}

/// `reasoning` adds Codex's reasoning summaries as `thinking` events, as for `claude_events`.
pub(super) fn codex_events(path: &Path, reasoning: bool) -> Result<Vec<HandoffEvent>, String> {
    let file = fs::File::open(path).map_err(|error| error.to_string())?;
    let mut reader = BufReader::with_capacity(64 * 1024, file);
    let mut buf = Vec::with_capacity(8 * 1024);
    let mut events = Vec::new();
    while read_capped_line(&mut reader, &mut buf).map_err(|error| error.to_string())? {
        let Ok(line) = std::str::from_utf8(&buf) else {
            continue;
        };
        let Ok(value) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        if value.get("type").and_then(Value::as_str) != Some("response_item") {
            continue;
        }
        let Some(payload) = value.get("payload") else {
            continue;
        };
        match payload.get("type").and_then(Value::as_str).unwrap_or("") {
            "message" => {
                let role = payload.get("role").and_then(Value::as_str).unwrap_or("");
                if role != "user" && role != "assistant" {
                    continue;
                }
                let text = payload.get("content").map(content_text).unwrap_or_default();
                if !text.trim().is_empty() {
                    events.push(HandoffEvent {
                        role: if role == "user" { "user" } else { "assistant" },
                        text: clipped(&text, if role == "user" { 8_000 } else { 5_000 }),
                        question_set_id: None,
                        questions: None,
                        tool: None,
                    });
                }
            }
            "custom_tool_call" | "function_call" => {
                let name = payload
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or("tool");
                let input = payload
                    .get("input")
                    .or_else(|| payload.get("arguments"))
                    .cloned()
                    .unwrap_or(Value::Null);
                let questions = remote_questions(name, &input);
                let tool = questions.is_none().then(|| tool_summary(name, &input));
                let question_set_id = questions.as_ref().map(|_| {
                    clipped(
                        payload
                            .get("call_id")
                            .or_else(|| payload.get("id"))
                            .and_then(Value::as_str)
                            .unwrap_or("codex-question"),
                        160,
                    )
                });
                events.push(HandoffEvent {
                    role: if questions.is_some() {
                        "question"
                    } else {
                        "tool"
                    },
                    text: questions
                        .as_deref()
                        .map(question_text)
                        .unwrap_or_else(|| clipped(&format!("{name}: {input}"), 1_200)),
                    question_set_id,
                    questions,
                    tool,
                });
            }
            "reasoning" if reasoning => {
                // The summary Codex shows while it works; `content` holds raw reasoning for the
                // models that expose it. Encrypted reasoning has neither.
                let thought = ["summary", "content"]
                    .iter()
                    .filter_map(|key| payload.get(*key).and_then(Value::as_array))
                    .flatten()
                    .filter_map(|part| part.get("text").and_then(Value::as_str))
                    .filter(|text| !text.trim().is_empty())
                    .collect::<Vec<_>>()
                    .join("\n\n");
                if !thought.is_empty() {
                    events.push(thinking_event(&thought));
                }
            }
            "custom_tool_call_output" | "function_call_output" => {
                let output = payload.get("output").map(content_text).unwrap_or_default();
                if !output.trim().is_empty() {
                    events.push(HandoffEvent {
                        role: "tool-result",
                        text: clipped(&output, 800),
                        question_set_id: None,
                        questions: None,
                        tool: None,
                    });
                }
            }
            _ => {}
        }
    }
    Ok(events)
}
