use std::collections::HashMap;
use std::sync::OnceLock;

use serde_json::Value;

use super::catalog::Catalog;
use super::{
    built_in, owned, some, Phase, PhaseUse, Rule, TierTable, CUSTOM_MAIN, PRICES, WORKERS,
};

pub(super) struct Settings<'a> {
    pub(super) catalog: &'a Catalog,
    /// The providers the person turned off for planners. None of them is in `order`.
    pub(super) off: &'a [String],
    pub(super) order: Vec<String>,
    pub(super) tiers: TierTable,
    pub(super) critical: f64,
    pub(super) when_low: String,
    pub(super) when_spare: String,
    pub(super) on_both_critical: String,
}

#[derive(Clone, Debug, PartialEq)]
pub(super) struct Choice {
    pub(super) provider: String,
    pub(super) tier: String,
    pub(super) model: Option<String>,
    pub(super) effort: Option<String>,
}

impl Settings<'_> {
    fn is_off(&self, provider: &str) -> bool {
        self.off.iter().any(|id| id == provider)
    }

    pub(super) fn supports(&self, provider: &str, read_only: bool) -> bool {
        WORKERS.contains(&provider)
            && !(read_only && provider == "claude")
            && !self.is_off(provider)
    }

    pub(super) fn unsupported(&self, provider: &str) -> &'static str {
        if self.is_off(provider) {
            "the person turned it off for planners"
        } else if WORKERS.contains(&provider) {
            "a Claude worker cannot be held to read-only here"
        } else {
            "only claude and codex run as Alethe workers"
        }
    }

    pub(super) fn pin_of(&self, phase: &Phase) -> Option<String> {
        some(&phase.provider)
            .filter(|id| *id != "auto" && self.catalog.providers.iter().any(|known| known == id))
            .map(ToOwned::to_owned)
    }

    pub(super) fn next_provider(
        &self,
        from: &str,
        read_only: bool,
        low: &[String],
    ) -> Option<String> {
        let count = self.order.len();
        if count == 0 {
            return None;
        }
        let start = self
            .order
            .iter()
            .position(|id| id == from)
            .unwrap_or(count - 1);
        (1..=count)
            .map(|step| &self.order[(start + step) % count])
            .find(|id| *id != from && self.supports(id, read_only) && !low.contains(id))
            .cloned()
    }

    pub(super) fn no_worker(&self, phase_id: &str, read_only: bool) -> String {
        let listed = if self.order.is_empty() {
            "none".to_string()
        } else {
            self.order.join(", ")
        };
        let off: Vec<&str> = WORKERS.into_iter().filter(|id| self.is_off(id)).collect();
        let turned_off = if off.is_empty() {
            String::new()
        } else {
            format!("; the person turned {} off for planners", off.join(" and "))
        };
        if read_only && self.order.iter().any(|id| id == "claude") {
            format!(
                "phase {phase_id} runs read-only, which only a codex worker can be held to here, \
                 and codex is not among the playbook's providers ({listed}){turned_off}"
            )
        } else {
            format!(
                "none of the playbook's providers ({listed}) runs as an Alethe worker; Alethe runs \
                 claude and codex{turned_off}"
            )
        }
    }

    pub(super) fn base(
        &self,
        phase: &Phase,
        read_only: bool,
        fallback: Option<&str>,
        why: &mut Vec<String>,
    ) -> Choice {
        let unpinned = || fallback.unwrap_or("codex").to_string();
        let provider = match self.pin_of(phase) {
            Some(pinned) if self.supports(&pinned, read_only) => pinned,
            Some(pinned) => match self.next_provider(&pinned, read_only, &[]) {
                Some(next) => {
                    why.push(format!(
                        "{next} runs it: the phase pins {pinned}, but {}",
                        self.unsupported(&pinned)
                    ));
                    next
                }
                None => unpinned(),
            },
            None => match self
                .order
                .iter()
                .position(|id| self.supports(id, read_only))
            {
                Some(index) => {
                    let skipped = &self.order[..index];
                    if !skipped.is_empty() {
                        let mut reasons: Vec<&str> = Vec::new();
                        for id in skipped {
                            if !reasons.contains(&self.unsupported(id)) {
                                reasons.push(self.unsupported(id));
                            }
                        }
                        why.push(format!(
                            "{} runs it: {} {} first in the order, but {}",
                            self.order[index],
                            skipped.join(" and "),
                            if skipped.len() == 1 { "comes" } else { "come" },
                            reasons.join(", and ")
                        ));
                    }
                    self.order[index].clone()
                }
                None => unpinned(),
            },
        };
        let tier = phase.tier().to_string();
        let model = owned(&phase.model);
        let keep = model.as_deref().is_some_and(|model| {
            self.catalog
                .owner(model)
                .is_none_or(|owner| owner == provider)
        });
        if let Some(model) = model.as_deref().filter(|_| !keep) {
            why.push(format!(
                "the phase's model {model} belongs to another provider, so {provider} runs its own \
                 {tier} model"
            ));
        }
        Choice {
            provider,
            tier,
            model: model.filter(|_| keep),
            effort: owned(&phase.effort),
        }
    }

    pub(super) fn rule_fits(&self, rule: &Rule, provider: &str) -> bool {
        match some(&rule.choose.model) {
            None => true,
            Some(model) => {
                some(&rule.choose.provider).is_some()
                    || self
                        .catalog
                        .owner(model)
                        .is_none_or(|owner| owner == provider)
            }
        }
    }

    pub(super) fn finalize(&self, choice: &Choice) -> (Option<String>, Option<String>) {
        let defaults = self
            .tiers
            .get(&choice.tier)
            .and_then(|row| row.get(&choice.provider));
        let model = choice
            .model
            .clone()
            .or_else(|| defaults.and_then(|entry| owned(&entry.model)));
        let effort = built_in(&choice.provider)
            .is_some_and(|entry| entry.effort)
            .then(|| {
                choice
                    .effort
                    .clone()
                    .or_else(|| defaults.and_then(|entry| owned(&entry.effort)))
            })
            .flatten();
        (model, effort)
    }
}

