//! `alethe_delegate`: turning a delegate call into queued workers.

use super::*;

impl Core {
    /// Who runs a worker when the call does not say: Codex, or the first CLI there is without it.
    fn default_agent(&self) -> String {
        let launchers = guard(&self.launchers);
        ["codex", "claude", "opencode", "antigravity"]
            .into_iter()
            .find(|agent| launchers.contains_key(*agent))
            .unwrap_or("codex")
            .to_string()
    }
}

/// The `alethe_delegate` tool: resolves the call's playbook, routing rule and role, then queues
/// one worker per task.
pub(super) fn dispatch_delegate(
    core: &Core,
    arguments: &Map<String, Value>,
    planner: Option<&str>,
) -> Result<Value, String> {
    let from_playbook = resolve_playbook(core, arguments, planner)?;
    let arguments = from_playbook
        .as_ref()
        .map_or(arguments, |(resolved, _)| resolved);
    // A rule becomes a role and a role becomes ordinary arguments, so everything goes
    // through the same checks as a call that spells them out.
    let routed = if from_playbook.is_some() {
        None
    } else {
        resolve_routing_rule(core, arguments, planner)?
    };
    let rule_note = routed.as_ref().map(|(_, note)| note.clone());
    let arguments = routed.as_ref().map_or(arguments, |(resolved, _)| resolved);
    let resolved = resolve_role(core, arguments, planner)?;
    let fallback_note = resolved.as_ref().and_then(|(_, note)| note.clone());
    let arguments = resolved
        .as_ref()
        .map_or(arguments, |(resolved, _)| resolved);
    // The note the worker card shows: a fallback says more than the rule that picked the
    // role, so it wins and carries the rule id along.
    let mut routing_at_start = match (fallback_note.clone(), rule_note.clone()) {
        (Some(mut fallback), Some(rule)) => {
            if let (Some(object), Some(id)) = (fallback.as_object_mut(), rule.get("rule").cloned())
            {
                object.insert("rule".into(), id);
            }
            Some(fallback)
        }
        (fallback, rule) => fallback.or(rule),
    };
    let role = arguments
        .get("role")
        .and_then(Value::as_str)
        .map(ToOwned::to_owned);
    let tasks = string_list(arguments, "tasks");
    if tasks.is_empty() {
        return Err("tasks must contain at least one instruction".into());
    }
    let cwd = delegate_cwd(core, arguments, planner)?;

    let isolate = arguments
        .get("isolate")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    // What a worker may do without asking is the sandbox, not the policy: with
    // workspace-write it never asks, because everything it wants is already permitted.
    // Asking means starting it read-only, so every write and every command has to be
    // escalated - and escalation is the question the person answers.
    let ask = arguments
        .get("askForApproval")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let web_search = arguments
        .get("webSearch")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    // Anything but a boolean is refused: read as false it would start a writable worker the
    // caller meant to only read.
    let read_only = match arguments.get("readOnly") {
        None | Some(Value::Null) => false,
        Some(Value::Bool(value)) => *value,
        Some(other) => return Err(format!("readOnly must be true or false, got {other}")),
    };
    let model = option_name(arguments, "model")?;
    let effort = option_name(arguments, "effort")?;
    // Not validated here on purpose — an unconfigured agent fails cleanly later, in
    // `spawn_worker`, through the normal delivery path.
    let agent = arguments
        .get("agent")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .map_or_else(|| core.default_agent(), |name| canonical_agent(name).into());
    let backend = Backend::of(&agent);
    // Only Codex has a sandbox to hold a worker to it: the others are launched with permissions
    // bypassed. Dropping readOnly silently would hand a worker meant to only read the right to
    // write.
    if backend != Backend::Codex && read_only {
        return Err("readOnly applies to Codex workers only".into());
    }
    if backend.restarts_to_steer() && ask {
        return Err(format!(
            "askForApproval is not available for {agent} workers: they cannot stop to ask"
        ));
    }
    if backend == Backend::OpenCode && effort.is_some() {
        return Err(
            "effort is not available for opencode workers: choose it with the model instead".into(),
        );
    }
    if backend == Backend::OpenCode {
        let refusal = model
            .as_deref()
            .and_then(|name| core.refused_free_model(name));
        if let Some(refusal) = refusal {
            return Err(refusal);
        }
    }
    // A read-only worker gives up on a write instead of asking, so it would never ask.
    if read_only && ask {
        return Err("readOnly and askForApproval cannot be combined".into());
    }
    // Both providers past the critical share: the routing settings decide. "block" refuses
    // the batch; "run-cheapest" runs it with a note; "ask" (or anything else) falls back
    // to the headroom hint on the response — a delegate call is one request/response and
    // the existing approval channel answers a running worker's questions, not a routing
    // decision, so there is nobody to pause for here. A provider Alethe has no reading for
    // is not critical.
    if matches!(agent.as_str(), "claude" | "codex") {
        let routing = guard(&core.inner).routing.clone();
        let other = if agent == "claude" { "codex" } else { "claude" };
        let fitness = guard(&core.fitness);
        let past = |name: &str| {
            fitness
                .get(name)
                .is_some_and(|snapshot| past_threshold(snapshot, routing.critical_threshold))
        };
        if past(&agent) && past(other) {
            let used = |name: &str| {
                fitness
                    .get(name)
                    .and_then(|snapshot| snapshot.get("used"))
                    .and_then(Value::as_f64)
                    .unwrap_or(0.0)
            };
            match routing.on_both_critical.as_str() {
                "block" => {
                    return Err(format!(
                        "both providers are past {:.0}% of quota ({} at {:.0}%, {} at {:.0}%); the routing settings say to block — wait for a window to reset or change onBothCritical",
                        routing.critical_threshold,
                        agent,
                        used(&agent),
                        other,
                        used(other),
                    ));
                }
                "run-cheapest" => {
                    routing_at_start = Some(match routing_at_start.take() {
                        Some(mut note) => {
                            if let Some(object) = note.as_object_mut() {
                                object.insert("bothCritical".into(), json!(true));
                            }
                            note
                        }
                        None => json!({
                            "verdict": "both-critical",
                            "policy": "run-cheapest",
                            "agent": agent,
                            "used": used(&agent).round(),
                        }),
                    });
                }
                _ => {}
            }
        }
    }
    // The named policies decide for themselves what is worth asking about. The granular
    // form is the one that says plainly which callbacks this client will answer, which is
    // what makes a worker route the question here instead of giving up on it.
    let (approval_policy, sandbox) = if ask {
        (
            json!({
                "granular": {
                    "sandbox_approval": true,
                    "request_permissions": true,
                    "rules": true,
                    "skill_approval": true,
                    "mcp_elicitations": true
                }
            }),
            // Not read-only: a worker treats that as final and gives up instead of asking.
            // Kept writable, it works normally and only stops when it needs to reach
            // outside its own workspace - which is the moment worth a question.
            "workspace-write".to_string(),
        )
    } else if read_only {
        (Value::String("never".into()), SANDBOX_READ_ONLY.to_string())
    } else {
        (Value::String("never".into()), "workspace-write".to_string())
    };
    let approval_policy = approval_policy.to_string();
    let timeout_ms = match arguments.get("timeoutSeconds").and_then(Value::as_u64) {
        Some(0) => None,
        Some(seconds) => Some(seconds.saturating_mul(1000)),
        None => guard(&core.inner).default_timeout_ms,
    };

    // Ids are reserved under the lock, but the worktrees are not built under it: each one
    // shells out to git, and holding the lock across that would stall every running job.
    let label = arguments
        .get("label")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned);

    // One delegate call is one run: the batch the lead asked for at one moment. Grouping by
    // it is what lets several rounds of delegation stay apart instead of piling into one list.
    let planner_id = planner.map(ToOwned::to_owned);

    // Resolved here so the refusal happens before anything is created, and so the job
    // records the set's real name rather than whatever spelling the planner used.
    let sets = core.rule_sets();
    let rules_name = match arguments
        .get("rules")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        Some(name) => match find_set(&sets, name) {
            Some(found) => Some(found.name.clone()),
            None => return Err(unknown_set_error(&sets, name)),
        },
        None => None,
    };

    let (run_id, ids): (String, Vec<String>) = {
        let mut inner = guard(&core.inner);
        inner.run_counter += 1;
        let run_id = format!("run-{:02}", inner.run_counter);
        let ids = tasks
            .iter()
            .map(|_| {
                inner.job_counter += 1;
                format!("job-{:02}", inner.job_counter)
            })
            .collect();
        (run_id, ids)
    };

    // A batch is accepted whole or not at all. Half of it left queued with worktrees on
    // disk and no worker coming would be worse than a clean refusal.
    let mut prepared: Vec<(String, Option<String>)> = Vec::new();
    if isolate {
        for id in &ids {
            match isolate_worktree(&cwd, id) {
                Ok(path) => prepared.push((path.clone(), Some(path))),
                Err(error) => {
                    for (_, worktree) in &prepared {
                        if let Some(path) = worktree {
                            let _ = git(
                                std::path::Path::new(&cwd),
                                &["worktree", "remove", "--force", path],
                            );
                            if let Some(name) = std::path::Path::new(path).file_name() {
                                let branch = format!("alethe/agent-{}", name.to_string_lossy());
                                let _ = git(std::path::Path::new(&cwd), &["branch", "-D", &branch]);
                            }
                        }
                    }
                    return Err(error);
                }
            }
        }
    } else {
        prepared = ids.iter().map(|_| (cwd.clone(), None)).collect();
    }

    let mut created = Vec::new();
    {
        let mut inner = guard(&core.inner);
        for ((spec, id), (job_cwd, worktree)) in tasks.into_iter().zip(ids).zip(prepared) {
            // The same planner sending the same task again replaces the worker that ended
            // without finishing it. A finished worker stays: its result is still the answer.
            for earlier in inner.jobs.values_mut() {
                if earlier.superseded_by.is_none()
                    && earlier.planner_id == planner_id
                    && earlier.spec == spec
                    && matches!(
                        earlier.status.as_str(),
                        STATUS_INTERRUPTED | STATUS_CANCELLED | STATUS_FAILED
                    )
                {
                    earlier.superseded_by = Some(id.clone());
                }
            }
            inner.jobs.insert(
                id.clone(),
                Job {
                    id: id.clone(),
                    planner_id: planner_id.clone(),
                    agent: agent.clone(),
                    run_id: run_id.clone(),
                    run_label: label.clone(),
                    spec: spec.clone(),
                    rules_name: rules_name.clone(),
                    playbook: from_playbook.as_ref().map(|(_, run)| run.tag.clone()),
                    cwd: job_cwd,
                    status: STATUS_QUEUED.to_string(),
                    thread_id: None,
                    active_turn_id: None,
                    reply: String::new(),
                    report: String::new(),
                    plan: Vec::new(),
                    diff: None,
                    tokens: None,
                    cost_usd: None,
                    quota: None,
                    outcome: None,
                    started_at: None,
                    ended_at: None,
                    worktree: worktree.clone(),
                    timeout_ms,
                    approval_policy: approval_policy.clone(),
                    sandbox: sandbox.clone(),
                    web_search,
                    role: role.clone(),
                    model: model.clone(),
                    running_model: None,
                    effort: effort.clone(),
                    pending: None,
                    child: None,
                    stdin: None,
                    inbox: VecDeque::new(),
                    routing: routing_at_start.clone(),
                    awaiting_steer: false,
                    run: 0,
                    next_request_id: 10,
                    superseded_by: None,
                    turn: 0,
                    turn_request_id: None,
                },
            );
            inner.order.push(id.clone());
            inner.queue.push_back(id.clone());
            created.push(json!({ "id": id, "spec": spec, "worktree": worktree }));
        }
        core.notify(&inner);
    }
    core.persist();
    core.drain_queue();

    let limit = guard(&core.inner).max_concurrent;
    let mut response = json!({
        "accepted": created.len(),
        "runId": run_id,
        "runningInParallel": true,
        "concurrencyLimit": limit,
        "isolated": isolate,
        "timeoutSeconds": timeout_ms.map(|ms| ms / 1000),
        "jobs": created,
        "next": "call alethe_check with wait true"
    });
    if let Some((_, run)) = &from_playbook {
        response["playbook"] = run.summary.clone();
    }
    Ok(response)
}
