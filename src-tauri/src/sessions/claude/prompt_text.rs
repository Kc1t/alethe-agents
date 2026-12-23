//! Picks the text of a user turn and decides whether it reads as a prompt worth showing.

pub(super) fn first_text_block(line: &str) -> Option<String> {
    let value = serde_json::from_str::<serde_json::Value>(line).ok()?;
    let content = value
        .get("message")
        .and_then(|message| message.get("content"))?;
    match content {
        serde_json::Value::String(text) => Some(text.clone()),
        serde_json::Value::Array(blocks) => blocks.iter().find_map(|block| {
            block
                .get("text")
                .and_then(|text| text.as_str())
                .map(String::from)
        }),
        _ => None,
    }
}

pub(super) const PROMPT_SCAN_LIMIT: usize = 20;

fn tag_body<'a>(text: &'a str, tag: &str) -> Option<&'a str> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let start = text.find(&open)? + open.len();
    let end = text[start..].find(&close)? + start;
    Some(text[start..end].trim())
}

fn strip_tag_blocks(text: &str, tag: &str) -> String {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let mut rest = text;
    let mut out = String::with_capacity(text.len());
    while let Some(start) = rest.find(&open) {
        out.push_str(&rest[..start]);
        match rest[start..].find(&close) {
            Some(end) => rest = &rest[start + end + close.len()..],
            None => {
                rest = "";
                break;
            }
        }
    }
    out.push_str(rest);
    out
}

// Claude Code records slash commands, their output and caveats as user turns wrapped in tags
pub(super) fn prompt_title(text: &str) -> Option<String> {
    if let Some(command) = tag_body(text, "command-name").filter(|name| !name.is_empty()) {
        let args = tag_body(text, "command-args").unwrap_or("");
        let line = if args.is_empty() {
            command.to_string()
        } else {
            format!("{command} {args}")
        };
        return Some(line);
    }
    let cleaned = strip_tag_blocks(text, "system-reminder");
    let cleaned = cleaned.trim();
    if cleaned.is_empty() || cleaned.starts_with('<') || cleaned.starts_with("Caveat:") {
        return None;
    }
    Some(cleaned.to_string())
}
