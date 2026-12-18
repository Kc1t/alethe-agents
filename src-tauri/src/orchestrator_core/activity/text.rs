use serde_json::Value;

use super::{RAW_TAIL_BYTES, SCRIPT_FLAGS, SHELLS};

pub(super) fn exit_code_of(output: &str) -> Option<i64> {
    output
        .trim_start()
        .strip_prefix("Exit code ")?
        .split(|c: char| !c.is_ascii_digit() && c != '-')
        .next()?
        .parse()
        .ok()
}

pub(super) fn result_text(content: Option<&Value>) -> Option<String> {
    let joined;
    let text = match content? {
        Value::String(text) => text.as_str(),
        Value::Array(blocks) => {
            joined = blocks
                .iter()
                .filter_map(|block| block.get("text").and_then(Value::as_str))
                .collect::<Vec<_>>()
                .join("\n");
            joined.as_str()
        }
        _ => return None,
    };
    let text = clean_output(raw_tail(text)).trim().to_string();
    (!text.is_empty()).then_some(text)
}

pub(super) fn paragraphs(list: Option<&Value>) -> Option<String> {
    let text = list?
        .as_array()?
        .iter()
        .filter_map(Value::as_str)
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n");
    (!text.is_empty()).then_some(text)
}

pub(super) fn joined_name(namespace: &str, tool: &str) -> String {
    match (namespace.is_empty(), tool.is_empty()) {
        (false, false) => format!("{namespace}/{tool}"),
        (true, false) => tool.to_string(),
        (false, true) => namespace.to_string(),
        (true, true) => "Tool".to_string(),
    }
}

pub(super) fn labeled(label: &str, value: Option<String>) -> String {
    match value {
        Some(value) => format!("{label} {value}"),
        None => label.to_string(),
    }
}

pub(super) fn text_at<'a>(value: &'a Value, key: &str) -> &'a str {
    value.get(key).and_then(Value::as_str).unwrap_or_default()
}

pub(super) fn non_empty(text: &str) -> Option<&str> {
    (!text.is_empty()).then_some(text)
}

pub(super) fn relative_path(path: &str, cwd: &str) -> String {
    let base = cwd.trim_end_matches(['\\', '/']).as_bytes();
    let full = path.as_bytes();
    let separator = |byte: u8| byte == b'\\' || byte == b'/';
    let inside = !base.is_empty()
        && full.len() > base.len()
        && separator(full[base.len()])
        && full
            .iter()
            .zip(base)
            .all(|(a, b)| a.eq_ignore_ascii_case(b) || (separator(*a) && separator(*b)));
    if !inside {
        return path.to_string();
    }
    let rest = path[base.len()..].trim_start_matches(['\\', '/']);
    if rest.is_empty() {
        path.to_string()
    } else {
        rest.to_string()
    }
}

pub(super) fn display_command(command: &str, actions: Option<&Value>) -> String {
    if let Some(script) = unwrap_shell(command) {
        return script;
    }
    let actions: Vec<&str> = actions
        .and_then(Value::as_array)
        .map(|actions| {
            actions
                .iter()
                .filter_map(|action| non_empty(text_at(action, "command").trim()))
                .collect()
        })
        .unwrap_or_default();
    match actions.as_slice() {
        [only] => only.to_string(),
        _ => command.trim().to_string(),
    }
}

// Codex hands over the wrapped argv, e.g. `"…\pwsh.exe" -Command 'cargo test'`.
fn unwrap_shell(command: &str) -> Option<String> {
    let (program, mut rest) = next_token(command)?;
    let name = program
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();
    if !SHELLS.contains(&name.strip_suffix(".exe").unwrap_or(&name)) {
        return None;
    }
    loop {
        let (flag, after) = next_token(rest)?;
        if SCRIPT_FLAGS
            .iter()
            .any(|known| flag.eq_ignore_ascii_case(known))
        {
            let script = after.trim();
            return (!script.is_empty()).then(|| unquote(script));
        }
        if !flag.starts_with(['-', '/']) {
            return None;
        }
        rest = after;
    }
}

fn next_token(text: &str) -> Option<(String, &str)> {
    let text = text.trim_start();
    let quote = text.chars().next()?;
    if quote != '"' && quote != '\'' {
        let end = text.find(char::is_whitespace).unwrap_or(text.len());
        return Some((text[..end].to_string(), &text[end..]));
    }
    let mut escaped = false;
    for (index, ch) in text.char_indices().skip(1) {
        if escaped {
            escaped = false;
        } else if ch == '\\' && quote == '"' {
            escaped = true;
        } else if ch == quote {
            return Some((text[1..index].to_string(), &text[index + 1..]));
        }
    }
    None
}

fn unquote(script: &str) -> String {
    let double = script.starts_with('"');
    if double || script.starts_with('\'') {
        if let Some((inner, rest)) = next_token(script) {
            if rest.trim().is_empty() {
                return if double {
                    inner.replace("\\\"", "\"").replace("\\\\", "\\")
                } else {
                    inner
                };
            }
        }
    }
    script.to_string()
}

// An escape sequence cut off at the end is kept raw so the next chunk can complete it.
pub(super) fn clean_output(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let mut start = 0;
    let mut index = 0;
    while index < bytes.len() {
        match bytes[index] {
            0x1b => {
                out.push_str(&text[start..index]);
                let Some(end) = escape_end(bytes, index) else {
                    out.push_str(&text[index..]);
                    return out;
                };
                index = end;
                start = end;
            }
            b'\r' => {
                out.push_str(&text[start..index]);
                match bytes.get(index + 1) {
                    Some(b'\n') => {}
                    Some(_) => out.push('\n'),
                    None => out.push('\r'),
                }
                index += 1;
                start = index;
            }
            _ => index += 1,
        }
    }
    out.push_str(&text[start..]);
    out
}

fn escape_end(bytes: &[u8], at: usize) -> Option<usize> {
    match *bytes.get(at + 1)? {
        b'[' => (at + 2..bytes.len())
            .find(|&index| (0x40..=0x7e).contains(&bytes[index]))
            .map(|index| index + 1),
        b']' => (at + 2..bytes.len()).find_map(|index| match bytes[index] {
            0x07 => Some(index + 1),
            0x1b if bytes.get(index + 1) == Some(&b'\\') => Some(index + 2),
            _ => None,
        }),
        next if next.is_ascii() => Some(at + 2),
        _ => Some(at + 1),
    }
}

pub(super) fn raw_tail(text: &str) -> &str {
    let Some(mut cut) = text.len().checked_sub(RAW_TAIL_BYTES) else {
        return text;
    };
    while !text.is_char_boundary(cut) {
        cut += 1;
    }
    &text[cut..]
}

pub(super) fn clip(text: &str, limit: usize) -> String {
    match text.char_indices().nth(limit) {
        Some((cut, _)) => format!("{}…", &text[..cut]),
        None => text.to_string(),
    }
}

pub(super) fn keep_head(text: &mut String, limit: usize) {
    if text.len() <= limit {
        return;
    }
    if let Some((cut, _)) = text.char_indices().nth(limit) {
        text.truncate(cut);
        text.push('…');
    }
}

pub(super) fn keep_tail(text: &mut String, limit: usize) {
    if text.len() <= limit {
        return;
    }
    let count = text.chars().count();
    if count <= limit {
        return;
    }
    if let Some((cut, _)) = text.char_indices().nth(count - limit) {
        text.drain(..cut);
    }
}
