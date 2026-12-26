//! What an OpenCode worker sends back. `opencode run` prints one JSON event per line and exits when
//! the turn is over, so the turn is settled by the process ending, not by an event.

use super::*;

impl Core {
    /// Returns what went wrong when the event is an error; the exit that follows reports it.
    pub(super) fn on_worker_message_opencode(
        &self,
        job_id: &str,
        message: &Value,
    ) -> Option<String> {
        let mut inner = guard(&self.inner);
        let job = inner.jobs.get_mut(job_id)?;
        if job.thread_id.is_none() {
            job.thread_id = message
                .get("sessionID")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned);
        }
        let part = message.get("part").unwrap_or(&Value::Null);
        let mut failure = None;
        match message.get("type").and_then(Value::as_str).unwrap_or("") {
            "text" => {
                let text = part
                    .get("text")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim();
                if !text.is_empty() {
                    push_reply(&mut job.reply, text);
                    push_reply(&mut job.reply, "\n\n");
                    job.report = tail(text, REPLY_LIMIT);
                }
            }
            "step_finish" => {
                if let Some(tokens) = part.get("tokens") {
                    let step = opencode_token_count(tokens);
                    let total = job
                        .tokens
                        .as_ref()
                        .and_then(|tokens| tokens.get("total"))
                        .map(|total| add_token_counts(total, &step))
                        .unwrap_or_else(|| step.clone());
                    job.tokens = Some(json!({ "total": total, "last": step }));
                }
                // Free models and subscriptions report 0, which is no price at all.
                let cost = part.get("cost").and_then(Value::as_f64);
                if let Some(cost) = cost.filter(|cost| cost.is_finite() && *cost > 0.0) {
                    job.cost_usd = Some(job.cost_usd.unwrap_or_default() + cost);
                }
            }
            "error" => failure = Some(opencode_error(message)),
            _ => {}
        }
        self.notify(&inner);
        failure
    }
}

/// `{ "error": { "message" } }` on OpenCode 2, `{ "error": { "name", "data": { "message" } } }` on 1.
pub(super) fn opencode_error(message: &Value) -> String {
    let error = message.get("error").unwrap_or(&Value::Null);
    [
        error.get("message"),
        error.get("data").and_then(|data| data.get("message")),
        error.get("name"),
    ]
    .into_iter()
    .flatten()
    .find_map(Value::as_str)
    .unwrap_or("no reason given")
    .to_string()
}
