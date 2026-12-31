//! What Alethe tells the agents that orchestrate about Freeway: what OpenCode works on, which model
//! each combo is on and what is paused.

use std::collections::HashMap;

use serde_json::{json, Value};

use super::*;
use crate::orchestrator_core::FreeModels;

/// A combo can have hundreds of models, and an agent pays for all it reads.
const MODELS_SHOWN: usize = 12;
const MINUTE_MS: f64 = 60_000.0;
const NO_TOOLS: &str = "noTools";

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Reported {
    /// The model the panel leads to, and what OpenCode really starts on.
    current: Option<String>,
    effective: Option<String>,
    models: Vec<Named>,
    no_tools: Vec<Named>,
    combos: HashMap<String, Option<String>>,
    spent: HashMap<String, Pause>,
    last_switch: Option<Switch>,
}

#[derive(Deserialize)]
struct Named {
    #[serde(rename = "ref")]
    reference: String,
    name: String,
}

#[derive(Deserialize)]
struct Pause {
    until: f64,
    reason: String,
}

#[derive(Deserialize)]
struct Switch {
    from: String,
    to: String,
    reason: String,
    at: f64,
}

impl Reported {
    fn name<'a>(&'a self, reference: &'a str) -> &'a str {
        let mut named = self.models.iter().chain(&self.no_tools);
        named
            .find(|model| model.reference == reference)
            .map_or(reference, |model| &model.name)
    }

    fn pause(&self, reference: &str, now: f64) -> Option<&Pause> {
        self.spent.get(reference).filter(|pause| pause.until > now)
    }

    fn is_ready(&self, reference: &str, now: f64) -> bool {
        self.models.iter().any(|model| model.reference == reference)
            && self.pause(reference, now).is_none()
    }

    fn model(&self, reference: &str, now: f64) -> Value {
        let mut model = json!({ "model": reference, "name": self.name(reference) });
        if let Some(pause) = self.pause(reference, now) {
            model["paused"] = json!(pause.reason);
            model["backInMinutes"] = json!(((pause.until - now) / MINUTE_MS).ceil() as u64);
        } else if self
            .no_tools
            .iter()
            .any(|entry| entry.reference == reference)
        {
            model["skipped"] = json!(NO_TOOLS);
        } else if !self.is_ready(reference, now) {
            // Its provider has no key yet, or no longer offers it for free.
            model["skipped"] = json!("unavailable");
        }
        model
    }
}

fn combo_model(id: &str) -> String {
    format!("freeway/{id}")
}

fn describe(status: &FreewayStatus, now: f64) -> FreeModels {
    let report = status.state.clone();
    let has_report = report.is_some();
    let reported: Reported = report
        .and_then(|state| serde_json::from_value(state).ok())
        .unwrap_or_default();
    let combo = |combo: &FreewayCombo| {
        let ready = combo
            .order
            .iter()
            .find(|entry| reported.is_ready(entry, now));
        let started = reported.combos.get(&combo.id).and_then(Option::as_ref);
        let mut shown = json!({
            "model": combo_model(&combo.id),
            "name": combo.name,
            "now": ready.or(started).map(|reference| reported.name(reference)),
        });
        if let Some(wait) = combo.wait {
            shown["waitSeconds"] = json!(wait);
        }
        // The others are one call away once they are in use.
        if status.active.as_ref() == Some(&combo.id) {
            let models = combo.order.iter().take(MODELS_SHOWN);
            shown["models"] = models
                .map(|entry| match has_report {
                    true => reported.model(entry, now),
                    false => json!({ "model": entry }),
                })
                .collect();
            if combo.order.len() > MODELS_SHOWN {
                shown["moreModels"] = json!(combo.order.len() - MODELS_SHOWN);
            }
        }
        shown
    };

    let active = status.active.as_deref().map(combo_model);
    let picked = status.model.clone().or_else(|| active.clone());
    // A model the person named in their own opencode.json goes before what the panel has.
    let own = reported
        .effective
        .clone()
        .filter(|_| reported.effective != reported.current);
    let default_model = own.or(picked);
    let mut shown = json!({
        "freeway": "on",
        "inUse": default_model,
        "combos": status.combos.iter().map(combo).collect::<Vec<_>>(),
    });
    if status.model.is_some() {
        shown["whenItFails"] = json!(active);
    }
    if let Some(switch) = &reported.last_switch {
        shown["lastSwitch"] = json!({
            "from": reported.name(&switch.from),
            "to": reported.name(&switch.to),
            "reason": switch.reason,
            "minutesAgo": ((now - switch.at) / MINUTE_MS) as u64,
        });
    }

    let paused = reported.spent.iter();
    let without_tools = paused
        .filter(|(_, pause)| pause.until > now && pause.reason == NO_TOOLS)
        .map(|(reference, _)| reference)
        .chain(reported.no_tools.iter().map(|model| &model.reference));
    FreeModels {
        status: shown,
        default_model,
        combos: status
            .combos
            .iter()
            .map(|combo| combo_model(&combo.id))
            .collect(),
        without_tools: without_tools.cloned().collect(),
    }
}

