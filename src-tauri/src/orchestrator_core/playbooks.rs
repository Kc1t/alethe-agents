use std::collections::HashMap;
use std::sync::{Arc, OnceLock};

use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::{json, Map, Value};

const TIERS: [&str; 3] = ["cheap", "standard", "strong"];
const WORKERS: [&str; 2] = ["claude", "codex"];
const EFFORT_CLASSES: [&str; 3] = ["light", "standard", "deep"];
const OUTCOMES: [&str; 7] = [
    "checks-failed",
    "checks-failed-twice",
    "report-weak",
    "conflict",
    "stuck",
    "no-pass",
    "findings-left",
];
const CUSTOM_MAIN: &[&str] = &["credits"];
const PRICES: &str = include_str!("../../assets/skills/alethe/prices.json");

struct BuiltIn {
    id: &'static str,
    effort: bool,
    main: &'static [&'static str],
    models: &'static [&'static str],
}

// Mirrors BUILT_IN_PROVIDERS in src/lib/playbooks/catalog.ts, order included.
static BUILT_IN: [BuiltIn; 7] = [
    BuiltIn {
        id: "claude",
        effort: true,
        main: &["5h", "week"],
        models: &["haiku", "sonnet", "opus"],
    },
    BuiltIn {
        id: "codex",
        effort: true,
        main: &["5h", "week"],
        models: &[],
    },
    BuiltIn {
        id: "agy",
        effort: true,
        main: &["gemini", "claude"],
        models: &[],
    },
    BuiltIn {
        id: "kimi",
        effort: false,
        main: &["5h", "week"],
        models: &[],
    },
    BuiltIn {
        id: "kiro",
        effort: true,
        main: &["credits"],
        models: &[],
    },
    BuiltIn {
        id: "copilot",
        effort: false,
        main: &["premium"],
        models: &[],
    },
    BuiltIn {
        id: "gemini",
        effort: false,
        main: &["day"],
        models: &[],
    },
];

fn built_in(id: &str) -> Option<&'static BuiltIn> {
    BUILT_IN.iter().find(|entry| entry.id == id)
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
struct TierUse {
    model: Option<String>,
    effort: Option<String>,
}

type TierTable = HashMap<String, HashMap<String, TierUse>>;

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
struct Profile {
    order: Option<Vec<String>>,
    quota: Map<String, Value>,
    tiers: TierTable,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
struct Pick {
    when: String,
    playbook: String,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
struct PhaseUse {
    tier: Option<String>,
    provider: Option<String>,
    model: Option<String>,
    effort: Option<String>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
struct Rule {
    #[serde(rename = "if")]
    when: Option<Value>,
    #[serde(rename = "use")]
    choose: PhaseUse,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Phase {
    id: String,
    role: Option<String>,
    who: Option<String>,
    tier: Option<String>,
    provider: Option<String>,
    model: Option<String>,
    effort: Option<String>,
    read_only: bool,
    workers: Option<u64>,
    isolate: bool,
    runner: Option<String>,
    with: Option<String>,
    after: Option<String>,
    #[serde(rename = "if")]
    when: Option<Value>,
    then: Option<String>,
    does: Option<String>,
    returns: Option<String>,
    limit: Option<Value>,
    gate: Option<String>,
    rules: Vec<Rule>,
}

impl Phase {
    fn lead(&self) -> bool {
        some(&self.who) == Some("lead")
    }

