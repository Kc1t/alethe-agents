//! The job model: a worker's snapshot and state, the queue and deliveries, and parked workers.

use super::*;

impl Job {
    fn snapshot(&self) -> Value {
        let elapsed = match (self.started_at, self.ended_at) {
            (Some(start), Some(end)) => Some(end.saturating_sub(start) as f64 / 1000.0),
            (Some(start), None) => Some(now_ms().saturating_sub(start) as f64 / 1000.0),
            _ => None,
        };
        json!({
            "id": self.id,
            "plannerId": self.planner_id,
            "agent": self.agent,
            "runId": self.run_id,
            "runLabel": self.run_label,
            "spec": self.spec,
            "rules": self.rules_name,
            "playbook": self.playbook,
            "cwd": self.cwd,
            "status": self.status,
            "threadId": self.thread_id,
            "outcome": self.outcome,
            "seconds": elapsed,
            "role": self.role,
            "plan": self.plan,
            "tokens": self.tokens,
            "costUsd": self.cost_usd,
            "quota": self.quota,
            "routing": self.routing,
            "worktree": self.worktree,
            "model": self.model,
            "runningModel": self.running_model,
            "effort": self.effort,
            "readOnly": self.sandbox == SANDBOX_READ_ONLY,
            "pendingApproval": self.pending,
            "supersededBy": self.superseded_by,
            "hasDiff": self.diff.is_some(),
            "summary": tail(if self.report.is_empty() { &self.reply } else { &self.report }, 1200),
        })
    }

    pub(super) fn record(&self) -> Value {
        json!({
            "id": self.id,
            "plannerId": self.planner_id,
            "agent": self.agent,
            "runId": self.run_id,
            "runLabel": self.run_label,
            "spec": self.spec,
            "rules": self.rules_name,
            "playbook": self.playbook,
            "cwd": self.cwd,
            "status": self.status,
            "threadId": self.thread_id,
            "outcome": self.outcome,
            "plan": self.plan,
            "tokens": self.tokens,
            "costUsd": self.cost_usd,
            "worktree": self.worktree,
            "approvalPolicy": self.approval_policy,
            "sandbox": self.sandbox,
            "webSearch": self.web_search,
            "supersededBy": self.superseded_by,
            // 0 is "no limit", so a record that lacks the field can still mean the old default.
            "timeoutMs": self.timeout_ms.unwrap_or(0),
            "role": self.role,
            "model": self.model,
            "runningModel": self.running_model,
            "effort": self.effort,
            "summary": self.report,
            "startedAt": self.started_at,
            "endedAt": self.ended_at,
        })
    }

    pub(super) fn from_record(value: &Value) -> Option<Self> {
        let text = |key: &str| {
            value
                .get(key)
                .and_then(Value::as_str)
                .map(ToOwned::to_owned)
        };
        let status = text("status").unwrap_or_else(|| STATUS_DONE.to_string());
        // Work that was in flight did not finish and its process is gone. Restoring it as running
        // would show a live worker that does not exist.
        let status = match status.as_str() {
            STATUS_RUNNING | STATUS_QUEUED | STATUS_BLOCKED => STATUS_INTERRUPTED.to_string(),
            _ => status,
        };
        Some(Self {
            id: text("id")?,
            planner_id: text("plannerId"),
            agent: text("agent").unwrap_or_else(|| "codex".to_string()),
            run_id: text("runId").unwrap_or_else(|| "run-00".to_string()),
            run_label: text("runLabel"),
            spec: text("spec").unwrap_or_default(),
            rules_name: text("rules"),
            playbook: value
                .get("playbook")
                .filter(|entry| entry.is_object())
                .cloned(),
            cwd: text("cwd").unwrap_or_default(),
            status,
            thread_id: text("threadId"),
            active_turn_id: None,
            reply: String::new(),
            report: text("summary").unwrap_or_default(),
            plan: value
                .get("plan")
                .and_then(Value::as_array)
                .map(|items| {
                    items
                        .iter()
                        .filter_map(Value::as_str)
                        .map(ToOwned::to_owned)
                        .collect()
                })
                .unwrap_or_default(),
            diff: None,
            tokens: value
                .get("tokens")
                .cloned()
                .filter(|entry| !entry.is_null()),
            cost_usd: value.get("costUsd").and_then(Value::as_f64),
            quota: None,
            outcome: text("outcome"),
            started_at: value.get("startedAt").and_then(Value::as_u64),
            ended_at: value.get("endedAt").and_then(Value::as_u64),
            worktree: text("worktree"),
            timeout_ms: match value.get("timeoutMs").and_then(Value::as_u64) {
                Some(0) => None,
                Some(ms) => Some(ms),
                None => Some(DEFAULT_JOB_TIMEOUT_MS),
            },
            approval_policy: text("approvalPolicy").unwrap_or_else(|| "never".to_string()),
            sandbox: text("sandbox").unwrap_or_else(|| "workspace-write".to_string()),
            web_search: value
                .get("webSearch")
                .and_then(Value::as_bool)
                .unwrap_or(false),
            role: text("role"),
            model: text("model"),
            running_model: text("runningModel"),
            effort: text("effort"),
            pending: None,
            child: None,
            stdin: None,
            inbox: VecDeque::new(),
            routing: None,
            awaiting_steer: false,
            run: 0,
            next_request_id: 10,
            superseded_by: text("supersededBy"),
            turn: 0,
            turn_request_id: None,
        })
    }

