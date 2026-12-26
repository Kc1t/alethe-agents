//! Text and token helpers: trimming long texts, the worker's reply buffer, its time budget and
//! token counts.

use super::*;

/// `job-07` -> 7, so restored ids never collide with new ones.
pub(super) fn trailing_number(id: &str) -> u64 {
    id.rsplit('-')
        .next()
        .and_then(|tail| tail.parse::<u64>().ok())
        .unwrap_or(0)
}

/// Keeps the end of a long text: a worker's conclusion is the last thing it says, never the first.
pub(super) fn tail(text: &str, limit: usize) -> String {
    let trimmed = text.trim();
    let count = trimmed.chars().count();
    if count <= limit {
        return trimmed.to_string();
    }
    trimmed.chars().skip(count - limit).collect()
}

/// Appends to a worker's live reply and keeps only its last `REPLY_LIMIT` bytes. The cut moves
/// forward to a character boundary: splitting inside a multi-byte character panics, and a release
/// build aborts on panic, which closes the whole app.
pub(super) fn push_reply(reply: &mut String, text: &str) {
    reply.push_str(text);
    if reply.len() > REPLY_LIMIT {
        let mut cut = reply.len() - REPLY_LIMIT;
        while !reply.is_char_boundary(cut) {
            cut += 1;
        }
        *reply = reply.split_off(cut);
    }
}

#[cfg(test)]
mod reply_tests {
    use super::{push_reply, REPLY_LIMIT};

    // A cut inside a multi-byte character used to panic, and a release build aborts on panic (#256).
    #[test]
    fn a_long_reply_with_accents_is_trimmed_at_a_character_boundary() {
        let mut reply = String::new();
        // Each 'ã' is two bytes, so one more byte puts the cut in the middle of a character.
        push_reply(&mut reply, &"ã".repeat(REPLY_LIMIT));
        push_reply(&mut reply, "a");
        assert!(reply.len() <= REPLY_LIMIT);
        assert!(reply.ends_with("ãa"));

        push_reply(&mut reply, "çã");
        assert!(reply.len() <= REPLY_LIMIT);
        assert!(reply.ends_with("açã"));
    }

    #[test]
    fn a_short_reply_is_kept_whole() {
        let mut reply = String::from("olá");
        push_reply(&mut reply, ", revisão concluída");
        assert_eq!(reply, "olá, revisão concluída");
    }
}

/// The start of a long text, cut at a character boundary.
pub(super) fn head(text: &str, limit: usize) -> String {
    if text.chars().count() <= limit {
        return text.to_string();
    }
    let mut cut: String = text.chars().take(limit).collect();
    cut.push('…');
    cut
}

/// The worker's time budget, stated at the start of its first turn. A warning sent mid-turn does
/// not help: Codex only reads it once the text it is writing is done, which is often the answer
/// itself, and then spends another round replying to it.
pub(super) fn with_budget(text: String, timeout_ms: Option<u64>) -> String {
    let Some(seconds) = timeout_ms
        .map(|ms| ms / 1000)
        .filter(|seconds| *seconds > 0)
    else {
        return text;
    };
    format!(
        "[Alethe] Time budget: {seconds} s from now. Write your answer by {} s; anything not \
         written when the budget ends is lost.\n\n{text}",
        seconds * 7 / 10
    )
}

#[cfg(test)]
mod budget_tests {
    use super::with_budget;

    #[test]
    fn the_first_turn_states_the_budget_and_when_to_answer() {
        let text = with_budget("Review the diff.".into(), Some(600_000));
        assert!(text.starts_with("[Alethe] Time budget: 600 s"), "{text}");
        assert!(text.contains("by 420 s"), "{text}");
        assert!(text.ends_with("\n\nReview the diff."), "{text}");
    }

    #[test]
    fn a_worker_without_a_budget_gets_its_task_as_is() {
        assert_eq!(
            with_budget("Review the diff.".into(), None),
            "Review the diff."
        );
        assert_eq!(
            with_budget("Review the diff.".into(), Some(500)),
            "Review the diff."
        );
    }
}

fn token_value(value: &Value, key: &str) -> u64 {
    value.get(key).and_then(Value::as_u64).unwrap_or_default()
}

pub(super) fn claude_token_count(usage: &Value) -> Value {
    let input = token_value(usage, "input_tokens");
    let output = token_value(usage, "output_tokens");
    let cached = token_value(usage, "cache_read_input_tokens");
    let cache_creation = token_value(usage, "cache_creation_input_tokens");
    json!({
        "totalTokens": input
            .saturating_add(output)
            .saturating_add(cached)
            .saturating_add(cache_creation),
        "inputTokens": input,
        "outputTokens": output,
        "cachedInputTokens": cached,
        "cacheCreationInputTokens": cache_creation,
    })
}

/// One step's tokens, in the shape the board reads. The model's reasoning is output it paid for.
pub(super) fn opencode_token_count(tokens: &Value) -> Value {
    let cache = tokens.get("cache").unwrap_or(&Value::Null);
    claude_token_count(&json!({
        "input_tokens": token_value(tokens, "input"),
        "output_tokens": token_value(tokens, "output")
            .saturating_add(token_value(tokens, "reasoning")),
        "cache_read_input_tokens": token_value(cache, "read"),
        "cache_creation_input_tokens": token_value(cache, "write"),
    }))
}

/// Antigravity's `output_tokens` already holds its thinking.
pub(super) fn antigravity_token_count(usage: &Value) -> Value {
    claude_token_count(&json!({
        "input_tokens": token_value(usage, "input_tokens"),
        "output_tokens": token_value(usage, "output_tokens"),
        "cache_read_input_tokens": token_value(usage, "cache_read_tokens"),
    }))
}

pub(super) fn add_token_counts(total: &Value, turn: &Value) -> Value {
    combine_token_counts(total, turn, u64::saturating_add)
}

pub(super) fn subtract_token_counts(total: &Value, before: &Value) -> Value {
    combine_token_counts(total, before, u64::saturating_sub)
}

fn combine_token_counts(left: &Value, right: &Value, combine: fn(u64, u64) -> u64) -> Value {
    let both = |key: &str| combine(token_value(left, key), token_value(right, key));
    json!({
        "totalTokens": both("totalTokens"),
        "inputTokens": both("inputTokens"),
        "outputTokens": both("outputTokens"),
        "cachedInputTokens": both("cachedInputTokens"),
        "cacheCreationInputTokens": both("cacheCreationInputTokens"),
    })
}