fn now_ms() -> f64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0.0, |since| since.as_secs_f64() * 1000.0)
}

/// Read from disk each time, like the panel does. A file that cannot be read counts as off.
pub(crate) fn free_models() -> FreeModels {
    let in_use = plugin_path().and_then(|path| in_use_at(&path));
    match in_use.ok().flatten() {
        Some(status) => describe(&status, now_ms()),
        None => FreeModels {
            status: json!({ "freeway": "off" }),
            ..FreeModels::default()
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: f64 = 1_000_000.0;

    fn status(state: Option<Value>) -> FreewayStatus {
        let combo = |id: &str, order: &[&str], wait| FreewayCombo {
            id: id.into(),
            name: id.to_uppercase(),
            order: order.iter().map(|entry| entry.to_string()).collect(),
            strict: true,
            wait,
        };
        FreewayStatus {
            enabled: true,
            opencode: OpencodeSupport::Ready,
            opencode_version: None,
            model: None,
            combos: vec![
                combo(
                    "work",
                    &["n/kimi", "n/talker", "n/nemo", "n/lost"],
                    Some(30),
                ),
                combo("fast", &["o/hy4"], None),
            ],
            active: Some("work".into()),
            state,
        }
    }

    fn state() -> Value {
        json!({
            "current": "n/nemo",
            "effective": "n/nemo",
            "models": [
                { "ref": "n/kimi", "name": "Kimi" },
                { "ref": "n/nemo", "name": "Nemotron" },
                { "ref": "o/hy4", "name": "Hy4" },
            ],
            "noTools": [{ "ref": "n/talker", "name": "Talker" }],
            "combos": { "work": "n/nemo", "fast": "o/hy4" },
            "spent": {
                "n/kimi": { "until": NOW + 61_000.5, "reason": "failing" },
                "n/wrote": { "until": NOW + 1.0, "reason": "noTools" },
                "o/hy4": { "until": NOW - 1.0, "reason": "quota" },
            },
            "lastSwitch": { "from": "n/kimi", "to": "n/nemo", "reason": "failing", "at": NOW - 130_000.0 },
        })
    }

    #[test]
    fn a_planner_sees_the_combo_in_use_and_what_happened_to_each_model() {
        let models = describe(&status(Some(state())), NOW);
        assert_eq!(models.default_model.as_deref(), Some("freeway/work"));
        assert_eq!(models.combos, ["freeway/work", "freeway/fast"]);
        assert_eq!(
            models.status,
            json!({
                "freeway": "on",
                "inUse": "freeway/work",
                "combos": [
                    {
                        "model": "freeway/work",
                        "name": "WORK",
                        "now": "Nemotron",
                        "waitSeconds": 30,
                        "models": [
                            { "model": "n/kimi", "name": "Kimi", "paused": "failing", "backInMinutes": 2 },
                            { "model": "n/talker", "name": "Talker", "skipped": "noTools" },
                            { "model": "n/nemo", "name": "Nemotron" },
                            { "model": "n/lost", "name": "n/lost", "skipped": "unavailable" },
                        ],
                    },
                    { "model": "freeway/fast", "name": "FAST", "now": "Hy4" },
                ],
                "lastSwitch": { "from": "Kimi", "to": "Nemotron", "reason": "failing", "minutesAgo": 2 },
            })
        );
        let mut without_tools = models.without_tools;
        without_tools.sort();
        assert_eq!(without_tools, ["n/talker", "n/wrote"]);
    }

    #[test]
    fn a_combo_is_back_on_its_first_model_when_the_pause_ends() {
        let models = describe(&status(Some(state())), NOW + 120_000.0);
        assert_eq!(models.status["combos"][0]["now"], "Kimi");
    }

    #[test]
    fn a_single_model_goes_first_and_the_combo_after_it() {
        let mut picked = status(Some(state()));
        picked.model = Some("o/hy4".into());
        let models = describe(&picked, NOW);
        assert_eq!(models.default_model.as_deref(), Some("o/hy4"));
        assert_eq!(models.status["whenItFails"], "freeway/work");
    }

    #[test]
    fn the_model_of_the_persons_own_settings_wins() {
        let mut state = state();
        state["effective"] = json!("anthropic/opus");
        let models = describe(&status(Some(state)), NOW);
        assert_eq!(models.default_model.as_deref(), Some("anthropic/opus"));
        assert_eq!(models.status["inUse"], "anthropic/opus");
    }

    #[test]
    fn before_opencode_ran_once_nothing_is_said_about_the_models() {
        let models = describe(&status(None), NOW);
        assert_eq!(models.default_model.as_deref(), Some("freeway/work"));
        let combo = &models.status["combos"][0];
        assert_eq!(combo["now"], Value::Null);
        assert_eq!(combo["models"][0], json!({ "model": "n/kimi" }));
    }
}
