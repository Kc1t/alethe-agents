// Token usage read from single Claude and Codex transcript lines.

use serde::{Deserialize, Deserializer};
use std::collections::HashMap;

use super::ModelCost;

/// Only Claude lines that mention this key can carry usage; the rest are skipped unparsed.
const CLAUDE_USAGE_MARKER: &str = "\"usage\"";
/// Only Codex lines that mention this record type can carry token totals.
const CODEX_TOKEN_COUNT_MARKER: &str = "\"token_count\"";
const CODEX_TOKEN_COUNT_TYPE: &str = "token_count";
const UNKNOWN_MODEL: &str = "unknown";

/// A token count, or 0 for anything that is not a non-negative integer (as `Value::as_u64` read).
fn lenient_u64<'de, D: Deserializer<'de>>(deserializer: D) -> Result<u64, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum CountOrOther {
        Count(u64),
        Other(serde::de::IgnoredAny),
    }
    Ok(match CountOrOther::deserialize(deserializer)? {
        CountOrOther::Count(count) => count,
        CountOrOther::Other(_) => 0,
    })
}

fn lenient_optional_u64<'de, D: Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<u64>, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum CountOrOther {
        Count(u64),
        Other(serde::de::IgnoredAny),
    }
    Ok(match Option::<CountOrOther>::deserialize(deserializer)? {
        Some(CountOrOther::Count(count)) => Some(count),
        _ => None,
    })
}

#[derive(Deserialize)]
struct ClaudeLine {
    message: Option<ClaudeMessage>,
}

#[derive(Deserialize)]
struct ClaudeMessage {
    model: Option<String>,
    usage: Option<ClaudeUsage>,
}

#[derive(Deserialize)]
struct ClaudeUsage {
    #[serde(default, deserialize_with = "lenient_u64")]
    input_tokens: u64,
    #[serde(default, deserialize_with = "lenient_u64")]
    output_tokens: u64,
    #[serde(default, deserialize_with = "lenient_u64")]
    cache_read_input_tokens: u64,
    #[serde(default, deserialize_with = "lenient_u64")]
    cache_creation_input_tokens: u64,
    cache_creation: Option<ClaudeCacheCreation>,
}

#[derive(Deserialize)]
struct ClaudeCacheCreation {
    #[serde(default, deserialize_with = "lenient_optional_u64")]
    ephemeral_5m_input_tokens: Option<u64>,
    #[serde(default, deserialize_with = "lenient_optional_u64")]
    ephemeral_1h_input_tokens: Option<u64>,
}

pub(super) fn add_claude_line(by_model: &mut HashMap<String, ModelCost>, line: &str) {
    if !line.contains(CLAUDE_USAGE_MARKER) {
        return;
    }
    let Ok(ClaudeLine {
        message: Some(message),
    }) = serde_json::from_str::<ClaudeLine>(line)
    else {
        return;
    };
    let Some(usage) = message.usage else {
        return;
    };
    let model = message.model.unwrap_or_else(|| UNKNOWN_MODEL.to_string());
    let entry = by_model.entry(model.clone()).or_insert_with(|| ModelCost {
        model,
        ..Default::default()
    });
    entry.input += usage.input_tokens;
    entry.output += usage.output_tokens;
    entry.cache_read += usage.cache_read_input_tokens;
    // The 5m/1h breakdown comes in cache_creation; fall back to cache_creation_input_tokens as 5m.
    let split = usage
        .cache_creation
        .and_then(|cc| Some((cc.ephemeral_5m_input_tokens?, cc.ephemeral_1h_input_tokens?)));
    match split {
        Some((five_minutes, one_hour)) => {
            entry.cache_write_5m += five_minutes;
            entry.cache_write_1h += one_hour;
        }
        None => entry.cache_write_5m += usage.cache_creation_input_tokens,
    }
}

#[derive(Deserialize)]
struct CodexLine {
    payload: Option<CodexPayload>,
}

#[derive(Deserialize)]
struct CodexPayload {
    #[serde(rename = "type")]
    kind: Option<String>,
    info: Option<CodexInfo>,
}

#[derive(Deserialize)]
struct CodexInfo {
    total_token_usage: Option<CodexUsage>,
}

#[derive(Deserialize)]
struct CodexUsage {
    #[serde(default, deserialize_with = "lenient_u64")]
    input_tokens: u64,
    #[serde(default, deserialize_with = "lenient_u64")]
    output_tokens: u64,
    #[serde(default, deserialize_with = "lenient_u64")]
    cached_input_tokens: u64,
}

pub(super) fn add_codex_line(cost: &mut ModelCost, line: &str) {
    if !line.contains(CODEX_TOKEN_COUNT_MARKER) {
        return;
    }
    let Ok(CodexLine {
        payload: Some(payload),
    }) = serde_json::from_str::<CodexLine>(line)
    else {
        return;
    };
    if payload.kind.as_deref() != Some(CODEX_TOKEN_COUNT_TYPE) {
        return;
    }
    let Some(total) = payload.info.and_then(|info| info.total_token_usage) else {
        return;
    };
    cost.input = total.input_tokens;
    cost.output = total.output_tokens;
    cost.cache_read = total.cached_input_tokens;
}

#[cfg(test)]
mod tests {
    use super::{add_claude_line, add_codex_line};
    use crate::usage::agent_cost::ModelCost;
    use std::collections::HashMap;

    #[test]
    fn claude_lines_split_cache_writes_and_skip_lines_without_usage() {
        let mut totals = HashMap::new();
        add_claude_line(
            &mut totals,
            r#"{"type":"user","message":{"role":"user","content":"hi"}}"#,
        );
        add_claude_line(
            &mut totals,
            r#"{"message":{"model":"claude-opus-4-8","usage":{"input_tokens":3,"output_tokens":2,"cache_read_input_tokens":5,"cache_creation_input_tokens":9,"cache_creation":{"ephemeral_5m_input_tokens":4,"ephemeral_1h_input_tokens":5}}}}"#,
        );
        add_claude_line(
            &mut totals,
            r#"{"message":{"usage":{"input_tokens":1,"output_tokens":null,"cache_creation_input_tokens":7}}}"#,
        );
        let opus = &totals["claude-opus-4-8"];
        assert_eq!((opus.input, opus.output, opus.cache_read), (3, 2, 5));
        assert_eq!((opus.cache_write_5m, opus.cache_write_1h), (4, 5));
        let unknown = &totals["unknown"];
        assert_eq!(
            (unknown.input, unknown.output, unknown.cache_write_5m),
            (1, 0, 7)
        );
        assert_eq!(totals.len(), 2);
    }

    #[test]
    fn codex_lines_keep_only_token_count_totals() {
        let mut cost = ModelCost::default();
        add_codex_line(
            &mut cost,
            r#"{"type":"event_msg","payload":{"type":"agent_message","message":"token_count"}}"#,
        );
        assert_eq!(cost.input, 0);
        add_codex_line(
            &mut cost,
            r#"{"type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"input_tokens":40,"cached_input_tokens":10,"output_tokens":6}}}}"#,
        );
        assert_eq!((cost.input, cost.output, cost.cache_read), (40, 6, 10));
        add_codex_line(
            &mut cost,
            r#"{"type":"event_msg","payload":{"type":"token_count","info":null}}"#,
        );
        assert_eq!(cost.input, 40);
    }
}
