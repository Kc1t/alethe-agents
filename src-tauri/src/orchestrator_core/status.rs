//! The `alethe_status` view: the snapshot reduced to what a planner can take in.

use super::*;

/// How much of a worker a planner gets from `alethe_status`. The UI reads the whole snapshot.
const STATUS_SPEC_CHARS: usize = 240;
const STATUS_SUMMARY_CHARS: usize = 400;
const STATUS_PLAN_STEPS: usize = 3;
/// Settled workers listed by default, and when the planner asks for all of them.
const STATUS_SETTLED: usize = 10;
const STATUS_SETTLED_ALL: usize = 40;
pub(super) const STATUS_PLANNERS_ALL: usize = 20;
const STATUS_SHELLS_ALL: usize = 20;

/// The snapshot reduced to what a planner can take in. Returned whole, a dozen workers with long
/// briefs pass the size a planner's tool result may have, and the call fails instead of answering.
/// A planner gets its own workers unless it asks for all: the active ones and the most recent
/// settled ones, each with its long texts trimmed. `omitted` counts the workers left out.
pub(super) fn planner_status(mut snapshot: Value, planner: Option<&str>, all: bool) -> Value {
    let jobs = snapshot
        .get_mut("jobs")
        .and_then(Value::as_array_mut)
        .map(std::mem::take)
        .unwrap_or_default();
    let total = jobs.len();
    let active = |job: &Value| {
        matches!(
            job.get("status").and_then(Value::as_str),
            Some(STATUS_QUEUED | STATUS_RUNNING | STATUS_BLOCKED)
        )
    };
    let listed: Vec<Value> = jobs
        .into_iter()
        .filter(|job| {
            all || planner.is_none() || job.get("plannerId").and_then(Value::as_str) == planner
        })
        .collect();
    let limit = if all {
        STATUS_SETTLED_ALL
    } else {
        STATUS_SETTLED
    };
    let settled = listed.iter().filter(|job| !active(job)).count();
    let mut older = settled.saturating_sub(limit);
    let kept: Vec<Value> = listed
        .into_iter()
        .filter(|job| {
            if active(job) || older == 0 {
                return true;
            }
            older -= 1;
            false
        })
        .map(trimmed_job)
        .collect();
    snapshot["omitted"] = json!(total - kept.len());
    snapshot["jobs"] = Value::Array(kept);
    let Some(planner) = planner else {
        return snapshot;
    };

    let mut planners = snapshot
        .get_mut("planners")
        .and_then(Value::as_array_mut)
        .map(std::mem::take)
        .unwrap_or_default();
    let agent = planners
        .iter()
        .find(|entry| entry.get("id").and_then(Value::as_str) == Some(planner))
        .and_then(|entry| entry.get("agent").and_then(Value::as_str))
        .map(ToOwned::to_owned);
    let planner_total = planners.len();
    let is_mine = |entry: &Value| entry.get("id").and_then(Value::as_str) == Some(planner);
    if all {
        let seen = |entry: &Value| entry.get("seenAt").and_then(Value::as_u64).unwrap_or(0);
        planners.sort_by(|a, b| is_mine(b).cmp(&is_mine(a)).then(seen(b).cmp(&seen(a))));
        planners.truncate(STATUS_PLANNERS_ALL);
    } else {
        planners.retain(|entry| is_mine(entry));
    }
    snapshot["omittedPlanners"] = json!(planner_total - planners.len());
    snapshot["planners"] = Value::Array(planners);

    let mut shells = snapshot
        .get_mut("shells")
        .and_then(Value::as_array_mut)
        .map(std::mem::take)
        .unwrap_or_default();
    let shell_total = shells.len();
    let owned = |shell: &Value| {
        shell
            .get("owner")
            .and_then(|owner| owner.get("id"))
            .and_then(Value::as_str)
            == Some(planner)
    };
    if all {
        let running =
            |shell: &Value| shell.get("status").and_then(Value::as_str) == Some(SHELL_RUNNING);
        // Newest last in the store; the caller's and the running ones are kept first.
        shells.reverse();
        shells.sort_by_key(|shell| (!owned(shell), !running(shell)));
        shells.truncate(STATUS_SHELLS_ALL);
    } else {
        shells.retain(|shell| owned(shell));
    }
    snapshot["omittedShells"] = json!(shell_total - shells.len());
    snapshot["shells"] = Value::Array(shells);

    if !all {
        if let Some(roles) = snapshot.get_mut("roles").and_then(Value::as_array_mut) {
            roles.retain(
                |role| match role.get("orchestrator").and_then(Value::as_str) {
                    Some(orchestrator) => {
                        agent.as_deref().is_none_or(|agent| agent == orchestrator)
                    }
                    None => true,
                },
            );
        }
    }
    snapshot
}

fn trimmed_job(mut job: Value) -> Value {
    if let Some(spec) = job.get("spec").and_then(Value::as_str) {
        job["spec"] = json!(head(spec, STATUS_SPEC_CHARS));
    }
    if let Some(summary) = job.get("summary").and_then(Value::as_str) {
        job["summary"] = json!(tail(summary, STATUS_SUMMARY_CHARS));
    }
    if let Some(plan) = job.get_mut("plan").and_then(Value::as_array_mut) {
        let earlier = plan.len().saturating_sub(STATUS_PLAN_STEPS);
        plan.drain(..earlier);
    }
    if let Some(total) = job
        .get("tokens")
        .and_then(|tokens| tokens.get("total"))
        .cloned()
    {
        job["tokens"] = json!({ "total": total });
    }
    job
}
