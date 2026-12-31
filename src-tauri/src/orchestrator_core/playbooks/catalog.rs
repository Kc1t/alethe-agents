use std::collections::HashMap;

use serde::Deserialize;
use serde_json::{Map, Value};

use super::settings::Settings;
use super::{
    built_in, cond_list, owned, section, Pick, Playbook, Profile, TierTable, TierUse, BUILT_IN,
    TIERS, WORKERS,
};

#[derive(Debug)]
pub struct Catalog {
    pub(super) providers: Vec<String>,
    pub(super) known: Vec<String>,
    pub(super) models: HashMap<String, Vec<String>>,
    pub(super) tiers: TierTable,
    pub(super) quota: Map<String, Value>,
    pub(super) profile: String,
    pub(super) profiles: Vec<(String, Profile)>,
    pub(super) pick_order: Vec<Pick>,
    pub(super) playbooks: Vec<(String, Playbook)>,
    pub(super) skipped: Vec<(String, String)>,
    pub(super) problems: Vec<String>,
}

impl Catalog {
    pub(super) fn from_document(document: &Value) -> Result<Self, String> {
        let root = document
            .as_object()
            .ok_or("the playbooks document is not a mapping")?;
        let books = root
            .get("playbooks")
            .and_then(Value::as_object)
            .ok_or("the playbooks file has no playbooks mapping")?;
        let mut problems = Vec::new();
        let mut providers: Vec<String> = Vec::new();
        match root.get("providers").and_then(Value::as_array) {
            Some(listed) => {
                for id in listed.iter().filter_map(Value::as_str) {
                    if !providers.iter().any(|known| known == id) {
                        providers.push(id.to_string());
                    }
                }
            }
            None => providers = WORKERS.iter().map(|id| id.to_string()).collect(),
        }
        let adapters: Map<String, Value> = section(root, "adapters", &mut problems);
        let mut known: Vec<String> = BUILT_IN.iter().map(|entry| entry.id.to_string()).collect();
        for id in providers.iter().chain(adapters.keys()) {
            if !known.contains(id) {
                known.push(id.clone());
            }
        }
        let listed_models: Map<String, Value> = section(root, "models", &mut problems);
        let models = known
            .iter()
            .map(|id| {
                let mut list: Vec<String> = built_in(id)
                    .map(|entry| entry.models.iter().map(|model| model.to_string()).collect())
                    .unwrap_or_default();
                for entry in listed_models
                    .get(id)
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                {
                    let model = entry
                        .as_str()
                        .or_else(|| entry.get("id").and_then(Value::as_str));
                    if let Some(model) =
                        model.filter(|model| !list.iter().any(|known| known == model))
                    {
                        list.push(model.to_string());
                    }
                }
                (id.clone(), list)
            })
            .collect();
        let mut profiles = Vec::new();
        match root.get("profiles").and_then(Value::as_object) {
            Some(listed) => {
                for (id, value) in listed {
                    match Profile::deserialize(value) {
                        Ok(profile) => profiles.push((id.clone(), profile)),
                        Err(error) => problems.push(format!("profile {id} was ignored: {error}")),
                    }
                }
            }
            None => profiles.push(("base".to_string(), Profile::default())),
        }
        let profile = root
            .get("profile")
            .and_then(Value::as_str)
            .filter(|id| profiles.iter().any(|(known, _)| known == id))
            .map(ToOwned::to_owned)
            .or_else(|| profiles.first().map(|(id, _)| id.clone()))
            .unwrap_or_else(|| "base".to_string());
        let pick_order = root
            .get("pickOrder")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|item| Pick::deserialize(item).ok())
            .filter(|pick| !pick.playbook.is_empty())
            .collect();
        let mut playbooks = Vec::new();
        let mut skipped = Vec::new();
        for (id, value) in books {
            match Playbook::deserialize(value) {
                Ok(mut book) => {
                    let listed = book.phases.len();
                    for phase in &mut book.phases {
                        phase.id = phase.id.trim().to_string();
                    }
                    book.phases.retain(|phase| !phase.id.is_empty());
                    if book.phases.len() < listed {
                        problems.push(format!("playbook {id} has phases without an id"));
                    }
                    playbooks.push((id.clone(), book));
                }
                Err(error) => skipped.push((id.clone(), error.to_string())),
            }
        }
        Ok(Self {
            tiers: section(root, "tiers", &mut problems),
            quota: section(root, "quota", &mut problems),
            providers,
            known,
            models,
            profile,
            profiles,
            pick_order,
            playbooks,
            skipped,
            problems,
        })
    }

    pub(super) fn problems(&self) -> Option<String> {
        let mut all: Vec<String> = self
            .skipped
            .iter()
            .map(|(id, error)| format!("playbook {id} was skipped: {error}"))
            .collect();
        all.extend(self.problems.iter().cloned());
        (!all.is_empty()).then(|| all.join("; "))
    }

    pub(super) fn playbook(&self, id: &str) -> Result<&Playbook, String> {
        if let Some((_, book)) = self.playbooks.iter().find(|(key, _)| key == id) {
            return Ok(book);
        }
        if let Some((_, error)) = self.skipped.iter().find(|(key, _)| key == id) {
            return Err(format!("playbook {id} could not be read: {error}"));
        }
        let ids: Vec<&str> = self.playbooks.iter().map(|(key, _)| key.as_str()).collect();
        Err(format!(
            "unknown playbook {id}; playbooks: {}",
            if ids.is_empty() {
                "none".to_string()
            } else {
                ids.join(", ")
            }
        ))
    }

    pub(super) fn is_known(&self, id: &str) -> bool {
        self.known.iter().any(|known| known == id)
    }

    pub(super) fn owner(&self, model: &str) -> Option<&str> {
        self.known
            .iter()
            .find(|id| {
                self.models
                    .get(*id)
                    .is_some_and(|list| list.iter().any(|known| known == model))
            })
            .map(String::as_str)
    }

    // `<provider>-above:<n>` or `<provider>-<window>-above:<n>`; ids may contain dashes.
    pub(super) fn above(&self, token: &str) -> Option<(String, Option<String>, f64)> {
        let (head, number) = token.rsplit_once("-above:")?;
        let limit: f64 = number.parse().ok()?;
        if self.is_known(head) {
            return Some((head.to_string(), None, limit));
        }
        let id = self
            .known
            .iter()
            .filter(|id| head.len() > id.len() + 1 && head.starts_with(&format!("{id}-")))
            .max_by_key(|id| id.len())?;
        let window = &head[id.len() + 1..];
        window
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
            .then(|| (id.clone(), Some(window.to_string()), limit))
    }

    pub(super) fn is_problem(&self, cond: &Option<Value>) -> bool {
        cond_list(cond).iter().any(|token| {
            let token = token.trim();
            let bare = token.strip_prefix("not ").map_or(token, str::trim);
            matches!(bare, "budget-low" | "both-low" | "all-low")
                || bare.starts_with("spent-above:")
                || bare
                    .strip_suffix("-low")
                    .is_some_and(|id| self.is_known(id))
                || bare
                    .strip_suffix("-spare")
                    .is_some_and(|id| self.is_known(id))
                || self.above(bare).is_some()
        })
    }

    // The active profile merged as the skill's `playbook_settings` does it, without what is off.
    pub(super) fn settings<'a>(&'a self, off: &'a [String]) -> Settings<'a> {
        let profile = self
            .profiles
            .iter()
            .find(|(id, _)| *id == self.profile)
            .map(|(_, profile)| profile);
        let mut order: Vec<String> = Vec::new();
        for id in profile
            .and_then(|profile| profile.order.as_ref())
            .into_iter()
            .flatten()
            .chain(self.providers.iter())
        {
            if self.providers.contains(id) && !order.contains(id) && !off.contains(id) {
                order.push(id.clone());
            }
        }
        let mut tiers = TierTable::new();
        for tier in TIERS {
            let mut row = HashMap::new();
            for provider in &self.providers {
                let base = self.tiers.get(tier).and_then(|row| row.get(provider));
                let over = profile
                    .and_then(|profile| profile.tiers.get(tier))
                    .and_then(|row| row.get(provider));
                if base.is_none() && over.is_none() {
                    continue;
                }
                let merged = TierUse {
                    model: over
                        .and_then(|entry| owned(&entry.model))
                        .or_else(|| base.and_then(|entry| owned(&entry.model))),
                    effort: over
                        .and_then(|entry| owned(&entry.effort))
                        .or_else(|| base.and_then(|entry| owned(&entry.effort))),
                };
                row.insert(provider.clone(), merged);
            }
            tiers.insert(tier.to_string(), row);
        }
        let mut quota = self.quota.clone();
        for (key, value) in profile.map(|profile| &profile.quota).into_iter().flatten() {
            quota.insert(key.clone(), value.clone());
        }
        let text = |key: &str, fallback: &str| {
            quota
                .get(key)
                .and_then(Value::as_str)
                .filter(|value| !value.is_empty())
                .unwrap_or(fallback)
                .to_string()
        };
        Settings {
            catalog: self,
            off,
            critical: quota
                .get("criticalThreshold")
                .and_then(Value::as_f64)
                .unwrap_or(80.0),
            when_low: text("whenLow", "switch-provider"),
            when_spare: text("whenSpare", "spend-strong"),
            on_both_critical: text("onBothCritical", "ask"),
            order,
            tiers,
        }
    }
}
