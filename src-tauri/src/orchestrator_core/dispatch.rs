//! Running one MCP tool call.

use super::*;

pub(super) fn dispatch_tool(
    core: &Core,
    name: &str,
    arguments: &Map<String, Value>,
    planner: Option<&str>,
) -> Result<Value, String> {
    match name {
        "alethe_delegate" => dispatch_delegate(core, arguments, planner),

        "alethe_check" => {
            let wait = arguments
                .get("wait")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let until_all_settled = arguments
                .get("untilAllSettled")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            let timeout = arguments
                .get("timeoutMs")
                .and_then(Value::as_u64)
                .unwrap_or(MAX_WAIT_MS)
                .min(MAX_WAIT_MS);
            let ack = arguments.get("ack").and_then(Value::as_u64);

            let mine = |delivery: &Delivery| visible_to(planner, delivery.planner_id.as_deref());
            let mut inner = guard(&core.inner);
            if let Some(ack) = ack {
                inner
                    .deliveries
                    .retain(|delivery| delivery.seq > ack || !mine(delivery));
            }
            if wait {
                let deadline = Instant::now() + Duration::from_millis(timeout);
                loop {
                    if inner.busy_for(planner) == 0 {
                        break;
                    }
                    // Only news ends the wait early, and a question always does; a repeat is not news.
                    if inner.deliveries.iter().any(|delivery| {
                        mine(delivery)
                            && !delivery.sent
                            && (!until_all_settled || delivery.kind == DELIVERY_BLOCKED)
                    }) {
                        break;
                    }
                    let Some(remaining) = deadline.checked_duration_since(Instant::now()) else {
                        break;
                    };
                    let (next, timed_out) = core
                        .signal
                        .wait_timeout(inner, remaining)
                        .map_err(|_| "orchestrator state poisoned".to_string())?;
                    inner = next;
                    if timed_out.timed_out() {
                        break;
                    }
                }
            }

            let mut deliveries = Vec::new();
            let mut ack = None;
            for delivery in inner
                .deliveries
                .iter_mut()
                .filter(|delivery| mine(delivery))
            {
                deliveries.push(delivery.to_value());
                delivery.sent = true;
                ack = Some(delivery.seq);
            }
            let pending = inner.busy_for(planner);
            let blocked = inner.jobs.values().any(|job| {
                job.status == STATUS_BLOCKED && visible_to(planner, job.planner_id.as_deref())
            });
            Ok(json!({
                "deliveries": deliveries,
                "ack": ack,
                "workersStillBusy": pending,
                "note": if blocked {
                    "a worker is blocked on a question: answer it with alethe_answer, then call alethe_check again"
                } else if pending > 0 {
                    "timed out with workers still running: call alethe_check again"
                } else {
                    "every worker settled"
                }
            }))
        }

        "alethe_open_shell" => {
            let command = required_str(arguments, "command")?;
            let name = arguments.get("name").and_then(Value::as_str);
            let cwd = arguments
                .get("cwd")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned)
                .or_else(|| planner.and_then(|planner| core.planner_cwd(planner)))
                .or_else(|| {
                    std::env::current_dir()
                        .ok()
                        .map(|path| path.to_string_lossy().into_owned())
                })
                .unwrap_or_default();
            core.open_shell(planner, &command, name, &cwd)
        }
        "alethe_shell_output" => {
            let shell_id = required_str(arguments, "shellId")?;
            let lines = arguments
                .get("lines")
                .and_then(Value::as_u64)
                .map_or(DEFAULT_OUTPUT_LINES, |value| value as usize);
            core.shell_output(&shell_id, lines)
        }

        "alethe_offer_chat" => {
            if !is_chat_planner(planner) {
                return Err("only a chat in Alethe can offer a new chat".to_string());
            }
            let title = required_str(arguments, "title")?;
            let brief = required_str(arguments, "brief")?;
            if arguments
                .get("role")
                .and_then(Value::as_str)
                .is_some_and(|role| role.chars().count() > 40)
            {
                return Err("role must be one or two words".to_string());
            }
            if title.trim().is_empty() || brief.trim().is_empty() {
                return Err("title and brief must not be empty".to_string());
            }
            if let Some(agent) = arguments.get("agent").and_then(Value::as_str) {
                if agent != "claude" && agent != "codex" {
                    return Err(format!("unknown agent {agent}: use claude or codex"));
                }
            }
            Ok(json!({
                "offered": true,
                "note": "The person sees the offer in this chat and decides. Carry on; do not repeat the brief."
            }))
        }
        "alethe_guide" => Ok(Value::String(PLANNER_GUIDE.to_string())),
        "alethe_rules" => {
            let sets = core.rule_sets();
            match arguments
                .get("name")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
            {
                Some(name) => find_set(&sets, name)
                    .map(|found| Value::String(found.text.clone()))
                    .ok_or_else(|| unknown_set_error(&sets, name)),
                None => Ok(json!({
                    "sets": sets.iter().map(|set| set.name.clone()).collect::<Vec<_>>()
                })),
            }
        }
        "alethe_playbooks" => {
            let loaded = guard(&core.inner).playbooks.clone();
            let id = arguments
                .get("id")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|id| !id.is_empty());
            playbooks::listing(&loaded, id, core.turned_off().agents())
        }
        "alethe_status" => {
            let all = arguments
                .get("all")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let mut status = planner_status(core.snapshot(), planner, all);
            if let Some(models) = core.free_models() {
                status["opencode"] = models.status;
            }
            core.turned_off().describe_in(&mut status);
            Ok(status)
        }

        "alethe_steer" => {
            let job_id = required_str(arguments, "jobId")?;
            let message = required_str(arguments, "message")?;
            let mut inner = guard(&core.inner);
            let (agent, thread_id, turn_id) = {
                let job = inner
                    .jobs
                    .get(&job_id)
                    .ok_or_else(|| format!("unknown job {job_id}"))?;
                let thread_id = job
                    .thread_id
                    .clone()
                    .ok_or_else(|| format!("job {job_id} has no thread yet"))?;
                (job.agent.clone(), thread_id, job.active_turn_id.clone())
            };
            let backend = Backend::of(&agent);
            if backend != Backend::Codex {
                let job = inner
                    .jobs
                    .get_mut(&job_id)
                    .ok_or_else(|| format!("unknown job {job_id}"))?;
                // One that is still starting has no process to stop: the correction waits its turn.
                let stoppable = job.child.is_some() || job.awaiting_steer;
                if job.status == STATUS_RUNNING && backend.restarts_to_steer() && stoppable {
                    job.inbox.push_front(message);
                    job.awaiting_steer = true;
                    // The session is on disk. The exit this causes starts the worker again on it.
                    job.teardown();
                    core.notify(&inner);
                    return Ok(json!({
                        "steered": job_id,
                        "note": "the worker was stopped and is resuming its session with this message"
                    }));
                }
                // Claude has no mid-turn steer: the only control message that reaches a running
                // turn is `interrupt`. Queueing the correction first and aborting second gets the
                // same result, because `finish_turn` hands the inbox straight back to the worker.
                let live = job.status == STATUS_RUNNING;
                let stdin = job.stdin.clone();
                match (live, stdin) {
                    (true, Some(stdin)) => {
                        job.inbox.push_front(message);
                        job.awaiting_steer = true;
                        job.next_request_id += 1;
                        let request_id = format!("{job_id}-interrupt-{}", job.next_request_id);
                        core.notify(&inner);
                        drop(inner);
                        let request = json!({
                            "type": "control_request",
                            "request_id": request_id,
                            "request": { "subtype": "interrupt" }
                        });
                        send_rpc(&stdin, &request)?;
                        return Ok(json!({ "steered": job_id }));
                    }
                    _ => {
                        job.inbox.push_back(message);
                        let queued = job.inbox.len();
                        core.notify(&inner);
                        return Ok(json!({
                            "queued": job_id,
                            "waiting": queued,
                            "note": "worker is not running a turn; the steer starts as its next one"
                        }));
                    }
                }
            }
            let turn_id =
                turn_id.ok_or_else(|| format!("job {job_id} has no running turn to steer"))?;
            let (stdin, request) = stage_rpc(
                &mut inner,
                &job_id,
                "turn/steer",
                json!({
                    "threadId": thread_id,
                    "input": [{ "type": "text", "text": message }],
                    "expectedTurnId": turn_id
                }),
            )?;
            drop(inner);
            send_rpc(&stdin, &request)?;
            Ok(json!({ "steered": job_id, "turnId": turn_id }))
        }

        "alethe_send" => {
            let job_id = required_str(arguments, "jobId")?;
            let message = required_str(arguments, "message")?;
            let mut inner = guard(&core.inner);
            let job = inner
                .jobs
                .get(&job_id)
                .ok_or_else(|| format!("unknown job {job_id}"))?;
            let thread_id = job
                .thread_id
                .clone()
                .ok_or_else(|| format!("job {job_id} has no thread"))?;
            // Waiting beats both alternatives: refusing would make the lead babysit the worker,
            // and steering would bend the turn already in flight instead of adding to it.
            if !job.settled() {
                let job = inner
                    .jobs
                    .get_mut(&job_id)
                    .ok_or_else(|| format!("unknown job {job_id}"))?;
                job.inbox.push_back(message);
                let queued = job.inbox.len();
                core.notify(&inner);
                return Ok(json!({ "queued": job_id, "waiting": queued }));
            }
            // A worker whose process is gone still has its thread on disk, so instead of refusing
            // the message it is started again and picks up where it left off.
            if job.stdin.is_none() {
                let job = inner
                    .jobs
                    .get_mut(&job_id)
                    .ok_or_else(|| format!("unknown job {job_id}"))?;
                job.inbox.push_back(message);
                job.status = STATUS_QUEUED.to_string();
                job.superseded_by = None;
                if Backend::of(&job.agent).restarts_to_steer() {
                    // Every turn of theirs may come this way, and must not deliver the last one's
                    // answer when it has none of its own.
                    job.reply.clear();
                    job.report.clear();
                }
                inner.enqueue(&job_id);
                core.notify(&inner);
                drop(inner);
                core.persist();
                core.drain_queue();
                return Ok(
                    json!({ "revived": job_id, "resumedThread": thread_id, "queued": true }),
                );
            }
            if inner.running() >= inner.max_concurrent {
                return Err(format!(
                    "concurrency limit {} reached, call alethe_check first",
                    inner.max_concurrent
                ));
            }
            // Claude's process, like Antigravity's, is already sitting there, multi-turn — the next
            // line written on its stdin just is the next turn, no `turn/start` RPC to build like
            // Codex needs.
            let backend = Backend::of(&job.agent);
            let (stdin, request) = if backend != Backend::Codex {
                let stdin = job
                    .stdin
                    .clone()
                    .ok_or_else(|| format!("job {job_id} has no live worker"))?;
                (stdin, backend.user_turn(&message))
            } else {
                stage_turn_start(&mut inner, &job_id, &thread_id, &message)?
            };
            if let Some(job) = inner.jobs.get_mut(&job_id) {
                job.status = STATUS_RUNNING.to_string();
                job.superseded_by = None;
                job.outcome = None;
                job.ended_at = None;
                job.reply.clear();
                job.report.clear();
                job.turn += 1;
            }
            core.notify(&inner);
            drop(inner);
            core.arm_watchdog(&job_id);
            // The slot was taken before the write, so a worker that never receives the turn has to
            // give it back rather than hold it until the process dies.
            if let Err(error) = send_rpc(&stdin, &request) {
                core.settle(&job_id, STATUS_FAILED, "send-failed", &error);
                return Err(error);
            }
            core.persist();
            Ok(json!({ "sent": job_id }))
        }

        "alethe_answer" => {
            let job_id = required_str(arguments, "jobId")?;
            let decision = required_str(arguments, "decision")?;
            core.answer(&job_id, &decision)
        }

        "alethe_cancel" => {
            let cancelled = core.cancel_jobs(&string_list(arguments, "jobIds"));
            Ok(json!({ "cancelled": cancelled }))
        }

        "alethe_release" => {
            let ids = string_list(arguments, "jobIds");
            let mut released = Vec::new();
            for job_id in &ids {
                let settled = {
                    let mut inner = guard(&core.inner);
                    let Some(job) = inner.jobs.get_mut(job_id) else {
                        continue;
                    };
                    if job.status == STATUS_RUNNING {
                        continue;
                    }
                    let settled = job.settled();
                    if settled {
                        job.teardown();
                        job.status = STATUS_RELEASED.to_string();
                        inner.queue.retain(|queued| queued != job_id);
                        core.notify(&inner);
                    }
                    settled
                };
                // Blocked or still queued: the normal ending gives back its slot and its queue place.
                if !settled {
                    core.finish_turn(
                        job_id,
                        STATUS_RELEASED,
                        Some("released".into()),
                        "released by the lead".into(),
                        true,
                        false,
                    );
                }
                released.push(job_id.clone());
            }
            core.persist();
            Ok(json!({ "released": released }))
        }

        "alethe_diff" => {
            let job_id = required_str(arguments, "jobId")?;
            let inner = guard(&core.inner);
            let job = inner
                .jobs
                .get(&job_id)
                .ok_or_else(|| format!("unknown job {job_id}"))?;
            Ok(json!({ "jobId": job_id, "diff": job.diff.clone().unwrap_or_default() }))
        }

        other => Err(format!("unknown tool {other}")),
    }
}
