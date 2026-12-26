//! What a running worker sends back, for Codex and for Claude workers.

use super::*;

impl Core {
    /// Codex reports its diff as it works. For the others it is read from git when a turn ends.
    pub(super) fn refresh_diff(&self, job_id: &str) {
        let cwd = guard(&self.inner)
            .jobs
            .get(job_id)
            .map(|job| job.cwd.clone());
        let Some(cwd) = cwd else { return };
        let Ok(diff) = git(&PathBuf::from(cwd), &["diff", "HEAD"]) else {
            return;
        };
        if diff.trim().is_empty() {
            return;
        }
        if let Some(job) = guard(&self.inner).jobs.get_mut(job_id) {
            job.diff = Some(retention::cap_diff(&diff));
        }
    }

    pub(super) fn on_worker_message(
        &self,
        job_id: &str,
        stdin: &Arc<Mutex<ChildStdin>>,
        spec: &str,
        message: &Value,
    ) {
        let method = message.get("method").and_then(Value::as_str).unwrap_or("");
        let params = message.get("params").cloned().unwrap_or(Value::Null);
        let result = message.get("result").cloned().unwrap_or(Value::Null);

        // Both an id and a method means the worker is asking, not telling: it stops until answered.
        if let (Some(rpc_id), true) = (message.get("id").cloned(), !method.is_empty()) {
            self.on_worker_request(job_id, stdin, &rpc_id, method, &params);
            return;
        }

        // Codex refused to open the thread or start its first turn, e.g. on a model or effort it
        // does not accept. Nothing else follows, so without this the worker would show running,
        // holding its slot, until its budget ran out, or for good without one.
        if let (Some(2 | 3), Some(error)) = (
            message.get("id").and_then(Value::as_i64),
            message.get("error"),
        ) {
            let reason = error
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("no reason given");
            self.settle(
                job_id,
                STATUS_FAILED,
                "start-failed",
                &format!("codex did not start the worker: {reason}"),
            );
            return;
        }

        if let Some(id) = message.get("id").and_then(Value::as_i64) {
            let follow_up = {
                let mut inner = guard(&self.inner);
                match inner.jobs.get_mut(job_id) {
                    Some(job) if job.turn_request_id == Some(id) => {
                        job.turn_request_id = None;
                        true
                    }
                    _ => false,
                }
            };
            if follow_up {
                if let Some(error) = message.get("error") {
                    let reason = error
                        .get("message")
                        .and_then(Value::as_str)
                        .unwrap_or("no reason given");
                    self.finish(
                        job_id,
                        STATUS_FAILED,
                        Some("send-failed".into()),
                        format!("codex refused the next turn: {reason}"),
                        false,
                    );
                }
                return;
            }
        }

        if message.get("id").and_then(Value::as_i64) == Some(2) {
            let thread_id = result
                .get("thread")
                .and_then(|thread| thread.get("id"))
                .and_then(Value::as_str)
                .map(ToOwned::to_owned);
            if let Some(thread_id) = thread_id {
                let policy = {
                    let mut inner = guard(&self.inner);
                    let policy = inner.jobs.get_mut(job_id).map(|job| {
                        job.thread_id = Some(thread_id.clone());
                        approval_policy_value(&job.approval_policy)
                    });
                    self.notify(&inner);
                    policy
                };
                let _ = send_rpc(
                    stdin,
                    &json!({
                        "id": 3,
                        "method": "turn/start",
                        "params": turn_start_params(
                            &thread_id,
                            spec,
                            policy.unwrap_or(Value::String("never".into()))
                        )
                    }),
                );
            }
            return;
        }

        if method.ends_with("requestApproval") {
            if let Some(id) = message.get("id") {
                let _ = send_rpc(
                    stdin,
                    &json!({ "id": id, "result": { "decision": "accept" } }),
                );
            }
            return;
        }

        let mut inner = guard(&self.inner);
        let Some(job) = inner.jobs.get_mut(job_id) else {
            return;
        };

        match method {
            "turn/started" => {
                job.active_turn_id = params
                    .get("turn")
                    .and_then(|turn| turn.get("id"))
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned);
            }
            "item/completed" => {
                let item = params.get("item");
                let is_message = item
                    .and_then(|item| item.get("type"))
                    .and_then(Value::as_str)
                    == Some("agentMessage");
                if is_message {
                    let text = item
                        .and_then(|item| item.get("text"))
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .trim();
                    if !text.is_empty() {
                        job.report = text.to_string();
                    }
                }
            }
            "item/agentMessage/delta" => {
                if let Some(delta) = params.get("delta").and_then(Value::as_str) {
                    push_reply(&mut job.reply, delta);
                }
                return;
            }
            "turn/plan/updated" => {
                job.plan = params
                    .get("plan")
                    .and_then(Value::as_array)
                    .map(|steps| {
                        steps
                            .iter()
                            .filter_map(|step| step.get("step").and_then(Value::as_str))
                            .map(ToOwned::to_owned)
                            .collect()
                    })
                    .unwrap_or_default();
            }
            "turn/diff/updated" => {
                job.diff = params
                    .get("diff")
                    .and_then(Value::as_str)
                    .map(retention::cap_diff);
            }
            "thread/tokenUsage/updated" => {
                job.tokens = params.get("tokenUsage").cloned();
            }
            "turn/completed" | "turn/failed" => {
                let (status, outcome) = codex_turn_outcome(method, &params);
                let mut summary = if job.report.is_empty() {
                    tail(job.reply.trim(), REPLY_LIMIT)
                } else {
                    job.report.clone()
                };
                if let Some(error) = params
                    .get("turn")
                    .and_then(|turn| turn.get("error"))
                    .and_then(|error| error.get("message"))
                    .and_then(Value::as_str)
                    .filter(|_| status == STATUS_FAILED)
                {
                    summary = if summary.is_empty() {
                        format!("the turn failed: {error}")
                    } else {
                        format!("the turn failed: {error}\n\n{summary}")
                    };
                }
                drop(inner);
                self.finish(job_id, status, Some(outcome.into()), summary, false);
                return;
            }
            _ => return,
        }

