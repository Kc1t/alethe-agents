use std::collections::HashMap;

use serde_json::{json, Map, Value};

use super::catalog::Catalog;
use super::resolve::{phase_names, resolve_phase, use_entries, Context, Explicit};
use super::{some, Loaded, Phase, Playbook};

fn name_argument<'a>(
    arguments: &'a Map<String, Value>,
    key: &str,
) -> Result<Option<&'a str>, String> {
    match arguments.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(value)) => Ok(Some(value.trim()).filter(|value| !value.is_empty())),
        Some(other) => Err(format!("{key} must be a name, got {other}")),
    }
}

fn flag_argument(arguments: &Map<String, Value>, key: &str) -> Result<Option<bool>, String> {
    match arguments.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Bool(value)) => Ok(Some(*value)),
        Some(other) => Err(format!("{key} must be true or false, got {other}")),
    }
}

fn facts_argument(arguments: &Map<String, Value>) -> Result<Vec<String>, String> {
    let listed: Vec<&Value> = match arguments.get("facts") {
        None | Some(Value::Null) => return Ok(Vec::new()),
        Some(Value::Array(items)) => items.iter().collect(),
        Some(single @ Value::String(_)) => vec![single],
        Some(other) => {
            return Err(format!(
                "facts must be a list of conditions such as checks-failed, got {other}"
            ))
        }
    };
    let mut facts = Vec::new();
    for fact in listed {
        let Some(text) = fact.as_str() else {
            return Err(format!("facts must be condition names, got {fact}"));
        };
        let text = text.trim().to_ascii_lowercase();
        if !text.is_empty() && !facts.contains(&text) {
            facts.push(text);
        }
    }
    Ok(facts)
}

pub struct PhaseRun {
    pub summary: Value,
    pub tag: Value,
}

// Turns a delegate call that names a playbook phase into the plain arguments that phase resolves to.
pub fn delegation(
    loaded: &Loaded,
    arguments: &Map<String, Value>,
    kind: Option<String>,
    effort_class: Option<String>,
    fitness: HashMap<String, Value>,
    spent_usd: f64,
) -> Result<(Map<String, Value>, PhaseRun), String> {
    let playbook = name_argument(arguments, "playbook")?
        .ok_or("playbook must name a playbook from alethe_playbooks")?;
    if arguments.get("role").is_some_and(|value| !value.is_null()) {
        return Err(
            "pass a playbook phase or a role, not both: the phase decides what a role would"
                .to_string(),
        );
    }
    let catalog = loaded.catalog()?;
    let Some(phase) = name_argument(arguments, "phase")? else {
        let book = catalog.playbook(playbook)?;
        return Err(format!(
            "phase is required with playbook; the phases of {playbook}: {}",
            phase_names(book)
        ));
    };
    let ctx = Context {
        kind,
        effort_class,
        fitness,
        facts: facts_argument(arguments)?,
        spent_usd,
        explicit: Explicit {
            agent: name_argument(arguments, "agent")?.map(ToOwned::to_owned),
            model: name_argument(arguments, "model")?.map(ToOwned::to_owned),
            effort: name_argument(arguments, "effort")?.map(ToOwned::to_owned),
            read_only: flag_argument(arguments, "readOnly")?,
            isolate: flag_argument(arguments, "isolate")?,
        },
    };
    let resolution = resolve_phase(catalog, playbook, phase, &ctx)?;
    if resolution.read_only
        && arguments.get("askForApproval").and_then(Value::as_bool) == Some(true)
    {
        return Err(format!(
            "phase {phase} runs read-only, which cannot be combined with askForApproval"
        ));
    }
    let tasks = arguments
        .get("tasks")
        .and_then(Value::as_array)
        .map_or(0, Vec::len);
    let mut why = resolution.why.clone();
    if let Some(workers) = resolution
        .workers
        .filter(|workers| tasks > usize::from(*workers))
    {
        why.push(format!(
            "{tasks} tasks, more than the {workers} workers the phase plans for"
        ));
    }
    why.extend(resolution.assumed.iter().cloned());

    let mut resolved = arguments.clone();
    resolved.insert("agent".into(), json!(resolution.agent));
    for (key, value) in [("model", &resolution.model), ("effort", &resolution.effort)] {
        match value {
            Some(value) => {
                resolved.insert(key.into(), json!(value));
            }
            None => {
                resolved.remove(key);
            }
        }
    }
    resolved.insert("readOnly".into(), json!(resolution.read_only));
    resolved.insert("isolate".into(), json!(resolution.isolate));

    let tag = json!({
        "id": resolution.playbook,
        "name": resolution.name,
        "phase": resolution.phase,
        "role": resolution.role,
        "tier": resolution.tier,
        "profile": resolution.profile,
    });
    let mut summary = tag.clone();
    if let Some(entry) = summary.as_object_mut() {
        entry.extend([
            ("agent".to_string(), json!(resolution.agent)),
            ("model".to_string(), json!(resolution.model)),
            ("effort".to_string(), json!(resolution.effort)),
            ("readOnly".to_string(), json!(resolution.read_only)),
            ("isolate".to_string(), json!(resolution.isolate)),
            ("workers".to_string(), json!(resolution.workers)),
            ("runner".to_string(), json!(resolution.runner)),
            ("why".to_string(), json!(why)),
        ]);
    }
    Ok((resolved, PhaseRun { summary, tag }))
}

