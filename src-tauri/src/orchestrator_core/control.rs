//! Answering, cancelling and settling workers, and starting queued ones.

use super::*;

impl Core {
    /// Sends the answer on the id the worker is waiting on and lets it carry on.
    pub fn answer(&self, job_id: &str, decision: &str) -> Result<Value, String> {
        const DECISIONS: [&str; 5] = ["accept", "acceptForSession", "decline", "cancel", "abort"];
        if !DECISIONS.contains(&decision) {
            return Err(format!(
                "decision must be one of {}",
                DECISIONS[..4].join(", ")
            ));
        }
        let (stdin, rpc_id, result) = {
            let mut inner = guard(&self.inner);
            let job = inner
                .jobs
                .get_mut(job_id)
                .ok_or_else(|| format!("unknown job {job_id}"))?;
            let pending = job
                .pending
                .take()
                .ok_or_else(|| format!("job {job_id} is not waiting on anything"))?;
            let rpc_id = pending
                .get("rpcId")
                .cloned()
                .ok_or_else(|| "the pending request has no id to answer".to_string())?;
            let stdin = job
                .stdin
                .clone()
                .ok_or_else(|| format!("job {job_id} has no live worker"))?;
            let result = approval_result(&pending, decision);
            job.status = STATUS_RUNNING.to_string();
            inner.deliveries.retain(|delivery| {
                !(delivery.kind == DELIVERY_BLOCKED && delivery.job_id == job_id)
            });
            self.notify(&inner);
            (stdin, rpc_id, result)
        };
        send_rpc(&stdin, &json!({ "id": rpc_id, "result": result }))?;
        Ok(json!({ "answered": job_id, "decision": decision }))
    }

    /// The unified diff a Codex worker has produced so far, straight off its own `turn/diff/updated`
    /// reports — the same text `alethe_diff` hands the planner, now for the person to read too.
    pub fn job_diff(&self, job_id: &str) -> Result<String, String> {
        let inner = guard(&self.inner);
        let job = inner
            .jobs
            .get(job_id)
            .ok_or_else(|| format!("unknown job {job_id}"))?;
        Ok(job.diff.clone().unwrap_or_default())
    }

    pub fn job_activity(&self, job_id: &str) -> Value {
        self.activity.snapshot(job_id)
    }

    pub fn set_activity_observer(&self, observer: Observer) {
        activity::Hub::set_observer(&self.activity, observer);
    }

    /// Interrupts running workers and settles them as cancelled. Returns the ids it acted on.
    /// Both `alethe_cancel` and the app's cancel command go through here.
    pub fn clear_settled_jobs(&self, planner: Option<&str>) -> Vec<String> {
        let removed = {
            let mut guarded = guard(&self.inner);
            let inner = &mut *guarded;
            let ids: Vec<String> = inner
                .order
                .iter()
                .filter(|id| {
                    inner.jobs.get(*id).is_some_and(|job| {
                        job.settled() && visible_to(planner, job.planner_id.as_deref())
                    })
                })
                .cloned()
                .collect();
            inner.forget_jobs(&ids);
            self.activity.forget(&ids);
            self.notify(inner);
            ids
        };
        if !removed.is_empty() {
            self.persist();
        }
        removed
    }

    pub fn cancel_jobs(&self, job_ids: &[String]) -> Vec<String> {
        let mut cancelled = Vec::new();
        for job_id in job_ids.iter().cloned() {
            let claude = {
                let inner = guard(&self.inner);
                inner.jobs.get(&job_id).map(|job| job.agent == "claude")
            };
            if claude == Some(true) {
                // `cancel_queued` clears the CLI's own queue in the same round trip, so nothing
                // it was holding starts a turn between the abort and the teardown below.
                let staged = {
                    let mut inner = guard(&self.inner);
                    inner.jobs.get_mut(&job_id).and_then(|job| {
                        job.awaiting_steer = false;
                        job.next_request_id += 1;
                        let request_id = format!("{job_id}-interrupt-{}", job.next_request_id);
                        job.stdin.clone().map(|stdin| {
                            (
                                stdin,
                                json!({
                                    "type": "control_request",
                                    "request_id": request_id,
                                    "request": { "subtype": "interrupt", "cancel_queued": true }
                                }),
                            )
                        })
                    })
                };
                if let Some((stdin, request)) = staged {
                    let _ = send_rpc(&stdin, &request);
                }
                self.finish(
                    &job_id,
                    STATUS_CANCELLED,
                    Some("cancelled".into()),
                    "cancelled by the lead".into(),
                    true,
                );
                cancelled.push(job_id);
                continue;
            }
            let payload = {
                let inner = guard(&self.inner);
                inner.jobs.get(&job_id).and_then(|job| {
                    match (job.thread_id.clone(), job.active_turn_id.clone()) {
                        (Some(thread_id), Some(turn_id)) => {
                            Some(json!({ "threadId": thread_id, "turnId": turn_id }))
                        }
                        _ => None,
                    }
                })
            };
            if let Some(payload) = payload {
                let staged = {
                    let mut inner = guard(&self.inner);
                    stage_rpc(&mut inner, &job_id, "turn/interrupt", payload)
                };
                if let Ok((stdin, request)) = staged {
                    let _ = send_rpc(&stdin, &request);
                }
            }
            self.finish(
                &job_id,
                STATUS_CANCELLED,
                Some("cancelled".into()),
                "cancelled by the lead".into(),
                true,
            );
            cancelled.push(job_id);
        }
        cancelled
    }

