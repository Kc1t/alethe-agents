//! Picking how a delegate call runs: routing rules, roles and their fallbacks, and playbook phases.

use super::*;

/// The role to run instead of `role` while its provider is running out (#268): the one it names,
/// for the same orchestrator, when that one is on, its provider has room and it does not make
/// read-only work writable. One level only, and the note says why, for the worker card.
fn fallback_of<'a>(
    fitness: &HashMap<String, Value>,
    inner: &'a Inner,
    role: &Role,
    orchestrator: Option<&str>,
) -> Option<(&'a Role, Value)> {
    let threshold = inner.routing.critical_threshold;
    let name = role.fallback.as_deref()?;
    let fallback = role_for(&inner.roles, name, orchestrator)
        .filter(|other| other.name != role.name && !inner.turned_off.stops(other))?;
    if role.read_only && !fallback.read_only {
        return None;
    }
    let snapshot = fitness
        .get(&role.agent)
        .filter(|snapshot| past_threshold(snapshot, threshold))?;
    if fitness
        .get(&fallback.agent)
        .is_some_and(|snapshot| past_threshold(snapshot, threshold))
    {
        return None;
    }
    Some((
        fallback,
        json!({
            "verdict": "fallback",
            "from": role.name,
            "to": fallback.name,
            "agent": role.agent,
            "window": snapshot.get("worst").and_then(Value::as_str).unwrap_or_default(),
            "used": snapshot.get("used").and_then(Value::as_f64).unwrap_or(0.0).round(),
        }),
    ))
}

/// The task categories a delegate call may report; routing rules match on them.
const DELEGATE_KINDS: [&str; 6] = ["research", "code", "review", "command", "scrap", "docs"];
/// The coarse effort classes a delegate call may report; routing rules match on them.
const EFFORT_CLASSES: [&str; 3] = ["light", "standard", "deep"];

/// The kind and effort class a delegate call reports, validated. `effort_class` is accepted as an
/// alias of `effortClass` for planners that snake_case their arguments.
fn delegate_kind_and_effort(
    arguments: &Map<String, Value>,
) -> Result<(Option<String>, Option<String>), String> {
    let kind = match arguments.get("kind") {
        None | Some(Value::Null) => None,
        Some(Value::String(kind)) if DELEGATE_KINDS.contains(&kind.as_str()) => Some(kind.clone()),
        Some(other) => {
            return Err(format!(
                "kind must be one of {}, got {other}",
                DELEGATE_KINDS.join(", ")
            ))
        }
    };
    let effort = match arguments
        .get("effortClass")
        .or_else(|| arguments.get("effort_class"))
    {
        None | Some(Value::Null) => None,
        Some(Value::String(effort)) if EFFORT_CLASSES.contains(&effort.as_str()) => {
            Some(effort.clone())
        }
        Some(other) => {
            return Err(format!(
                "effortClass must be one of {}, got {other}",
                EFFORT_CLASSES.join(", ")
            ))
        }
    };
    Ok((kind, effort))
}

/// A gate reads the cached fitness snapshot the frontend pushes: the per-window table when it is
/// there, else the worst window when it is the one named. A window Alethe has no reading for
/// passes — a gate must never hold work back on a guess.
fn gate_passes(fitness: &HashMap<String, Value>, gate: &QuotaGate) -> bool {
    let Some(snapshot) = fitness.get(&gate.agent) else {
        return true;
    };
    // Codex has no Opus window; its secondary (weekly) window is the closest reading.
    let label = match gate.window.as_str() {
        "short" => "5h",
        "opus" if gate.agent == "codex" => "week",
        other => other,
    };
    let used = snapshot
        .get("windows")
        .and_then(|windows| windows.get(label))
        .and_then(Value::as_f64)
        .or_else(|| {
            (snapshot.get("worst").and_then(Value::as_str) == Some(label))
                .then(|| snapshot.get("used").and_then(Value::as_f64))
                .flatten()
        });
    used.is_none_or(|used| used < gate.below)
}

/// Whether the role runs Claude on an Opus-class model.
fn is_opus_role(role: &Role) -> bool {
    role.agent == "claude"
        && role
            .model
            .as_deref()
            .is_some_and(|model| model.to_ascii_lowercase().contains("opus"))
}

