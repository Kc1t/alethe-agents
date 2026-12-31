use std::path::PathBuf;

use serde_json::{json, Value};

use crate::orchestrator_core::OrchestrationSettings;

// The skill reads these names (`default_policy_path` in its orchestrate.py); keep them in step.
#[cfg(windows)]
const SKILL_POLICY_FILE: &str = "alethe-orchestrate.json";
#[cfg(not(windows))]
const SKILL_POLICY_FILE: &str = "orchestrate.json";
const SKILL_POLICY_ENV: &str = "ALETHE_ORCHESTRATE_POLICY";

pub(super) fn skill_policy_path() -> Result<PathBuf, String> {
    if let Some(configured) = std::env::var_os(SKILL_POLICY_ENV).filter(|value| !value.is_empty()) {
        return Ok(PathBuf::from(configured));
    }
    #[cfg(windows)]
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("USERPROFILE")
                .map(PathBuf::from)
                .map(|path| path.join("AppData").join("Roaming"))
        })
        .ok_or_else(|| "orchestrator_skill_policy_home_missing".to_string())?
        .join("Alethe");

    #[cfg(not(windows))]
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("HOME")
                .map(PathBuf::from)
                .map(|path| path.join(".config"))
        })
        .ok_or_else(|| "orchestrator_skill_policy_home_missing".to_string())?
        .join("alethe");

    Ok(base.join(SKILL_POLICY_FILE))
}

const SKILL_PROVIDERS: [&str; 4] = ["codex", "claude", "agy", "kimi"];

/// The skill knows Antigravity by its command, and has no OpenCode.
fn skill_provider(agent: &str) -> &str {
    match agent {
        "antigravity" => "agy",
        other => other,
    }
}

// The skill's `policy set` writes this file too, so keys the app does not show must survive.
pub(super) fn skill_policy_value(settings: &OrchestrationSettings, saved: &Value) -> Value {
    let mut provider_order: Vec<&str> = Vec::new();
    for provider in saved
        .get("providerOrder")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
    {
        if SKILL_PROVIDERS.contains(&provider) && !provider_order.contains(&provider) {
            provider_order.push(provider);
        }
    }
    if provider_order.is_empty() {
        provider_order = SKILL_PROVIDERS.to_vec();
    }
    if let Some(preferred) = settings.skill.preferred_provider.as_deref() {
        provider_order.retain(|provider| *provider != preferred);
        provider_order.insert(0, preferred);
    }
    // An agent that is off for planners goes along: the skill keeps new work away from these.
    let conserved = settings.skill.conserve_provider.as_deref();
    let off = settings.turned_off.agents();
    let conserve: Vec<&str> = SKILL_PROVIDERS
        .into_iter()
        .filter(|provider| {
            conserved == Some(provider)
                || off.iter().any(|agent| skill_provider(agent) == *provider)
        })
        .collect();
    let max_workers = saved
        .get("maxWorkers")
        .and_then(Value::as_u64)
        .filter(|count| (1..=16).contains(count))
        .unwrap_or(16);
    let mut policy = match saved {
        Value::Object(fields) => fields.clone(),
        _ => serde_json::Map::new(),
    };
    policy.extend([
        ("version".to_string(), json!(1)),
        (
            "onboarded".to_string(),
            json!(saved
                .get("onboarded")
                .and_then(Value::as_bool)
                .unwrap_or(false)),
        ),
        ("backend".to_string(), json!(settings.skill.backend)),
        (
            "defaultStrategy".to_string(),
            json!(settings.skill.default_strategy),
        ),
        (
            "providerSwitch".to_string(),
            json!(settings.skill.provider_switch),
        ),
        ("providerOrder".to_string(), json!(provider_order)),
        ("conserveProviders".to_string(), json!(conserve)),
        ("maxWorkers".to_string(), json!(max_workers)),
        (
            "maxConcurrent".to_string(),
            json!(settings.max_concurrent.clamp(1, 16)),
        ),
    ]);
    Value::Object(policy)
}

pub(super) fn write_skill_policy(settings: &OrchestrationSettings) -> Result<(), String> {
    if !matches!(settings.skill.backend.as_str(), "auto" | "skill" | "mcp")
        || !matches!(
            settings.skill.default_strategy.as_str(),
            "auto" | "economy" | "balanced" | "quality" | "research" | "parallel" | "rescue"
        )
        || !matches!(
            settings.skill.provider_switch.as_str(),
            "ask" | "automatic" | "never"
        )
        || settings
            .skill
            .conserve_provider
            .as_deref()
            .is_some_and(|provider| !matches!(provider, "codex" | "claude" | "agy" | "kimi"))
        || settings
            .skill
            .preferred_provider
            .as_deref()
            .is_some_and(|provider| !matches!(provider, "codex" | "claude" | "agy" | "kimi"))
    {
        return Err("invalid_orchestrator_skill_policy".to_string());
    }
    let path = skill_policy_path()?;
    let parent = path
        .parent()
        .ok_or_else(|| "orchestrator_skill_policy_parent_missing".to_string())?;
    std::fs::create_dir_all(parent).map_err(|error| format!("mkdir_failed:{error}"))?;

    let saved = std::fs::read(&path)
        .ok()
        .and_then(|body| serde_json::from_slice::<Value>(&body).ok())
        .unwrap_or(Value::Null);
    let policy = skill_policy_value(settings, &saved);
    let body = serde_json::to_vec_pretty(&policy).map_err(|error| error.to_string())?;
    std::fs::write(path, body).map_err(|error| format!("write_failed:{error}"))
}
