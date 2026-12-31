//! The Orchestration settings the app hands in: roles, routing rules and skill orchestration.

use super::*;

/// A named preset from the Orchestration settings. A delegate call that names it gets exactly
/// these values: the role is the only source for what it sets.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Role {
    pub name: String,
    pub agent: String,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
    #[serde(default)]
    pub read_only: bool,
    /// None uses the default budget; 0 lets the worker run without a limit.
    #[serde(default)]
    pub timeout_seconds: Option<u64>,
    /// The role to run instead while this one's provider is running out of quota (#268).
    #[serde(default)]
    pub fallback: Option<String>,
    /// The planner agent this row is for ("claude" or "codex"); None serves any planner (#276).
    #[serde(default)]
    pub orchestrator: Option<String>,
}

/// The row a role name means for a planner on `orchestrator` (#276): the row for that orchestrator,
/// else the row for any. No planner, or one Alethe does not know, only reaches the rows for any.
pub(super) fn role_for<'a>(
    roles: &'a [Role],
    name: &str,
    orchestrator: Option<&str>,
) -> Option<&'a Role> {
    let row = |wanted: Option<&str>| {
        roles
            .iter()
            .find(|role| role.name == name && role.orchestrator.as_deref() == wanted)
    };
    row(orchestrator).or_else(|| row(None))
}

/// The default share of a quota window that counts as critical, matching
/// `USAGE_FALLBACK_THRESHOLD` on the frontend; the routing settings can move it.
pub const DEFAULT_CRITICAL_THRESHOLD: f64 = 80.0;

fn default_true() -> bool {
    true
}

fn default_critical_threshold() -> f64 {
    DEFAULT_CRITICAL_THRESHOLD
}

fn default_on_both_critical() -> String {
    "ask".to_string()
}

/// A quota condition on a routing rule: the named window of the named agent must sit below
/// `below` percent for the rule to fire. `window` is "short" (5h), "week" (7d) or "opus"
/// (Claude's 7d-Opus; Codex reads it as its secondary window).
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaGate {
    pub agent: String,
    pub window: String,
    pub below: f64,
}

/// One routing rule. Empty `kinds`/`efforts` match any kind/effort; every gate must pass.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutingRule {
    pub id: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub kinds: Vec<String>,
    #[serde(default)]
    pub efforts: Vec<String>,
    #[serde(default)]
    pub gates: Vec<QuotaGate>,
    /// The role a matching call runs as.
    pub role: String,
}

/// The kind/effort/quota rules that pick a role when a delegate call names neither `role` nor
/// `model`. Absent from older settings payloads, everything defaults to today's behavior.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutingSettings {
    #[serde(default = "default_preset")]
    pub preset: String,
    #[serde(default)]
    pub rules: Vec<RoutingRule>,
    #[serde(default = "default_critical_threshold")]
    pub critical_threshold: f64,
    #[serde(default = "default_true")]
    pub allow_opus_on_deep: bool,
    /// "ask" | "run-cheapest" | "block", for when every provider sits past the threshold.
    #[serde(default = "default_on_both_critical")]
    pub on_both_critical: String,
}

fn default_preset() -> String {
    "balanced".to_string()
}

impl Default for RoutingSettings {
    fn default() -> Self {
        Self {
            preset: default_preset(),
            rules: Vec::new(),
            critical_threshold: DEFAULT_CRITICAL_THRESHOLD,
            allow_opus_on_deep: true,
            on_both_critical: default_on_both_critical(),
        }
    }
}

/// What the Orchestration settings in Preferences hand to the orchestrator.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillOrchestrationSettings {
    #[serde(default = "default_skill_backend")]
    pub backend: String,
    #[serde(default = "default_skill_strategy")]
    pub default_strategy: String,
    #[serde(default = "default_provider_switch")]
    pub provider_switch: String,
    #[serde(default)]
    pub conserve_provider: Option<String>,
    #[serde(default)]
    pub preferred_provider: Option<String>,
}

fn default_skill_backend() -> String {
    "auto".into()
}

fn default_skill_strategy() -> String {
    "auto".into()
}

fn default_provider_switch() -> String {
    "ask".into()
}

impl Default for SkillOrchestrationSettings {
    fn default() -> Self {
        Self {
            backend: default_skill_backend(),
            default_strategy: default_skill_strategy(),
            provider_switch: default_provider_switch(),
            conserve_provider: None,
            preferred_provider: None,
        }
    }
}

/// What a planner does when a request could be split between workers and the person has not said
/// whether they want that.
#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum StartMode {
    /// Offer it once and follow the answer.
    #[default]
    Ask,
    /// Delegate on its own judgement.
    Auto,
    /// Neither offer nor delegate until the person asks.
    Manual,
}

/// What the Orchestration settings in Preferences hand to the orchestrator.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrchestrationSettings {
    #[serde(default)]
    pub roles: Vec<Role>,
    pub max_concurrent: usize,
    /// 0 lets a worker run without a limit.
    pub default_timeout_seconds: u64,
    /// Codex plugin ids turned off in worker threads (#266).
    #[serde(default)]
    pub worker_disabled_plugins: Vec<String>,
    #[serde(default)]
    pub routing: RoutingSettings,
    #[serde(default)]
    pub skill: SkillOrchestrationSettings,
    /// What the person tells every planner, after Alethe's own instructions.
    #[serde(default)]
    pub planner_instructions: String,
    #[serde(default)]
    pub start: StartMode,
    /// The CLIs and models that planners may not call.
    #[serde(default)]
    pub turned_off: TurnedOff,
}