/// The rule that picks a role for a call that leaves the choice to Alethe: the first enabled rule
/// whose kinds, efforts and gates all match, skipping rules whose role this planner cannot reach or
/// runs on something that is off and — with allowOpusOnDeep off — rules that would land on Opus.
/// The matched call runs exactly as if it had named the role itself. Returns the rewritten arguments
/// and the routing note for the worker card.
pub(super) fn resolve_routing_rule(
    core: &Core,
    arguments: &Map<String, Value>,
    planner: Option<&str>,
) -> Result<Option<(Map<String, Value>, Value)>, String> {
    let (kind, effort) = delegate_kind_and_effort(arguments)?;
    // An explicit role or model always wins over the rules; without a kind there is nothing to
    // match on.
    if kind.is_none()
        || arguments.get("role").is_some_and(|value| !value.is_null())
        || arguments.get("model").is_some_and(|value| !value.is_null())
    {
        return Ok(None);
    }
    let kind = kind.expect("rule routing requires a kind");
    let inner = guard(&core.inner);
    if inner.routing.rules.is_empty() {
        return Ok(None);
    }
    let orchestrator = planner
        .and_then(|id| inner.planners.get(id))
        .map(|planner| planner.agent.as_str());
    let fitness = guard(&core.fitness);
    for rule in &inner.routing.rules {
        if !rule.enabled {
            continue;
        }
        if !rule.kinds.is_empty() && !rule.kinds.contains(&kind) {
            continue;
        }
        // A call that names no effort only matches a rule open to any effort.
        let effort_matches = match &effort {
            None => rule.efforts.is_empty(),
            Some(effort) => rule.efforts.is_empty() || rule.efforts.contains(effort),
        };
        if !effort_matches {
            continue;
        }
        if !rule.gates.iter().all(|gate| gate_passes(&fitness, gate)) {
            continue;
        }
        let Some(role) = role_for(&inner.roles, &rule.role, orchestrator) else {
            continue;
        };
        if !inner.routing.allow_opus_on_deep && is_opus_role(role) {
            continue;
        }
        if inner.turned_off.stops(role) {
            continue;
        }
        let mut resolved = arguments.clone();
        resolved.insert("role".into(), json!(rule.role));
        let note = json!({ "verdict": "rule", "rule": rule.id, "role": rule.role });
        return Ok(Some((resolved, note)));
    }
    Ok(None)
}

/// A delegate call that names a role gets that role's settings and nothing else, so a planner can
/// neither run a read-only role writable nor switch its model. Unknown roles are refused. A role
/// whose provider is running out runs as its fallback, with a routing note that says so. The row
/// used is the one for the calling planner's agent, if there is one (#276).
pub(super) fn resolve_role(
    core: &Core,
    arguments: &Map<String, Value>,
    planner: Option<&str>,
) -> Result<Option<(Map<String, Value>, Option<Value>)>, String> {
    let name = match arguments.get("role") {
        None | Some(Value::Null) => return Ok(None),
        Some(Value::String(name)) => name,
        Some(other) => return Err(format!("role must be a role name, got {other}")),
    };
    if let Some(field) = ROLE_FIELDS
        .iter()
        .find(|field| arguments.contains_key(**field))
    {
        return Err(format!(
            "role {name} already sets {field}; pass the role or {field}, not both"
        ));
    }
    let inner = guard(&core.inner);
    let orchestrator = planner
        .and_then(|id| inner.planners.get(id))
        .map(|planner| planner.agent.as_str());
    let Some(asked) = role_for(&inner.roles, name, orchestrator) else {
        // The names this planner can ask for, each once.
        let mut known: Vec<&str> = Vec::new();
        for role in &inner.roles {
            let reachable =
                role.orchestrator.is_none() || role.orchestrator.as_deref() == orchestrator;
            if reachable && !known.contains(&role.name.as_str()) {
                known.push(&role.name);
            }
        }
        return Err(format!(
            "unknown role {name}; configured roles: {}",
            if known.is_empty() {
                "none".to_string()
            } else {
                known.join(", ")
            }
        ));
    };
    let (role, note) = match fallback_of(&guard(&core.fitness), &inner, asked, orchestrator) {
        Some((fallback, note)) => (fallback, Some(note)),
        None => (asked, None),
    };
    // The worker keeps the role the planner asked for, so the next delegation of that role decides
    // again. A worker picked up with alethe_send stays where it ran: its thread lives on that agent.
    let mut resolved = arguments.clone();
    resolved.insert("agent".into(), json!(role.agent));
    if let Some(model) = &role.model {
        resolved.insert("model".into(), json!(model));
    }
    if let Some(effort) = &role.effort {
        resolved.insert("effort".into(), json!(effort));
    }
    resolved.insert("readOnly".into(), json!(role.read_only));
    if let Some(seconds) = role.timeout_seconds {
        resolved.insert("timeoutSeconds".into(), json!(seconds));
    }
    Ok(Some((resolved, note)))
}

// A playbook phase also becomes ordinary arguments, in place of the routing rules.
pub(super) fn resolve_playbook(
    core: &Core,
    arguments: &Map<String, Value>,
    planner: Option<&str>,
) -> Result<Option<(Map<String, Value>, playbooks::PhaseRun)>, String> {
    if arguments.get("playbook").is_none_or(Value::is_null) {
        return Ok(None);
    }
    let (kind, effort_class) = delegate_kind_and_effort(arguments)?;
    let (loaded, off, spent_usd) = {
        let inner = guard(&core.inner);
        let spent: f64 = inner
            .jobs
            .values()
            .filter(|job| visible_to(planner, job.planner_id.as_deref()))
            .filter_map(|job| job.cost_usd)
            .sum();
        (inner.playbooks.clone(), inner.turned_off.agents(), spent)
    };
    let fitness = guard(&core.fitness).clone();
    let ctx = playbooks::Context {
        kind,
        effort_class,
        fitness,
        spent_usd,
        off,
        ..playbooks::Context::default()
    };
    playbooks::delegation(&loaded, arguments, ctx).map(Some)
}