fn put(entry: &mut Map<String, Value>, key: &str, value: Option<Value>) {
    if let Some(value) = value.filter(|value| !value.is_null()) {
        entry.insert(key.to_string(), value);
    }
}

fn text_value(value: &Option<String>) -> Option<Value> {
    some(value).map(|text| json!(text))
}

fn phase_summary(phase: &Phase) -> Map<String, Value> {
    let mut entry = Map::new();
    entry.insert("id".into(), json!(phase.id));
    entry.insert(
        "who".into(),
        json!(if phase.lead() { "lead" } else { "worker" }),
    );
    put(&mut entry, "role", text_value(&phase.role));
    entry.insert("tier".into(), json!(phase.tier()));
    entry.insert("readOnly".into(), json!(phase.read_only));
    put(
        &mut entry,
        "workers",
        phase.workers.map(|count| json!(count)),
    );
    put(&mut entry, "if", phase.when.clone());
    put(&mut entry, "does", text_value(&phase.does));
    entry
}

fn phase_detail(catalog: &Catalog, playbook: &str, phase: &Phase) -> Value {
    let mut entry = phase_summary(phase);
    for (key, value) in [
        ("provider", &phase.provider),
        ("model", &phase.model),
        ("effort", &phase.effort),
        ("runner", &phase.runner),
        ("returns", &phase.returns),
        ("gate", &phase.gate),
        ("with", &phase.with),
        ("after", &phase.after),
        ("then", &phase.then),
    ] {
        put(&mut entry, key, text_value(value));
    }
    put(&mut entry, "limit", phase.limit.clone());
    if phase.isolate {
        entry.insert("isolate".into(), json!(true));
    }
    if !phase.rules.is_empty() {
        let rules: Vec<Value> = phase
            .rules
            .iter()
            .map(|rule| {
                let mut choose = Map::new();
                for (key, value) in use_entries(&rule.choose) {
                    put(&mut choose, key, text_value(value));
                }
                json!({ "if": rule.when, "use": choose })
            })
            .collect();
        entry.insert("rules".into(), json!(rules));
    }
    if !phase.lead() {
        let resolved = match resolve_phase(catalog, playbook, &phase.id, &Context::default()) {
            Ok(resolution) => json!({
                "agent": resolution.agent,
                "model": resolution.model,
                "effort": resolution.effort,
                "readOnly": resolution.read_only,
                "isolate": resolution.isolate,
                "why": resolution.why,
            }),
            Err(error) => json!({ "error": error }),
        };
        entry.insert("resolved".into(), resolved);
    }
    Value::Object(entry)
}

fn playbook_entry(id: &str, book: &Playbook, detail: bool) -> Map<String, Value> {
    let mut entry = Map::new();
    entry.insert("id".into(), json!(id));
    put(&mut entry, "name", text_value(&book.name));
    put(&mut entry, "goal", text_value(&book.goal));
    put(&mut entry, "pickWhen", text_value(&book.pick_when));
    if detail {
        put(&mut entry, "saves", text_value(&book.saves));
    }
    put(&mut entry, "avoidWhen", text_value(&book.avoid_when));
    if detail {
        put(&mut entry, "next", text_value(&book.next));
    }
    entry
}

pub fn listing(loaded: &Loaded, id: Option<&str>) -> Result<Value, String> {
    let catalog = loaded.catalog()?;
    let settings = catalog.settings();
    let Some(id) = id else {
        let playbooks: Vec<Value> = catalog
            .playbooks
            .iter()
            .map(|(id, book)| {
                let mut entry = playbook_entry(id, book, false);
                let phases = book
                    .phases
                    .iter()
                    .map(|phase| Value::Object(phase_summary(phase)))
                    .collect();
                entry.insert("phases".into(), Value::Array(phases));
                Value::Object(entry)
            })
            .collect();
        let picks: Vec<Value> = catalog
            .pick_order
            .iter()
            .map(|pick| json!({ "when": pick.when, "playbook": pick.playbook }))
            .collect();
        return Ok(json!({
            "profile": catalog.profile,
            "providers": settings.order,
            "pickOrder": picks,
            "playbooks": playbooks,
            "source": loaded.source(),
        }));
    };
    let book = catalog.playbook(id)?;
    let mut entry = playbook_entry(id, book, true);
    entry.insert("profile".into(), json!(catalog.profile));
    entry.insert("providers".into(), json!(settings.order));
    let phases = book
        .phases
        .iter()
        .map(|phase| phase_detail(catalog, id, phase))
        .collect();
    entry.insert("phases".into(), Value::Array(phases));
    entry.insert("source".into(), loaded.source());
    Ok(Value::Object(entry))
}
