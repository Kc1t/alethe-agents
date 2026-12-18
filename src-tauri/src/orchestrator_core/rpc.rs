//! Codex app-server requests: staging them off the lock, turns, and approval answers.

use super::*;

pub(super) fn send_rpc(stdin: &Arc<Mutex<ChildStdin>>, value: &Value) -> Result<(), String> {
    let mut stdin = guard(stdin);
    serde_json::to_writer(&mut *stdin, value).map_err(|error| error.to_string())?;
    stdin.write_all(b"\n").map_err(|error| error.to_string())?;
    stdin.flush().map_err(|error| error.to_string())
}

/// Builds a request without sending it. Writing to a worker's stdin blocks once that pipe fills, so
/// doing it under the orchestrator lock would let one stuck worker freeze every other job. Callers
/// stage the request, release the lock, and only then hand it to `send_rpc`.
pub(super) fn stage_rpc(
    inner: &mut Inner,
    job_id: &str,
    method: &str,
    params: Value,
) -> Result<(Arc<Mutex<ChildStdin>>, Value), String> {
    let job = inner
        .jobs
        .get_mut(job_id)
        .ok_or_else(|| format!("unknown job {job_id}"))?;
    let stdin = job
        .stdin
        .clone()
        .ok_or_else(|| format!("job {job_id} has no live worker"))?;
    job.next_request_id += 1;
    let id = job.next_request_id;
    Ok((
        stdin,
        json!({ "id": id, "method": method, "params": params }),
    ))
}

/// Pops the next queued message for a worker and turns it into a fresh turn on its own thread, so
/// the follow-up keeps everything the worker already read.
pub(super) fn next_from_inbox(
    inner: &mut Inner,
    job_id: &str,
) -> Option<(Arc<Mutex<ChildStdin>>, Value)> {
    let job = inner.jobs.get_mut(job_id)?;
    let stdin = job.stdin.clone()?;
    let thread_id = job.thread_id.clone()?;
    let is_claude = job.agent == "claude";
    let message = job.inbox.pop_front()?;
    if is_claude {
        return Some((
            stdin,
            json!({
                "type": "user",
                "message": { "role": "user", "content": [{ "type": "text", "text": message }] }
            }),
        ));
    }
    stage_turn_start(inner, job_id, &thread_id, &message).ok()
}

pub(super) fn approval_policy_value(approval_policy: &str) -> Value {
    serde_json::from_str::<Value>(approval_policy).unwrap_or(Value::String("never".into()))
}

// Records the rpc id so a refusal of this turn fails the worker instead of leaving it running.
pub(super) fn stage_turn_start(
    inner: &mut Inner,
    job_id: &str,
    thread_id: &str,
    text: &str,
) -> Result<(Arc<Mutex<ChildStdin>>, Value), String> {
    let policy = inner
        .jobs
        .get(job_id)
        .map(|job| approval_policy_value(&job.approval_policy))
        .ok_or_else(|| format!("unknown job {job_id}"))?;
    let staged = stage_rpc(
        inner,
        job_id,
        "turn/start",
        turn_start_params(thread_id, text, policy),
    )?;
    if let Some(job) = inner.jobs.get_mut(job_id) {
        job.turn_request_id = staged.1.get("id").and_then(Value::as_i64);
    }
    Ok(staged)
}

// Codex ends every turn with `turn/completed` and says how in `turn.status`.
pub(super) fn codex_turn_outcome(method: &str, params: &Value) -> (&'static str, &'static str) {
    let status = params
        .get("turn")
        .and_then(|turn| turn.get("status"))
        .and_then(Value::as_str);
    match (method, status) {
        ("turn/failed", _) | (_, Some("failed")) => (STATUS_FAILED, "failed"),
        (_, Some("interrupted")) => (STATUS_CANCELLED, "interrupted"),
        _ => (STATUS_DONE, "succeeded"),
    }
}

pub(super) fn blocked_text(job_id: &str, kind: &str, params: &Value) -> String {
    let field = |key: &str| {
        params
            .get(key)
            .and_then(Value::as_str)
            .filter(|text| !text.is_empty())
    };
    let asks = match kind {
        "command" => format!("to run `{}`", field("command").unwrap_or("a command")),
        "fileChange" => "to change files".to_string(),
        _ => format!(
            "for more permissions: {}",
            params.get("permissions").cloned().unwrap_or(Value::Null)
        ),
    };
    let place = field("cwd")
        .map(|cwd| format!(" in {cwd}"))
        .unwrap_or_default();
    let reason = field("reason")
        .map(|reason| format!(" ({reason})"))
        .unwrap_or_default();
    format!(
        "{job_id} is blocked asking {asks}{place}{reason}. Answer with alethe_answer: accept, \
         acceptForSession, decline, or cancel to end its turn."
    )
}

// Codex calls the turn-ending answer `cancel`; `abort` is what this tool used to offer.
pub(super) fn approval_result(pending: &Value, decision: &str) -> Value {
    let decision = if decision == "abort" {
        "cancel"
    } else {
        decision
    };
    if pending.get("kind").and_then(Value::as_str) != Some("permissions") {
        return json!({ "decision": decision });
    }
    match decision {
        "accept" | "acceptForSession" => json!({
            "permissions": pending.get("permissions").cloned().filter(|value| value.is_object()).unwrap_or_else(|| json!({})),
            "scope": if decision == "accept" { "turn" } else { "session" }
        }),
        _ => json!({ "permissions": {} }),
    }
}

pub(super) fn turn_start_params(thread_id: &str, text: &str, approval_policy: Value) -> Value {
    json!({
        "threadId": thread_id,
        "input": [{ "type": "text", "text": text }],
        "approvalPolicy": approval_policy
    })
}