pub(super) fn apply_use(base: &Choice, choose: &PhaseUse) -> Choice {
    let mut next = base.clone();
    if let Some(tier) = some(&choose.tier) {
        next.tier = tier.to_string();
        next.model = None;
        next.effort = None;
    }
    if let Some(provider) = some(&choose.provider).filter(|id| *id != next.provider) {
        next.provider = provider.to_string();
        next.model = None;
    }
    if let Some(model) = some(&choose.model) {
        next.model = Some(model.to_string());
    }
    if let Some(effort) = some(&choose.effort) {
        next.effort = Some(effort.to_string());
    }
    next
}

pub(super) fn main_load(provider: &str, snapshot: &Value) -> Option<f64> {
    if snapshot.get("rateLimited").and_then(Value::as_bool) == Some(true) {
        return Some(100.0);
    }
    let windows = snapshot.get("windows");
    built_in(provider)
        .map_or(CUSTOM_MAIN, |entry| entry.main)
        .iter()
        .filter_map(|window| {
            windows
                .and_then(|windows| windows.get(*window))
                .and_then(Value::as_f64)
        })
        .reduce(f64::max)
        .or_else(|| snapshot.get("used").and_then(Value::as_f64))
}

pub(super) fn input_price(provider: &str, model: &str) -> Option<f64> {
    static TABLE: OnceLock<HashMap<String, f64>> = OnceLock::new();
    TABLE
        .get_or_init(|| {
            let table: Value = serde_json::from_str(PRICES).unwrap_or(Value::Null);
            table
                .get("models")
                .and_then(Value::as_object)
                .into_iter()
                .flatten()
                .filter(|(_, entry)| entry.get("output").and_then(Value::as_f64).is_some())
                .filter_map(|(key, entry)| Some((key.clone(), entry.get("input")?.as_f64()?)))
                .collect()
        })
        .get(&format!("{provider}/{model}"))
        .copied()
}
