use serde_json::Value;
use std::io::BufRead;

use super::{
    HandoffEvent, RemoteQuestion, RemoteQuestionOption, ToolSummary, MAX_SOURCE_LINE_BYTES,
};

pub(super) fn read_capped_line(
    reader: &mut impl BufRead,
    buf: &mut Vec<u8>,
) -> std::io::Result<bool> {
    buf.clear();
    let mut consumed_any = false;
    loop {
        let available = reader.fill_buf()?;
        if available.is_empty() {
            return Ok(consumed_any);
        }
        consumed_any = true;
        let newline = available.iter().position(|byte| *byte == b'\n');
        let chunk_len = newline.unwrap_or(available.len());
        if buf.len() < MAX_SOURCE_LINE_BYTES {
            let take = chunk_len.min(MAX_SOURCE_LINE_BYTES - buf.len());
            buf.extend_from_slice(&available[..take]);
        }
        match newline {
            Some(index) => {
                reader.consume(index + 1);
                return Ok(true);
            }
            None => {
                let len = available.len();
                reader.consume(len);
            }
        }
    }
}

pub(super) fn clipped(value: &str, max_chars: usize) -> String {
    let value = value.trim();
    if value.chars().count() <= max_chars {
        return value.to_string();
    }
    let mut result: String = value.chars().take(max_chars.saturating_sub(1)).collect();
    result.push('…');
    result
}

pub(super) fn content_text(content: &Value) -> String {
    match content {
        Value::String(text) => text.clone(),
        Value::Array(blocks) => blocks
            .iter()
            .filter_map(|block| {
                let kind = block.get("type").and_then(Value::as_str).unwrap_or("");
                match kind {
                    "text" | "input_text" | "output_text" => block
                        .get("text")
                        .and_then(Value::as_str)
                        .map(ToOwned::to_owned),
                    _ => None,
                }
            })
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

pub(super) fn remote_questions(name: &str, input: &Value) -> Option<Vec<RemoteQuestion>> {
    if !name.eq_ignore_ascii_case("AskUserQuestion")
        && !name.eq_ignore_ascii_case("request_user_input")
    {
        return None;
    }
    let parsed;
    let input = if let Value::String(value) = input {
        parsed = serde_json::from_str::<Value>(value).ok()?;
        &parsed
    } else {
        input
    };
    let questions = input.get("questions")?.as_array()?;
    let result = questions
        .iter()
        .take(3)
        .enumerate()
        .filter_map(|(index, value)| {
            let question = clipped(value.get("question")?.as_str()?, 1_000);
            let options = value
                .get("options")?
                .as_array()?
                .iter()
                .take(8)
                .filter_map(|option| {
                    let label = clipped(option.get("label")?.as_str()?, 160);
                    (!label.is_empty()).then(|| RemoteQuestionOption {
                        label,
                        description: clipped(
                            option
                                .get("description")
                                .and_then(Value::as_str)
                                .unwrap_or_default(),
                            500,
                        ),
                    })
                })
                .collect::<Vec<_>>();
            (!question.is_empty() && !options.is_empty()).then(|| RemoteQuestion {
                id: value
                    .get("id")
                    .and_then(Value::as_str)
                    .map(|id| clipped(id, 80))
                    .unwrap_or_else(|| format!("question-{}", index + 1)),
                header: clipped(
                    value
                        .get("header")
                        .and_then(Value::as_str)
                        .unwrap_or("Question"),
                    80,
                ),
                question,
                multi_select: value
                    .get("multiSelect")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
                options,
            })
        })
        .collect::<Vec<_>>();
    (!result.is_empty()).then_some(result)
}

pub(super) fn question_text(questions: &[RemoteQuestion]) -> String {
    questions
        .iter()
        .map(|question| {
            let options = question
                .options
                .iter()
                .map(|option| option.label.as_str())
                .collect::<Vec<_>>()
                .join(", ");
            format!("{}: {} ({options})", question.header, question.question)
        })
        .collect::<Vec<_>>()
        .join("\n")
}

pub(super) fn thinking_event(text: &str) -> HandoffEvent {
    HandoffEvent {
        role: "thinking",
        text: clipped(text, 5_000),
        question_set_id: None,
        questions: None,
        tool: None,
    }
}

/// The name of a tool call and the parts of its input worth saying. Claude passes an object;
/// Codex a JSON string (`function_call`) or raw text (`custom_tool_call`, such as a patch).
pub(super) fn tool_summary(name: &str, input: &Value) -> ToolSummary {
    let parsed;
    let input = match input {
        Value::String(text) => match serde_json::from_str::<Value>(text) {
            Ok(value @ Value::Object(_)) => {
                parsed = value;
                &parsed
            }
            _ => input,
        },
        _ => input,
    };
    let field = |key: &str| {
        input
            .get(key)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|text| !text.is_empty())
    };
    let command = match input.get("command").or_else(|| input.get("cmd")) {
        Some(Value::String(command)) => Some(command.clone()),
        // `["bash", "-lc", "npm test"]`: the script is the last part.
        Some(Value::Array(parts)) => {
            let parts: Vec<&str> = parts.iter().filter_map(Value::as_str).collect();
            match parts.as_slice() {
                [shell, flag, script] if shell.ends_with("sh") && flag.starts_with('-') => {
                    Some((*script).to_string())
                }
                _ => Some(parts.join(" ")),
            }
        }
        _ => None,
    };
    // A patch names its files on `*** Update File: …` lines; the first is said.
    let patch = input
        .as_str()
        .or_else(|| field("input"))
        .or_else(|| field("patch"));
    let patched = patch.and_then(|patch| {
        patch.lines().find_map(|line| {
            ["*** Update File: ", "*** Add File: ", "*** Delete File: "]
                .iter()
                .find_map(|prefix| line.strip_prefix(prefix))
                .map(str::trim)
                .filter(|path| !path.is_empty())
        })
    });
    let path = field("file_path")
        .or_else(|| field("notebook_path"))
        .or_else(|| field("path"))
        .or(patched);
    ToolSummary {
        name: clipped(name, 120),
        command: command
            .map(|command| clipped(&command, 300))
            .filter(|command| !command.is_empty()),
        path: path.map(|path| clipped(path, 300)),
        description: field("description").map(|text| clipped(text, 200)),
    }
}