    /// `terminal` decides whether the worker process dies with the turn. A completed turn keeps
    /// it alive so `alethe_send` can hand it more work on the same thread; cancelling kills it.
    pub(super) fn finish(
        &self,
        job_id: &str,
        status: &str,
        outcome: Option<String>,
        text: String,
        terminal: bool,
    ) {
        self.finish_turn(job_id, status, outcome, text, terminal, true);
    }

    /// `announce` is false for the `result` that only acknowledges an interrupt this side asked
    /// for: the turn ended, but nothing was delivered, so the planner must not be told it was.
    pub(super) fn finish_turn(
        &self,
        job_id: &str,
        status: &str,
        outcome: Option<String>,
        text: String,
        terminal: bool,
        announce: bool,
    ) {
        let staged;
        {
            let mut inner = guard(&self.inner);
            let Some(job) = inner.jobs.get_mut(job_id) else {
                return;
            };
            if job.settled() {
                return;
            }
            job.status = status.to_string();
            job.pending = None;
            if !text.trim().is_empty() {
                job.report = text.trim().to_string();
            }
            job.outcome = outcome.clone();
            job.ended_at = Some(now_ms());
            job.active_turn_id = None;
            job.turn_request_id = None;
            if terminal {
                job.teardown();
            }
            // A queued worker that ends here must not be started by the queue later.
            inner.queue.retain(|queued| queued != job_id);
            inner.deliveries.retain(|delivery| {
                !(delivery.kind == DELIVERY_BLOCKED && delivery.job_id == job_id)
            });
            if announce {
                inner.push_delivery(DELIVERY_DONE, job_id, outcome, text);
            }

            // Anything sent while this worker was busy waited here rather than interrupting it or
            // being refused. It goes out now, on the slot the worker just gave back.
            staged = (!terminal)
                .then(|| next_from_inbox(&mut inner, job_id))
                .flatten();
            if staged.is_some() {
                if let Some(job) = inner.jobs.get_mut(job_id) {
                    job.status = STATUS_RUNNING.to_string();
                    job.outcome = None;
                    job.ended_at = None;
                    carry_report_over(job, announce);
                    // A steer continues the turn it interrupted, on that turn's budget.
                    if announce {
                        job.turn += 1;
                    }
                }
            } else {
                if !terminal {
                    run_again_for_inbox(&mut inner, job_id, announce);
                }
                release_oldest_parked(&mut inner);
            }
            self.notify(&inner);
        }
        if let Some((stdin, request)) = staged {
            if announce {
                self.arm_watchdog(job_id);
            }
            if let Err(error) = send_rpc(&stdin, &request) {
                self.settle(job_id, STATUS_FAILED, "send-failed", &error);
                return;
            }
        }
        self.persist();
        self.signal.notify_all();
        self.drain_queue();
    }

    pub(super) fn drain_queue(&self) {
        loop {
            let next = {
                let mut inner = guard(&self.inner);
                let mut next = None;
                while inner.running() < inner.max_concurrent {
                    let Some(id) = inner.queue.pop_front() else {
                        break;
                    };
                    // Taken under the same lock as the pop, so two drains cannot both see room.
                    if let Some(job) = inner
                        .jobs
                        .get_mut(&id)
                        .filter(|job| job.status == STATUS_QUEUED)
                    {
                        job.status = STATUS_RUNNING.to_string();
                        job.run += 1;
                        next = Some((job.run, id));
                        break;
                    }
                }
                next
            };
            let Some((run, job_id)) = next else { break };
            self.spawn_worker(&job_id, run);
        }
    }
}

/// A turn this side interrupted delivered nothing, so what it had written stays as the report until
/// the next turn says more; a budget running out mid-way must not lose it.
fn carry_report_over(job: &mut Job, announced: bool) {
    job.report = if announced {
        String::new()
    } else if job.reply.trim().is_empty() {
        std::mem::take(&mut job.report)
    } else {
        tail(job.reply.trim(), REPLY_LIMIT)
    };
    job.reply.clear();
}

/// A worker with no process left to write to is started again on its own session for what is
/// waiting: its CLI takes one message per run, or it was stopped so a correction could reach it.
/// It goes to the front of the queue, for the slot it has just given back.
fn run_again_for_inbox(inner: &mut Inner, job_id: &str, announced: bool) {
    let Some(job) = inner.jobs.get_mut(job_id) else {
        return;
    };
    if job.stdin.is_some() || job.thread_id.is_none() || job.inbox.is_empty() {
        return;
    }
    job.status = STATUS_QUEUED.to_string();
    job.outcome = None;
    job.ended_at = None;
    carry_report_over(job, announced);
    inner.queue.push_front(job_id.to_string());
}
