use std::collections::HashMap;
use std::sync::Arc;

use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::{json, Map, Value};

use catalog::Catalog;
pub use resolve::Context;
pub use tool::{delegation, listing, PhaseRun};

mod catalog;
mod resolve;
mod settings;
mod tool;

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
const PRICES: &str = include_str!("../../../assets/skills/alethe/prices.json");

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

#[cfg(test)]
mod tests;