    pub(super) fn settled(&self) -> bool {
        matches!(
            self.status.as_str(),
            STATUS_DONE | STATUS_FAILED | STATUS_CANCELLED | STATUS_RELEASED | STATUS_INTERRUPTED
        )
    }

    fn holds_slot(&self) -> bool {
        matches!(self.status.as_str(), STATUS_RUNNING | STATUS_BLOCKED)
    }

    fn busy(&self) -> bool {
        self.holds_slot() || self.status == STATUS_QUEUED
    }

    pub(super) fn teardown(&mut self) {
        if let Some(child) = self.child.take() {
            // Detached because callers hold the orchestrator lock and taskkill is not instant.
            thread::spawn(move || {
                let mut child = guard(&child);
                kill_tree(&mut child);
                // Without the wait the killed worker is never reaped and stays as a zombie.
                let _ = child.wait();
            });
        }
        self.stdin = None;
    }
}

impl Inner {
    pub(super) fn snapshot(&self) -> Value {
        let jobs: Vec<Value> = self
            .order
            .iter()
            .filter_map(|id| self.jobs.get(id))
            .map(Job::snapshot)
            .collect();
        let planners: Vec<Value> = self
            .planners
            .values()
            .map(|planner| {
                json!({
                    "id": planner.id,
                    "label": planner.label,
                    "agent": planner.agent,
                    "cwd": planner.cwd,
                    "seenAt": self.planner_seen.get(&planner.id),
                })
            })
            .collect();
        json!({
            "jobs": jobs,
            "planners": planners,
            "shells": self.shells.iter().map(Shell::snapshot).collect::<Vec<_>>(),
            "running": self.running(),
            "queued": self.queued(),
            "concurrencyLimit": self.max_concurrent,
            "roles": self.roles
        })
    }

    // Derived from the jobs, so no path that forgets to give a slot back can leak one.
    pub(super) fn running(&self) -> usize {
        self.jobs.values().filter(|job| job.holds_slot()).count()
    }

    pub(super) fn queued(&self) -> usize {
        self.jobs
            .values()
            .filter(|job| job.status == STATUS_QUEUED)
            .count()
    }

    pub(super) fn busy_for(&self, planner: Option<&str>) -> usize {
        self.jobs
            .values()
            .filter(|job| job.busy() && visible_to(planner, job.planner_id.as_deref()))
            .count()
    }

    pub(super) fn enqueue(&mut self, job_id: &str) {
        if !self.queue.iter().any(|queued| queued == job_id) {
            self.queue.push_back(job_id.to_string());
        }
    }

    pub(super) fn push_delivery(
        &mut self,
        kind: &str,
        job_id: &str,
        outcome: Option<String>,
        text: String,
    ) {
        self.seq += 1;
        let seq = self.seq;
        let planner_id = self.jobs.get(job_id).and_then(|job| job.planner_id.clone());
        self.deliveries.push_back(Delivery {
            seq,
            kind: kind.to_string(),
            job_id: job_id.to_string(),
            planner_id,
            outcome,
            text,
            sent: false,
        });
    }

    pub(super) fn prune_planners(&mut self, now: u64) {
        let stale: Vec<String> = self
            .planners
            .keys()
            .filter(|id| {
                let seen = self.planner_seen.get(*id).copied().unwrap_or(0);
                let owns_work = self
                    .jobs
                    .values()
                    .any(|job| job.planner_id.as_deref() == Some(id.as_str()));
                let owns_shell = self
                    .shells
                    .iter()
                    .any(|shell| shell.owner.as_ref().is_some_and(|owner| &owner.id == *id));
                now.saturating_sub(seen) > PLANNER_STALE_MS && !owns_work && !owns_shell
            })
            .cloned()
            .collect();
        for id in stale {
            self.planners.remove(&id);
            self.planner_seen.remove(&id);
        }
    }
}

/// Finished workers are kept so the lead can follow up, but each one is a live process. Past the
/// limit the least recently finished is let go; its record stays, only the process is gone.
pub(super) fn release_oldest_parked(inner: &mut Inner) {
    loop {
        let parked: Vec<String> = inner
            .order
            .iter()
            .filter(|id| {
                inner
                    .jobs
                    .get(*id)
                    .is_some_and(|job| job.settled() && job.stdin.is_some())
            })
            .cloned()
            .collect();
        if parked.len() <= PARKED_LIMIT {
            return;
        }
        let Some(oldest) = parked.first().cloned() else {
            return;
        };
        if let Some(job) = inner.jobs.get_mut(&oldest) {
            job.teardown();
            job.status = STATUS_RELEASED.to_string();
        }
    }
}
