//! What an Antigravity worker sends back: one JSON event per line, a `result` at the end of each
//! turn, and a process that then waits for the next one.

use super::*;

impl Core {
    pub(super) fn on_worker_message_antigravity(&self, job_id: &str, message: &Value) {
        match message.get("event").and_then(Value::as_str).unwrap_or("") {
            "init" => {
                let mut inner = guard(&self.inner);
                if let Some(job) = inner.jobs.get_mut(job_id) {
                    keep_conversation(job, message);
                }
                self.notify(&inner);
            }
            "step_update" => {
                let step = message.get("step_update").unwrap_or(&Value::Null);
                let delta = step.get("text_delta").and_then(Value::as_str);
                let speaking =
                    step.get("step_type").and_then(Value::as_str) == Some("agent_response");
                let Some(delta) = delta.filter(|delta| speaking && !delta.is_empty()) else {
                    return;
                };
                let mut inner = guard(&self.inner);
                if let Some(job) = inner.jobs.get_mut(job_id) {
                    push_reply(&mut job.reply, delta);
                }
                self.notify(&inner);
            }
            "result" => {
                self.on_antigravity_result(job_id, message.get("result").unwrap_or(&Value::Null))
            }
            _ => {}
        }
    }

    fn on_antigravity_result(&self, job_id: &str, result: &Value) {
        let text = |key: &str| {
            result
                .get(key)
                .and_then(Value::as_str)
                .unwrap_or_default()
                .trim()
                .to_string()
        };
        let written = {
            let mut inner = guard(&self.inner);
            let Some(job) = inner.jobs.get_mut(job_id) else {
                return;
            };
            keep_conversation(job, result);
            if let Some(usage) = result.get("usage") {
                // Counted by the CLI since the conversation began, resumed turns included.
                let total = antigravity_token_count(usage);
                let last = match job.tokens.as_ref().and_then(|tokens| tokens.get("total")) {
                    Some(before) => subtract_token_counts(&total, before),
                    None => total.clone(),
                };
                job.tokens = Some(json!({ "total": total, "last": last }));
            }
            if job.awaiting_steer {
                // Being stopped for a correction: what it finished meanwhile is not the answer.
                return;
            }
            tail(job.reply.trim(), REPLY_LIMIT)
        };
        self.refresh_diff(job_id);
        if result.get("status").and_then(Value::as_str) == Some("SUCCESS") {
            let response = text("response");
            let summary = if response.is_empty() {
                written
            } else {
                response
            };
            self.finish(
                job_id,
                STATUS_DONE,
                Some("succeeded".into()),
                summary,
                false,
            );
            return;
        }
        let reason = text("error");
        let reason = if reason.is_empty() {
            "antigravity ended the turn without saying why".to_string()
        } else {
            reason
        };
        let summary = if written.is_empty() {
            reason
        } else {
            format!("{reason}\n\n{written}")
        };
        // The CLI may exit after an error. Letting its process go keeps the conversation, and more
        // work for this worker resumes it.
        self.finish(job_id, STATUS_FAILED, Some("failed".into()), summary, true);
    }
}

fn keep_conversation(job: &mut Job, holder: &Value) {
    if job.thread_id.is_none() {
        job.thread_id = holder
            .get("conversation_id")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned);
    }
}
