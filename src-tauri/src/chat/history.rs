//! Reads a Claude session transcript back for the chat view.

use serde_json::Value;
use std::collections::VecDeque;
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::Path;

/// Newest user and assistant entries returned for one session.
pub(crate) const HISTORY_LINE_LIMIT: usize = 4000;

/// Entry fields the chat view never reads. `toolUseResult` repeats the tool output, base64 files
/// included, so a transcript with screenshots would otherwise ship tens of MB to the web view.
const UNUSED_ENTRY_FIELDS: [&str; 1] = ["toolUseResult"];

/// Drops the payloads the chat view does not render: it shows an image block as `[image]`.
fn slim_entry(mut entry: Value) -> Value {
    if let Some(object) = entry.as_object_mut() {
        for field in UNUSED_ENTRY_FIELDS {
            object.remove(field);
        }
    }
    if let Some(content) = entry.pointer_mut("/message/content") {
        drop_image_data(content);
    }
    entry
}

fn drop_image_data(value: &mut Value) {
    match value {
        Value::Array(items) => items.iter_mut().for_each(drop_image_data),
        Value::Object(object) => {
            if object.get("type").and_then(Value::as_str) == Some("image") {
                object.remove("source");
            } else if let Some(nested) = object.get_mut("content") {
                drop_image_data(nested);
            }
        }
        _ => {}
    }
}

pub(crate) fn read_history(path: &Path) -> Result<Vec<Value>, String> {
    let file = fs::File::open(path).map_err(|error| error.to_string())?;
    // Keep only the newest entries while reading, so a long transcript never sits whole in memory.
    let mut lines: VecDeque<Value> = VecDeque::with_capacity(HISTORY_LINE_LIMIT);
    for entry in BufReader::new(file)
        .lines()
        .map_while(Result::ok)
        .filter_map(|line| serde_json::from_str::<Value>(&line).ok())
        .filter(|entry| {
            matches!(
                entry.get("type").and_then(Value::as_str),
                Some("user" | "assistant")
            ) && entry.get("isSidechain").and_then(Value::as_bool) != Some(true)
        })
    {
        if lines.len() == HISTORY_LINE_LIMIT {
            lines.pop_front();
        }
        lines.push_back(slim_entry(entry));
    }
    Ok(lines.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_long_transcript_returns_only_the_newest_entries() {
        let dir = std::env::temp_dir().join(format!("alethe-chat-history-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("session.jsonl");
        let total = HISTORY_LINE_LIMIT + 25;
        let lines: Vec<String> = (0..total)
            .map(|index| format!(r#"{{"type":"user","index":{index}}}"#))
            .collect();
        fs::write(&path, lines.join("\n")).unwrap();
        let history = read_history(&path).unwrap();
        let _ = fs::remove_dir_all(&dir);
        assert_eq!(history.len(), HISTORY_LINE_LIMIT);
        assert_eq!(history[0]["index"], 25);
        assert_eq!(history[HISTORY_LINE_LIMIT - 1]["index"], total - 1);
    }

    #[test]
    fn image_data_and_tool_results_are_not_returned() {
        let entry = serde_json::json!({
            "type": "user",
            "toolUseResult": { "file": { "base64": "AAAA" } },
            "message": { "content": [
                { "type": "image", "source": { "type": "base64", "data": "AAAA" } },
                { "type": "tool_result", "content": [
                    { "type": "image", "source": { "data": "AAAA" } },
                    { "type": "text", "text": "kept" }
                ] }
            ] }
        });
        let slim = slim_entry(entry);
        assert!(slim.get("toolUseResult").is_none());
        let content = &slim["message"]["content"];
        assert_eq!(content[0], serde_json::json!({ "type": "image" }));
        assert_eq!(
            content[1]["content"][0],
            serde_json::json!({ "type": "image" })
        );
        assert_eq!(content[1]["content"][1]["text"], "kept");
    }
}