    fn tier(&self) -> &str {
        some(&self.tier).unwrap_or("standard")
    }
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Playbook {
    name: Option<String>,
    goal: Option<String>,
    pick_when: Option<String>,
    saves: Option<String>,
    avoid_when: Option<String>,
    next: Option<String>,
    phases: Vec<Phase>,
}

fn some(value: &Option<String>) -> Option<&str> {
    value
        .as_deref()
        .map(str::trim)
        .filter(|text| !text.is_empty())
}

fn owned(value: &Option<String>) -> Option<String> {
    some(value).map(ToOwned::to_owned)
}

fn cond_list(cond: &Option<Value>) -> Vec<String> {
    match cond {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::String(token)) => vec![token.clone()],
        Some(Value::Array(tokens)) => tokens
            .iter()
            .map(|token| {
                token
                    .as_str()
                    .map_or_else(|| token.to_string(), ToOwned::to_owned)
            })
            .collect(),
        Some(other) => vec![other.to_string()],
    }
}

fn section<T: DeserializeOwned + Default>(
    root: &Map<String, Value>,
    key: &str,
    problems: &mut Vec<String>,
) -> T {
    match root.get(key) {
        None | Some(Value::Null) => T::default(),
        Some(value) => T::deserialize(value).unwrap_or_else(|error| {
            problems.push(format!("{key} was ignored: {error}"));
            T::default()
        }),
    }
}

#[derive(Debug)]
pub struct Catalog {
    providers: Vec<String>,
    known: Vec<String>,
    models: HashMap<String, Vec<String>>,
    tiers: TierTable,
    quota: Map<String, Value>,
    profile: String,
    profiles: Vec<(String, Profile)>,
    pick_order: Vec<Pick>,
    playbooks: Vec<(String, Playbook)>,
    skipped: Vec<(String, String)>,
    problems: Vec<String>,
}

impl Catalog {
    fn from_document(document: &Value) -> Result<Self, String> {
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

    fn problems(&self) -> Option<String> {
        let mut all: Vec<String> = self
            .skipped
            .iter()
            .map(|(id, error)| format!("playbook {id} was skipped: {error}"))
            .collect();
        all.extend(self.problems.iter().cloned());
        (!all.is_empty()).then(|| all.join("; "))
    }

    fn playbook(&self, id: &str) -> Result<&Playbook, String> {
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

    fn is_known(&self, id: &str) -> bool {
        self.known.iter().any(|known| known == id)
    }

    fn owner(&self, model: &str) -> Option<&str> {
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
    fn above(&self, token: &str) -> Option<(String, Option<String>, f64)> {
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

    fn is_problem(&self, cond: &Option<Value>) -> bool {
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

    // The active profile merged as the skill's `playbook_settings` does it.
    fn settings(&self) -> Settings<'_> {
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
            if self.providers.contains(id) && !order.contains(id) {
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

#[derive(Clone, Default)]
pub struct Loaded {
    catalog: Option<Arc<Catalog>>,
    loaded_at: Option<u64>,
    error: Option<String>,
}

impl Loaded {
    pub fn from_document(document: &Value, now_ms: u64) -> Self {
        let (catalog, error) = match document {
            Value::Null => (
                None,
                Some(
                    "the playbooks file could not be parsed; fix it in Preferences > Playbooks"
                        .to_string(),
                ),
            ),
            document => match Catalog::from_document(document) {
                Ok(catalog) => {
                    let error = catalog.problems();
                    (Some(Arc::new(catalog)), error)
                }
                Err(error) => (None, Some(error)),
            },
        };
        Self {
            catalog,
            loaded_at: Some(now_ms),
            error,
        }
    }

    fn catalog(&self) -> Result<&Catalog, String> {
        self.catalog.as_deref().ok_or_else(|| {
            format!(
                "playbooks are still loading or the playbooks file has errors: {}",
                self.error
                    .as_deref()
                    .unwrap_or("the Alethe app has not sent them yet")
            )
        })
    }

    fn source(&self) -> Value {
        json!({ "loadedAt": self.loaded_at, "error": self.error })
    }
}

struct Settings<'a> {
    catalog: &'a Catalog,
    order: Vec<String>,
    tiers: TierTable,
    critical: f64,
    when_low: String,
    when_spare: String,
    on_both_critical: String,
}

#[derive(Clone, Debug, PartialEq)]
struct Choice {
    provider: String,
    tier: String,
    model: Option<String>,
    effort: Option<String>,
}

fn unsupported(provider: &str) -> &'static str {
    if WORKERS.contains(&provider) {
        "a Claude worker cannot be held to read-only here"
    } else {
        "only claude and codex run as Alethe workers"
    }
}

impl Settings<'_> {
    fn supports(&self, provider: &str, read_only: bool) -> bool {
        WORKERS.contains(&provider) && !(read_only && provider == "claude")
    }

    fn pin_of(&self, phase: &Phase) -> Option<String> {
        some(&phase.provider)
            .filter(|id| *id != "auto" && self.catalog.providers.iter().any(|known| known == id))
            .map(ToOwned::to_owned)
    }

    fn next_provider(&self, from: &str, read_only: bool, low: &[String]) -> Option<String> {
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

    fn no_worker(&self, phase_id: &str, read_only: bool) -> String {
        let listed = if self.order.is_empty() {
            "none".to_string()
        } else {
            self.order.join(", ")
        };
        if read_only && self.order.iter().any(|id| id == "claude") {
            format!(
                "phase {phase_id} runs read-only, which only a codex worker can be held to here, \
                 and codex is not among the playbook's providers ({listed})"
            )
        } else {
            format!(
                "none of the playbook's providers ({listed}) runs as an Alethe worker; Alethe runs \
                 claude and codex"
            )
        }
    }

    fn base(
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
                        unsupported(&pinned)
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
                            if !reasons.contains(&unsupported(id)) {
                                reasons.push(unsupported(id));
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

    fn rule_fits(&self, rule: &Rule, provider: &str) -> bool {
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

    fn finalize(&self, choice: &Choice) -> (Option<String>, Option<String>) {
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

fn apply_use(base: &Choice, choose: &PhaseUse) -> Choice {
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

fn main_load(provider: &str, snapshot: &Value) -> Option<f64> {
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

fn input_price(provider: &str, model: &str) -> Option<f64> {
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

#[derive(Clone, Debug, Default)]
pub struct Explicit {
    pub agent: Option<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub read_only: Option<bool>,
    pub isolate: Option<bool>,
}

#[derive(Clone, Debug, Default)]
pub struct Context {
    pub kind: Option<String>,
    pub effort_class: Option<String>,
    pub fitness: HashMap<String, Value>,
    pub facts: Vec<String>,
    pub spent_usd: f64,
    pub explicit: Explicit,
}

struct Judge<'a> {
    settings: &'a Settings<'a>,
    ctx: &'a Context,
    assumed: Vec<String>,
}

impl Judge<'_> {
    fn fact(&self, token: &str) -> Option<bool> {
        let facts = &self.ctx.facts;
        if facts.iter().any(|fact| fact == token) {
            Some(true)
        } else if facts
            .iter()
            .any(|fact| fact.strip_prefix("not ").map(str::trim) == Some(token))
        {
            Some(false)
        } else {
            None
        }
    }

    fn assume(&mut self, note: String) {
        if !self.assumed.contains(&note) {
            self.assumed.push(note);
        }
    }

    fn cond(&mut self, cond: &Option<Value>, subject: &Choice) -> bool {
        cond_list(cond)
            .iter()
            .all(|token| self.token(token, subject))
    }

    fn token(&mut self, token: &str, subject: &Choice) -> bool {
        let token = token.trim().to_ascii_lowercase();
        let (negated, bare) = match token.strip_prefix("not ") {
            Some(rest) => (true, rest.trim()),
            None => (false, token.as_str()),
        };
        let value = match self.fact(bare) {
            Some(value) => value,
            None => self.judge(bare, subject),
        };
        value != negated
    }

    fn low_reason(&self, provider: &str) -> Option<String> {
        match self.fact(&format!("{provider}-low")) {
            Some(true) => return Some(format!("{provider}-low holds")),
            Some(false) => return None,
            None => {}
        }
        if self.fact("all-low") == Some(true) || self.fact("both-low") == Some(true) {
            return Some(format!("all-low holds for {provider}"));
        }
        let snapshot = self.ctx.fitness.get(provider)?;
        if snapshot.get("rateLimited").and_then(Value::as_bool) == Some(true) {
            return Some(format!("{provider} is rate-limited"));
        }
        let load = main_load(provider, snapshot)?;
        (load >= self.settings.critical).then(|| {
            format!(
                "{provider} is at {load:.0}% of its quota, past the playbook's {:.0}%",
                self.settings.critical
            )
        })
    }

    fn judge(&mut self, token: &str, subject: &Choice) -> bool {
        if token == "checks-failed" {
            return self.fact("checks-failed-twice") == Some(true);
        }
        if matches!(token, "narrow" | "risky" | "budget-low") || OUTCOMES.contains(&token) {
            return false;
        }
        if let Some(kind) = token.strip_prefix("kind:") {
            return match self.ctx.kind.as_deref() {
                Some(given) => given == kind,
                None => {
                    self.assume(format!("no kind was given, so {token} counts as false"));
                    false
                }
            };
        }
        if EFFORT_CLASSES.contains(&token) {
            return match self.ctx.effort_class.as_deref() {
                Some(given) => given == token,
                None => {
                    self.assume(format!(
                        "no effortClass was given, so {token} counts as false"
                    ));
                    false
                }
            };
        }
        if token == "all-low" || token == "both-low" {
            return self
                .settings
                .order
                .iter()
                .all(|id| self.low_reason(id).is_some());
        }
        let catalog = self.settings.catalog;
        if let Some(provider) = token.strip_suffix("-low").filter(|id| catalog.is_known(id)) {
            if self.low_reason(provider).is_some() {
                return true;
            }
            if !self.ctx.fitness.contains_key(provider) {
                self.assume(format!(
                    "there is no quota reading for {provider}, so {token} counts as false"
                ));
            }
            return false;
        }
        if token
            .strip_suffix("-spare")
            .is_some_and(|id| catalog.is_known(id))
        {
            self.assume(format!(
                "spare quota is not read here, so {token} counts as false unless you pass it in facts"
            ));
            return false;
        }
        if let Some(limit) = token
            .strip_prefix("price-above:")
            .and_then(|number| number.parse::<f64>().ok())
        {
            let price = subject
                .model
                .as_deref()
                .and_then(|model| input_price(&subject.provider, model));
            if let Some(price) = price {
                return price > limit;
            }
            let model = match subject.model.as_deref() {
                Some(model) => format!("{} {model}", subject.provider),
                None => format!("{}'s default model", subject.provider),
            };
            self.assume(format!(
                "{model} has no listed price, so {token} counts as false"
            ));
            return false;
        }
        if let Some(limit) = token
            .strip_prefix("spent-above:")
            .and_then(|number| number.parse::<f64>().ok())
        {
            return self.ctx.spent_usd > limit;
        }
        if let Some((provider, window, limit)) = catalog.above(token) {
            let Some(snapshot) = self.ctx.fitness.get(&provider) else {
                self.assume(format!(
                    "there is no quota reading for {provider}, so {token} counts as false"
                ));
                return false;
            };
            let used = match window.as_deref() {
                None => main_load(&provider, snapshot),
                Some(window) => snapshot
                    .get("windows")
                    .and_then(|windows| windows.get(window))
                    .and_then(Value::as_f64),
            };
            if let Some(used) = used {
                return used >= limit;
            }
            self.assume(format!(
                "{provider} reports no {} window, so {token} counts as false",
                window.as_deref().unwrap_or("main")
            ));
            return false;
        }
        self.assume(format!("unknown condition {token} counts as false"));
        false
    }
}

#[derive(Clone, Debug)]
pub struct PhaseResolution {
    pub playbook: String,
    pub name: Option<String>,
    pub phase: String,
    pub profile: String,
    pub agent: String,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub read_only: bool,
    pub isolate: bool,
    pub workers: Option<u8>,
    pub runner: Option<String>,
    pub tier: String,
    pub role: Option<String>,
    pub why: Vec<String>,
    pub assumed: Vec<String>,
}

fn cond_text(cond: &Option<Value>) -> String {
    cond_list(cond).join(" and ")
}

fn use_entries(choose: &PhaseUse) -> [(&'static str, &Option<String>); 4] {
    [
        ("tier", &choose.tier),
        ("provider", &choose.provider),
        ("model", &choose.model),
        ("effort", &choose.effort),
    ]
}

fn use_text(choose: &PhaseUse) -> String {
    use_entries(choose)
        .iter()
        .filter_map(|(label, value)| some(value).map(|value| format!("{label} {value}")))
        .collect::<Vec<_>>()
        .join(", ")
}

fn phase_names(book: &Playbook) -> String {
    book.phases
        .iter()
        .map(|phase| {
            if phase.lead() {
                format!("{} (lead)", phase.id)
            } else {
                phase.id.clone()
            }
        })
        .collect::<Vec<_>>()
        .join(", ")
}

// Ports `resolvePhase` from src/lib/playbooks/state.ts onto the workers the core can run.
pub fn resolve_phase(
    catalog: &Catalog,
    playbook_id: &str,
    phase_id: &str,
    ctx: &Context,
) -> Result<PhaseResolution, String> {
    let book = catalog.playbook(playbook_id)?;
    let phase = book
        .phases
        .iter()
        .find(|phase| phase.id == phase_id)
        .ok_or_else(|| {
            format!(
                "playbook {playbook_id} has no phase {phase_id}; its phases: {}",
                phase_names(book)
            )
        })?;
    if phase.lead() {
        return Err(format!(
            "phase {phase_id} is the lead's own step: do it yourself"
        ));
    }
    let settings = catalog.settings();
    let explicit = &ctx.explicit;
    let mut why = Vec::new();
    let mut read_only = phase.read_only;
    if let Some(wanted) = explicit.read_only.filter(|wanted| *wanted != read_only) {
        why.push(format!(
            "readOnly {wanted} overrides the phase's readOnly {read_only}"
        ));
        read_only = wanted;
    }
    let explicit_agent = some(&explicit.agent);
    if explicit_agent.is_none()
        && !settings
            .order
            .iter()
            .any(|id| settings.supports(id, read_only))
    {
        return Err(settings.no_worker(phase_id, read_only));
    }
    let mut judge = Judge {
        settings: &settings,
        ctx,
        assumed: Vec::new(),
    };
    let base = settings.base(phase, read_only, explicit_agent, &mut why);
    let (model, effort) = settings.finalize(&base);
    let subject = Choice {
        model,
        effort,
        ..base.clone()
    };

    let mut picked = base.clone();
    let mut chosen: Option<(usize, &Rule)> = None;
    for (index, rule) in phase.rules.iter().enumerate() {
        if settings.rule_fits(rule, &base.provider) && judge.cond(&rule.when, &subject) {
            picked = apply_use(&base, &rule.choose);
            why.push(format!(
                "rule {} ({}) applies: {}",
                index + 1,
                cond_text(&rule.when),
                use_text(&rule.choose)
            ));
            chosen = Some((index, rule));
            break;
        }
    }
    if chosen.is_some() && !settings.supports(&picked.provider, read_only) {
        if let Some(next) = settings.next_provider(&picked.provider, read_only, &[]) {
            why.push(format!(
                "{next} runs it: the rule asks for {}, but {}",
                picked.provider,
                unsupported(&picked.provider)
            ));
            picked.provider = next;
            picked.model = None;
        }
    }

    let low: Vec<String> = settings
        .order
        .iter()
        .filter(|id| judge.low_reason(id).is_some())
        .cloned()
        .collect();
    let mut stuck = false;
    if let Some(reason) = judge.low_reason(&picked.provider) {
        stuck = true;
        if let Some((index, _)) = chosen.filter(|(_, rule)| some(&rule.choose.provider).is_some()) {
            why.push(format!(
                "{reason}, but rule {} pins {}",
                index + 1,
                picked.provider
            ));
        } else if settings.when_low != "switch-provider" {
            why.push(format!(
                "{reason}; quota.whenLow is {}, so it stays there",
                settings.when_low
            ));
        } else if let Some(next) = settings.next_provider(&picked.provider, read_only, &low) {
            why.push(format!("{reason}, so {next} runs it"));
            picked.provider = next;
            picked.model = None;
            stuck = false;
        } else {
            why.push(format!(
                "{reason}, and no other provider can run this phase; quota.onBothCritical is {}",
                settings.on_both_critical
            ));
        }
    }

    let pinned = chosen
        .and_then(|(_, rule)| owned(&rule.choose.provider))
        .or_else(|| settings.pin_of(phase));
    let spare_to = settings
        .order
        .iter()
        .find(|id| {
            judge.fact(&format!("{id}-spare")) == Some(true)
                && !low.contains(*id)
                && settings.supports(id, read_only)
                && pinned.as_ref().is_none_or(|_| picked.provider == **id)
        })
        .cloned();
    let problem = chosen.is_some_and(|(_, rule)| catalog.is_problem(&rule.when));
    let spend = !stuck
        && settings.when_spare != "ignore"
        && judge.fact("budget-low") != Some(true)
        && !problem;
    if let Some(spare_to) = spare_to.filter(|_| spend) {
        let strong = settings.when_spare == "spend-strong";
        let next = if strong {
            Choice {
                provider: spare_to.clone(),
                tier: "strong".to_string(),
                model: None,
                effort: None,
            }
        } else {
            Choice {
                model: picked.model.clone().filter(|_| picked.provider == spare_to),
                provider: spare_to.clone(),
                ..picked.clone()
            }
        };
        if next.provider != picked.provider || next.tier != picked.tier {
            why.push(if strong {
                format!("{spare_to}-spare holds, so its spare quota runs the strong tier")
            } else {
                format!("{spare_to}-spare holds, so {spare_to} runs it")
            });
            picked = next;
        }
    }

    if let Some(agent) = explicit_agent.filter(|agent| *agent != picked.provider) {
        why.push(format!(
            "agent {agent} overrides the phase's {}",
            picked.provider
        ));
        picked.provider = agent.to_string();
        picked.model = None;
    }
    if read_only && picked.provider == "claude" {
        return Err(format!(
            "phase {phase_id} runs read-only, and a Claude worker cannot be held to read-only \
             here: leave agent out to run it on codex, or pass readOnly false"
        ));
    }
    let (mut model, mut effort) = settings.finalize(&picked);
    if let Some(wanted) = some(&explicit.model) {
        if model.as_deref() != Some(wanted) {
            why.push(format!(
                "model {wanted} overrides {}",
                model.as_deref().unwrap_or("the CLI's default")
            ));
        }
        model = Some(wanted.to_string());
    }
    if let Some(wanted) = some(&explicit.effort) {
        if effort.as_deref() != Some(wanted) {
            why.push(format!(
                "effort {wanted} overrides {}",
                effort.as_deref().unwrap_or("the CLI's default")
            ));
        }
        effort = Some(wanted.to_string());
    }
    let mut isolate = phase.isolate;
    if let Some(wanted) = explicit.isolate.filter(|wanted| *wanted != isolate) {
        why.push(format!(
            "isolate {wanted} overrides the phase's isolate {isolate}"
        ));
        isolate = wanted;
    }
    Ok(PhaseResolution {
        playbook: playbook_id.to_string(),
        name: owned(&book.name),
        phase: phase.id.clone(),
        profile: catalog.profile.clone(),
        agent: picked.provider,
        model,
        effort,
        read_only,
        isolate,
        workers: phase.workers.map(|count| count.clamp(1, 16) as u8),
        runner: owned(&phase.runner),
        tier: picked.tier,
        role: owned(&phase.role),
        why,
        assumed: judge.assumed,
    })
}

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

#[cfg(test)]
mod tests {
    use super::super::{call_tool, guard, restart_job, Core, Job};
    use super::*;

    fn document() -> Value {
        json!({
            "providers": ["claude", "codex"],
            "tiers": {
                "cheap": { "claude": { "model": "haiku", "effort": "low" }, "codex": { "effort": "low" } },
                "standard": {
                    "claude": { "model": "sonnet", "effort": "medium" },
                    "codex": { "model": "gpt-5.5", "effort": "medium" }
                },
                "strong": { "claude": { "model": "opus", "effort": "high" }, "codex": { "effort": "high" } }
            },
            "quota": { "criticalThreshold": 80 },
            "profile": "base",
            "profiles": {
                "base": { "name": "Base" },
                "savings": {
                    "order": ["codex"],
                    "quota": { "criticalThreshold": 60 },
                    "tiers": { "standard": { "claude": { "effort": "high" } } }
                }
            },
            "pickOrder": [{ "when": "Unfamiliar code", "playbook": "scout" }],
            "playbooks": {
                "scout": {
                    "name": "Scout, then build",
                    "goal": "Map the code cheaply, then write the change.",
                    "phases": [
                        { "id": "brief", "role": "planner", "who": "lead", "tier": "strong", "readOnly": true },
                        { "id": "read", "role": "scout", "tier": "cheap", "readOnly": true, "workers": 2,
                          "gate": "The scout reports agree." },
                        { "id": "build", "role": "builder", "tier": "standard", "rules": [
                            { "if": ["deep", "claude-opus-above:50"], "use": { "model": "sonnet", "effort": "high" } },
                            { "if": "deep", "use": { "tier": "strong" } },
                            { "if": "kind:docs", "use": { "tier": "cheap" } },
                            { "if": "checks-failed", "use": { "provider": "codex", "effort": "xhigh" } },
                            { "if": "price-above:3", "use": { "tier": "cheap" } }
                        ] },
                        { "id": "review", "role": "reviewer", "tier": "standard", "provider": "claude", "readOnly": true }
                    ]
                }
            }
        })
    }

    fn catalog_of(document: Value) -> Catalog {
        Catalog::from_document(&document).expect("catalog")
    }

    fn resolve(catalog: &Catalog, phase: &str, ctx: Context) -> PhaseResolution {
        resolve_phase(catalog, "scout", phase, &ctx).expect("resolution")
    }

    fn fitness(agent: &str, windows: Value) -> HashMap<String, Value> {
        HashMap::from([(agent.to_string(), json!({ "used": 0, "windows": windows }))])
    }

    #[test]
    fn the_active_profile_merges_like_the_skill() {
        let mut document = document();
        document["profile"] = json!("savings");
        let catalog = catalog_of(document);
        let settings = catalog.settings();
        assert_eq!(settings.order, vec!["codex", "claude"]);
        assert_eq!(settings.critical, 60.0);
        let claude = &settings.tiers["standard"]["claude"];
        assert_eq!(claude.model.as_deref(), Some("sonnet"));
        assert_eq!(claude.effort.as_deref(), Some("high"));

        let build = resolve(&catalog, "build", Context::default());
        assert_eq!(build.agent, "codex");
        assert_eq!(build.profile, "savings");
        assert_eq!(
            build.tier, "cheap",
            "codex/gpt-5.5 lists $5 input, past price-above:3: {:?}",
            build.why
        );
        assert_eq!(build.effort.as_deref(), Some("low"));
    }

    #[test]
    fn a_tier_resolves_on_the_provider_that_runs_it() {
        let catalog = catalog_of(document());
        let build = resolve(&catalog, "build", Context::default());
        assert_eq!(build.agent, "claude");
        assert_eq!(build.model.as_deref(), Some("sonnet"));
        assert_eq!(build.effort.as_deref(), Some("medium"));
        assert_eq!(build.tier, "standard");

        let ctx = Context {
            explicit: Explicit {
                agent: Some("codex".into()),
                ..Explicit::default()
            },
            ..Context::default()
        };
        let moved = resolve(&catalog, "build", ctx);
        assert_eq!(moved.agent, "codex");
        assert_eq!(moved.model.as_deref(), Some("gpt-5.5"));
        assert!(
            moved
                .why
                .iter()
                .any(|line| line.contains("agent codex overrides")),
            "{:?}",
            moved.why
        );
    }

    #[test]
    fn rules_follow_kind_effort_facts_and_quota() {
        let catalog = catalog_of(document());
        let deep = |fitness: HashMap<String, Value>| Context {
            kind: Some("code".into()),
            effort_class: Some("deep".into()),
            fitness,
            ..Context::default()
        };

        let strong = resolve(&catalog, "build", deep(HashMap::new()));
        assert_eq!(strong.tier, "strong");
        assert_eq!(strong.model.as_deref(), Some("opus"));
        assert!(
            strong
                .assumed
                .iter()
                .any(|line| line.contains("no quota reading for claude")),
            "{:?}",
            strong.assumed
        );

        let saving = resolve(
            &catalog,
            "build",
            deep(fitness(
                "claude",
                json!({ "5h": 10, "week": 20, "opus": 70 }),
            )),
        );
        assert_eq!(saving.model.as_deref(), Some("sonnet"));
        assert_eq!(saving.effort.as_deref(), Some("high"));

        let docs = resolve(
            &catalog,
            "build",
            Context {
                kind: Some("docs".into()),
                ..Context::default()
            },
        );
        assert_eq!(docs.model.as_deref(), Some("haiku"));

        let failed = resolve(
            &catalog,
            "build",
            Context {
                facts: vec!["checks-failed-twice".into()],
                ..Context::default()
            },
        );
        assert_eq!(failed.agent, "codex");
        assert_eq!(failed.model.as_deref(), Some("gpt-5.5"));
        assert_eq!(failed.effort.as_deref(), Some("xhigh"));

        let low = resolve(
            &catalog,
            "build",
            Context {
                kind: Some("code".into()),
                fitness: fitness("claude", json!({ "5h": 91, "week": 40 })),
                ..Context::default()
            },
        );
        assert_eq!(low.agent, "codex");
        assert_eq!(low.model.as_deref(), Some("gpt-5.5"));
        assert!(
            low.why.iter().any(|line| line.contains("claude is at 91%")),
            "{:?}",
            low.why
        );
    }

    #[test]
    fn a_price_rule_reads_the_bundled_price_table() {
        let mut document = document();
        document["tiers"]["standard"]["claude"]["model"] = json!("opus");
        let catalog = catalog_of(document);
        let build = resolve(
            &catalog,
            "build",
            Context {
                kind: Some("code".into()),
                effort_class: Some("standard".into()),
                ..Context::default()
            },
        );
        assert_eq!(build.tier, "cheap");
        assert_eq!(build.model.as_deref(), Some("haiku"));
    }

    #[test]
    fn phases_move_off_providers_the_core_cannot_run() {
        let catalog = catalog_of(document());
        let read = resolve(&catalog, "read", Context::default());
        assert_eq!(read.agent, "codex");
        assert!(read.read_only);
        assert_eq!(read.effort.as_deref(), Some("low"));
        assert!(
            read.why
                .iter()
                .any(|line| line.contains("held to read-only")),
            "{:?}",
            read.why
        );

        let review = resolve(&catalog, "review", Context::default());
        assert_eq!(review.agent, "codex");
        assert!(
            review.why.iter().any(|line| line.contains("pins claude")),
            "{:?}",
            review.why
        );

        let mut document = document();
        document["providers"] = json!(["kimi", "claude", "codex"]);
        document["playbooks"]["scout"]["phases"][2]["rules"] =
            json!([{ "if": "risky", "use": { "provider": "kimi" } }]);
        let catalog = catalog_of(document);
        let build = resolve(&catalog, "build", Context::default());
        assert_eq!(build.agent, "claude");
        assert!(
            build
                .why
                .iter()
                .any(|line| line.contains("kimi comes first")),
            "{:?}",
            build.why
        );
        let risky = resolve(
            &catalog,
            "build",
            Context {
                facts: vec!["risky".into()],
                ..Context::default()
            },
        );
        assert_eq!(risky.agent, "claude");
        assert!(
            risky.why.iter().any(|line| line.contains("asks for kimi")),
            "{:?}",
            risky.why
        );

        let claude_read = resolve_phase(
            &catalog,
            "scout",
            "read",
            &Context {
                explicit: Explicit {
                    agent: Some("claude".into()),
                    ..Explicit::default()
                },
                ..Context::default()
            },
        );
        assert!(claude_read.unwrap_err().contains("read-only"));
    }

    #[test]
    fn a_read_only_phase_without_codex_refuses_to_start_a_worker() {
        let core = Core::default();
        let mut document = document();
        document["providers"] = json!(["kimi", "claude"]);
        core.set_playbooks(document);
        let error = call_tool(
            &core,
            "alethe_delegate",
            &arguments(json!({ "tasks": ["read"], "playbook": "scout", "phase": "read" })),
            None,
        )
        .unwrap_err();
        assert!(error.contains("read-only"), "{error}");
        assert!(error.contains("codex is not among"), "{error}");
        assert!(core.snapshot()["jobs"].as_array().expect("jobs").is_empty());
    }

    #[test]
    fn a_phase_skips_unsupported_providers_in_catalog_order_and_keeps_isolation() {
        let mut document = document();
        document["providers"] = json!(["kimi", "codex", "claude"]);
        document["playbooks"]["scout"]["phases"][2] = json!({
            "id": "build", "role": "builder", "provider": "kimi", "isolate": true,
            "rules": [{ "if": "risky", "use": { "provider": "gemini" } }]
        });
        let loaded = Loaded::from_document(&document, 7);
        for facts in [json!([]), json!(["risky"])] {
            let (resolved, run) = delegation(
                &loaded,
                &arguments(json!({
                    "tasks": ["build"], "playbook": "scout", "phase": "build", "facts": facts
                })),
                None,
                None,
                HashMap::new(),
                0.0,
            )
            .expect("resolved");
            assert_eq!(resolved["agent"], "codex");
            assert_eq!(resolved["model"], "gpt-5.5");
            assert_eq!(resolved["effort"], "medium");
            assert_eq!(resolved["readOnly"], false);
            assert_eq!(resolved["isolate"], true);
            assert_eq!(run.tag["role"], "builder");
        }
    }

    #[test]
    fn a_lead_phase_or_an_unknown_id_is_refused_with_the_valid_ones() {
        let catalog = catalog_of(document());
        let lead = resolve_phase(&catalog, "scout", "brief", &Context::default()).unwrap_err();
        assert_eq!(lead, "phase brief is the lead's own step: do it yourself");
        let phase = resolve_phase(&catalog, "scout", "ship", &Context::default()).unwrap_err();
        assert!(
            phase.contains("brief (lead), read, build, review"),
            "{phase}"
        );
        let book = resolve_phase(&catalog, "nope", "read", &Context::default()).unwrap_err();
        assert_eq!(book, "unknown playbook nope; playbooks: scout");
    }

    #[test]
    fn unknown_conditions_count_as_false_and_say_so() {
        let mut document = document();
        document["playbooks"]["scout"]["phases"][2]["rules"] =
            json!([{ "if": "moon-full", "use": { "tier": "strong" } }]);
        let build = resolve(&catalog_of(document), "build", Context::default());
        assert_eq!(build.tier, "standard");
        assert_eq!(
            build.assumed,
            vec!["unknown condition moon-full counts as false"]
        );
    }

    #[test]
    fn a_document_that_cannot_be_used_says_why() {
        let cleared = Loaded::from_document(&Value::Null, 7);
        assert!(cleared
            .catalog()
            .unwrap_err()
            .contains("could not be parsed"));
        let empty = Loaded::from_document(&json!({ "version": 1 }), 7);
        assert!(empty
            .catalog()
            .unwrap_err()
            .contains("no playbooks mapping"));
        assert!(Loaded::default()
            .catalog()
            .unwrap_err()
            .contains("still loading"));

        let mut document = document();
        document["playbooks"]["broken"] = json!({ "phases": [{ "id": "x", "readOnly": "yes" }] });
        let loaded = Loaded::from_document(&document, 7);
        assert!(loaded
            .error
            .as_deref()
            .is_some_and(|error| error.contains("playbook broken was skipped")));
        let catalog = loaded.catalog().expect("the rest still loads");
        assert!(resolve_phase(catalog, "broken", "x", &Context::default())
            .unwrap_err()
            .contains("could not be read"));
    }

    fn core_with_playbooks() -> Core {
        let core = Core::default();
        core.set_playbooks(document());
        core
    }

    fn arguments(value: Value) -> Map<String, Value> {
        value.as_object().expect("arguments").clone()
    }

    #[test]
    fn delegating_a_phase_resolves_it_and_tags_every_job() {
        let core = core_with_playbooks();
        let response = call_tool(
            &core,
            "alethe_delegate",
            &arguments(json!({
                "tasks": ["map the parser", "map the lexer", "map the tests"],
                "cwd": std::env::temp_dir().to_string_lossy(),
                "playbook": "scout",
                "phase": "read",
                "kind": "research"
            })),
            None,
        )
        .expect("delegated");
        let summary = &response["playbook"];
        assert_eq!(summary["agent"], json!("codex"));
        assert_eq!(summary["readOnly"], json!(true));
        assert_eq!(summary["effort"], json!("low"));
        assert!(
            summary["why"]
                .as_array()
                .expect("why")
                .iter()
                .any(|line| line.as_str().is_some_and(|line| line.contains("3 tasks"))),
            "{summary}"
        );

        let tag = json!({
            "id": "scout",
            "name": "Scout, then build",
            "phase": "read",
            "role": "scout",
            "tier": "cheap",
            "profile": "base"
        });
        let snapshot = core.snapshot();
        let jobs = snapshot["jobs"].as_array().expect("jobs");
        assert_eq!(jobs.len(), 3);
        for job in jobs {
            assert_eq!(job["playbook"], tag, "{job}");
            assert_eq!(job["agent"], json!("codex"));
            assert_eq!(job["readOnly"], json!(true));
        }
        let inner = guard(&core.inner);
        let restored = Job::from_record(&inner.jobs["job-01"].record()).expect("restored");
        assert_eq!(restored.playbook, Some(tag));
    }

    #[test]
    fn a_playbook_call_refuses_a_role_a_missing_phase_and_an_unloaded_catalog() {
        let core = core_with_playbooks();
        let call = |value: Value| {
            call_tool(&core, "alethe_delegate", &arguments(value), None).unwrap_err()
        };
        let role = call(
            json!({ "tasks": ["x"], "playbook": "scout", "phase": "read", "role": "reviewer" }),
        );
        assert!(role.contains("not both"), "{role}");
        let phase = call(json!({ "tasks": ["x"], "playbook": "scout" }));
        assert!(phase.contains("phase is required"), "{phase}");
        let lead = call(json!({ "tasks": ["x"], "playbook": "scout", "phase": "brief" }));
        assert!(lead.contains("do it yourself"), "{lead}");
        assert!(core.snapshot()["jobs"].as_array().expect("jobs").is_empty());

        let unloaded = call_tool(
            &Core::default(),
            "alethe_delegate",
            &arguments(json!({ "tasks": ["x"], "playbook": "scout", "phase": "read" })),
            None,
        )
        .unwrap_err();
        assert!(
            unloaded.starts_with("playbooks are still loading"),
            "{unloaded}"
        );
    }

    #[test]
    fn a_restarted_worker_keeps_the_phase_it_ran_for() {
        let core = core_with_playbooks();
        call_tool(
            &core,
            "alethe_delegate",
            &arguments(json!({
                "tasks": ["map the parser"],
                "cwd": std::env::temp_dir().to_string_lossy(),
                "playbook": "scout",
                "phase": "read"
            })),
            None,
        )
        .expect("delegated");

        let restarted = restart_job(&core, "job-01").expect("restarted");
        let id = restarted["jobs"][0]["id"].clone();
        let snapshot = core.snapshot();
        let job = snapshot["jobs"]
            .as_array()
            .expect("jobs")
            .iter()
            .find(|job| job["id"] == id)
            .expect("the restarted worker");
        assert_eq!(job["playbook"]["phase"], json!("read"), "{job}");
        assert_eq!(job["readOnly"], json!(true));
    }

    #[test]
    fn the_playbooks_tool_lists_them_and_resolves_one() {
        let core = core_with_playbooks();
        let listed = call_tool(&core, "alethe_playbooks", &Map::new(), None).expect("listed");
        assert_eq!(listed["profile"], json!("base"));
        assert_eq!(listed["providers"], json!(["claude", "codex"]));
        assert_eq!(listed["pickOrder"][0]["playbook"], json!("scout"));
        assert_eq!(listed["playbooks"][0]["phases"][0]["who"], json!("lead"));
        assert_eq!(listed["playbooks"][0]["phases"][1]["workers"], json!(2));
        assert_eq!(listed["source"]["error"], Value::Null);
        for phase in listed["playbooks"][0]["phases"].as_array().expect("phases") {
            assert!(phase.get("rules").is_none());
            assert!(phase.get("resolved").is_none());
        }

        let one = call_tool(
            &core,
            "alethe_playbooks",
            &arguments(json!({ "id": "scout" })),
            None,
        )
        .expect("one");
        let phases = one["phases"].as_array().expect("phases");
        assert!(phases[0].get("resolved").is_none());
        assert_eq!(phases[1]["resolved"]["agent"], json!("codex"));
        assert_eq!(phases[1]["gate"], json!("The scout reports agree."));
        assert_eq!(phases[2]["resolved"]["model"], json!("sonnet"));
        assert_eq!(phases[2]["rules"][1]["use"], json!({ "tier": "strong" }));
    }
}