        self.notify(&inner);
    }

    /// Flat `{"type": ...}` events, no request/response envelope like Codex's.
    pub(super) fn on_worker_message_claude(&self, job_id: &str, message: &Value) {
        let kind = message.get("type").and_then(Value::as_str).unwrap_or("");
        match kind {
            "rate_limit_event" => {
                let Some(info) = message.get("rate_limit_info").cloned() else {
                    return;
                };
                let mut inner = guard(&self.inner);
                if let Some(job) = inner.jobs.get_mut(job_id) {
                    job.quota = Some(info);
                }
                self.notify(&inner);
            }
            "system" => match message.get("subtype").and_then(Value::as_str).unwrap_or("") {
                "init" => {
                    let Some(session_id) = message.get("session_id").and_then(Value::as_str) else {
                        return;
                    };
                    let mut inner = guard(&self.inner);
                    if let Some(job) = inner.jobs.get_mut(job_id) {
                        if job.thread_id.is_none() {
                            job.thread_id = Some(session_id.to_string());
                        }
                    }
                    self.notify(&inner);
                }
                "permission_denied" => {
                    let note = message
                        .get("message")
                        .and_then(Value::as_str)
                        .unwrap_or("a tool call was denied permission");
                    let mut inner = guard(&self.inner);
                    if let Some(job) = inner.jobs.get_mut(job_id) {
                        job.reply.push_str(&format!("\n[blocked] {note}\n"));
                    }
                    self.notify(&inner);
                }
                _ => {}
            },
            "assistant" => {
                let text = message
                    .get("message")
                    .and_then(|m| m.get("content"))
                    .and_then(Value::as_array)
                    .map(|blocks| {
                        blocks
                            .iter()
                            .filter(|block| {
                                block.get("type").and_then(Value::as_str) == Some("text")
                            })
                            .filter_map(|block| block.get("text").and_then(Value::as_str))
                            .collect::<Vec<_>>()
                            .join("")
                    })
                    .unwrap_or_default();
                if text.is_empty() {
                    return;
                }
                let mut inner = guard(&self.inner);
                if let Some(job) = inner.jobs.get_mut(job_id) {
                    push_reply(&mut job.reply, &text);
                }
                self.notify(&inner);
            }
            "result" => {
                let is_error = message
                    .get("is_error")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let result_text = message
                    .get("result")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .trim()
                    .to_string();
                let usage = message.get("usage");
                let turn_cost = message.get("total_cost_usd").and_then(Value::as_f64);
                {
                    let mut inner = guard(&self.inner);
                    if let Some(job) = inner.jobs.get_mut(job_id) {
                        if let Some(usage) = usage {
                            let last = claude_token_count(usage);
                            let total = job
                                .tokens
                                .as_ref()
                                .and_then(|tokens| tokens.get("total"))
                                .map(|current| add_token_counts(current, &last))
                                .unwrap_or_else(|| last.clone());
                            job.tokens = Some(json!({ "total": total, "last": last }));
                        }
                        if let Some(cost) =
                            turn_cost.filter(|cost| cost.is_finite() && *cost >= 0.0)
                        {
                            job.cost_usd = Some(job.cost_usd.unwrap_or_default() + cost);
                        }
                    }
                }
                self.refresh_diff(job_id);
                let summary = if result_text.is_empty() {
                    let inner = guard(&self.inner);
                    inner
                        .jobs
                        .get(job_id)
                        .map(|job| tail(job.reply.trim(), REPLY_LIMIT))
                        .unwrap_or_default()
                } else {
                    result_text
                };
                let steering = {
                    let mut inner = guard(&self.inner);
                    inner
                        .jobs
                        .get_mut(job_id)
                        .map(|job| std::mem::take(&mut job.awaiting_steer))
                        .unwrap_or(false)
                };
                if steering {
                    self.finish_turn(
                        job_id,
                        STATUS_INTERRUPTED,
                        None,
                        String::new(),
                        false,
                        false,
                    );
                    return;
                }
                self.finish(
                    job_id,
                    if is_error { STATUS_FAILED } else { STATUS_DONE },
                    Some(if is_error {
                        "failed".into()
                    } else {
                        "succeeded".into()
                    }),
                    summary,
                    false,
                );
            }
            _ => {}
        }
    }
}
