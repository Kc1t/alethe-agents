//! What the person turned off for planners: whole CLIs, or some of the models they run.

use super::*;

/// Every CLI that runs workers, in the order one is picked when the call names none.
const WORKER_CLIS: [&str; 4] = ["codex", "claude", "opencode", "antigravity"];

/// The names Claude Code takes for a model, besides the full ones.
const CLAUDE_MODELS: [&str; 3] = ["opus", "sonnet", "haiku"];
/// Those it takes for a choice of its own, which may land on a model that is off.
const CLAUDE_CHOICES: [&str; 3] = ["default", "best", "opusplan"];

/// How many names the instructions of a planner carry; every prompt pays for them.
const NAMES_SHOWN: usize = 20;

/// Each entry is a CLI (`claude`) or, after a colon, one of its models (`codex:gpt-5.5`). One that
/// ends in a slash stands for all that a provider of OpenCode has (`opencode:nvidia/`), and Claude's
/// go by family (`claude:opus`), as planners say both `opus` and the full name. What is not here is
/// on, so a new model or combo works without the person doing anything.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(transparent)]
pub struct TurnedOff(Vec<String>);

impl TurnedOff {
    pub(super) fn has_agent(&self, agent: &str) -> bool {
        self.0.iter().any(|entry| entry == agent)
    }

    pub(super) fn models_of<'a>(&'a self, agent: &'a str) -> impl Iterator<Item = &'a str> {
        let entries = self.0.iter().filter_map(|entry| entry.split_once(':'));
        entries
            .filter(move |(owner, _)| *owner == agent)
            .map(|(_, model)| model)
    }

    pub(super) fn has_model(&self, agent: &str, model: &str) -> bool {
        self.models_of(agent).any(|off| {
            if agent == "claude" {
                model.to_ascii_lowercase().contains(off)
            } else if off.ends_with('/') {
                model.starts_with(off)
            } else {
                model == off
            }
        })
    }

    /// Whether a role on this CLI and model cannot run.
    pub(super) fn stops(&self, role: &Role) -> bool {
        let model = role.model.as_deref();
        self.has_agent(&role.agent) || model.is_some_and(|name| self.has_model(&role.agent, name))
    }

    /// The CLIs alone, for what picks one by itself.
    pub fn agents(&self) -> Vec<String> {
        let entries = self.0.iter().filter(|entry| !entry.contains(':'));
        entries.cloned().collect()
    }

    /// Tells a planner in its status what is off, and takes out the roles that cannot run.
    pub(super) fn describe_in(&self, status: &mut Value) {
        if self.0.is_empty() {
            return;
        }
        status["turnedOff"] = json!(self.0);
        if let Some(roles) = status.get_mut("roles").and_then(Value::as_array_mut) {
            roles.retain(|role| Role::deserialize(role).is_ok_and(|role| !self.stops(&role)));
        }
    }
}

impl Core {
    pub(super) fn turned_off(&self) -> TurnedOff {
        guard(&self.inner).turned_off.clone()
    }

    /// The CLIs a planner can start workers on: installed, and on.
    pub(super) fn callable_agents(&self) -> Vec<String> {
        let off = self.turned_off();
        let launchers = guard(&self.launchers);
        WORKER_CLIS
            .into_iter()
            .filter(|agent| launchers.contains_key(*agent) && !off.has_agent(agent))
            .map(ToOwned::to_owned)
            .collect()
    }

    /// Whether there are CLIs here and the person turned every one of them off.
    pub(super) fn all_turned_off(&self) -> bool {
        self.callable_agents().is_empty() && !guard(&self.launchers).is_empty()
    }

    /// Who runs a worker when the call does not say: Codex, or the first CLI there is without it.
    fn default_agent(&self) -> Result<String, String> {
        if self.all_turned_off() {
            return Err(
                "the person turned every agent off for planners, so do the work yourself.".into(),
            );
        }
        let first = self.callable_agents().into_iter().next();
        Ok(first.unwrap_or_else(|| "codex".into()))
    }

    /// Whether the CLI could start on a model that is off when the call names none. Alethe only
    /// knows what OpenCode starts on, and only while Freeway is what decides it.
    fn needs_a_model(&self, agent: &str) -> bool {
        let off = self.turned_off();
        let some_off = off.models_of(agent).next().is_some();
        some_off && (agent != "opencode" || self.default_free_model().is_none())
    }

    fn default_free_model(&self) -> Option<String> {
        self.free_models()?.default_model
    }

    /// Models of this CLI that are on, for a planner that has to name one. Empty when Alethe does
    /// not know them.
    fn models_on(&self, agent: &str) -> Vec<String> {
        let known = match agent {
            "claude" => CLAUDE_MODELS.map(ToOwned::to_owned).to_vec(),
            "codex" => {
                let listed = self.list_codex_models().unwrap_or_default();
                let models = listed.as_array().into_iter().flatten();
                models
                    .filter_map(|entry| entry["model"].as_str().map(ToOwned::to_owned))
                    .collect()
            }
            "opencode" => self.free_models().unwrap_or_default().combos,
            _ => Vec::new(),
        };
        let off = self.turned_off();
        let on = known.into_iter();
        on.filter(|model| !off.has_model(agent, model)).collect()
    }

    /// The model a worker gets for a call that named `model`, or what the planner must do instead.
    /// With nothing off for the CLI, that is what the call named. It reads files and may ask Codex
    /// for its models, so it is never called under the core lock.
    fn callable_model(&self, agent: &str, model: Option<String>) -> Result<Option<String>, String> {
        let off = self.turned_off();
        if off.has_agent(agent) {
            let others = self.callable_agents();
            let instead = if others.is_empty() {
                "No other agent is on, so do the work yourself".to_string()
            } else {
                format!("Use one of these instead: {}", others.join(", "))
            };
            return Err(format!(
                "the person turned {agent} off for planners. {instead}."
            ));
        }
        if off.models_of(agent).next().is_none() {
            return Ok(model);
        }
        let named =
            model.filter(|name| agent != "claude" || !CLAUDE_CHOICES.contains(&name.as_str()));
        let problem = match named {
            Some(name) if !off.has_model(agent, &name) => return Ok(Some(name)),
            Some(name) => format!("the person turned {name} off for planners"),
            None => {
                let default = (agent == "opencode")
                    .then(|| self.default_free_model())
                    .flatten();
                // Named from here on: OpenCode would start on the combo in use, on or off.
                if default.is_some() {
                    return Ok(default);
                }
                format!(
                    "the person turned some {agent} models off for planners, and the one {agent} \
                     starts on by itself may be one of them"
                )
            }
        };
        let on = self.models_on(agent);
        let instead = if on.is_empty() {
            "Name one that is on".to_string()
        } else {
            format!("Pass one of these: {}", on.join(", "))
        };
        Err(format!("{problem}. {instead}."))
    }
}

/// The CLI and the model a call starts its workers on, or what the planner must do because the
/// person turned one of them off.
pub(super) fn worker_target(
    core: &Core,
    arguments: &Map<String, Value>,
) -> Result<(String, Option<String>), String> {
    let model = option_name(arguments, "model")?;
    let target = arguments
        .get("agent")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        // Not validated here on purpose — an unconfigured agent fails cleanly later, in
        // `spawn_worker`, through the normal delivery path.
        .map_or_else(
            || core.default_agent(),
            |name| Ok(canonical_agent(name).into()),
        )
        .and_then(|agent| Ok((agent.clone(), core.callable_model(&agent, model)?)));
    // A role says which model it runs on, so the way out is to call without it.
    match arguments.get("role").and_then(Value::as_str) {
        Some(role) => target.map_err(|why| {
            format!("role {role} cannot run: {why} Pass agent and model in place of the role.")
        }),
        None => target,
    }
}

/// The line in the instructions of a planner. It names what is off, so a planner that knows a model
/// by heart does not ask for it.
pub(super) fn turned_off_note(core: &Core) -> String {
    let off = core.turned_off();
    if off.0.is_empty() {
        return String::new();
    }
    let shown = off.0.iter().take(NAMES_SHOWN);
    let mut names: Vec<String> = shown
        .map(|entry| match entry.split_once(':') {
            Some((agent, model)) => format!("{model} ({agent})"),
            None => entry.clone(),
        })
        .collect();
    if off.0.len() > NAMES_SHOWN {
        names.push("and more, which alethe_status lists".into());
    }
    let mut to_name = core.callable_agents();
    to_name.retain(|agent| core.needs_a_model(agent));
    let must_name = if to_name.is_empty() {
        String::new()
    } else {
        format!(
            "  Name the model in every call to {}: the one it starts on by itself may be off.\n",
            to_name.join(" and ")
        )
    };
    format!(
        "- The person turned these off for planners, so never ask for them: {}.\n{must_name}",
        names.join(", ")
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALL: [&str; 4] = ["codex", "claude", "opencode", "antigravity"];

    fn core_with(installed: &[&str], off: Value) -> Core {
        let core = Core::default();
        for kind in installed {
            let mut launcher = Launcher::codex_app_server((*kind).into());
            launcher.kind = (*kind).into();
            core.set_launcher(launcher);
        }
        core.set_free_models(Arc::new(|| FreeModels {
            status: json!({
                "freeway": "on",
                "inUse": "freeway/work",
                "combos": [{ "model": "freeway/work" }, { "model": "freeway/fast" }]
            }),
            default_model: Some("freeway/work".into()),
            combos: vec!["freeway/work".into(), "freeway/fast".into()],
            without_tools: Vec::new(),
        }));
        *guard(&core.codex_models) = Some((
            Instant::now(),
            json!([{ "model": "gpt-5.5" }, { "model": "gpt-5.5-mini" }]),
        ));
        core.apply_settings(
            serde_json::from_value(json!({
                "maxConcurrent": 4,
                "defaultTimeoutSeconds": 900,
                "roles": [
                    { "name": "reviewer", "agent": "claude", "model": "opus" },
                    { "name": "scout", "agent": "claude", "model": "haiku", "fallback": "reviewer" },
                    { "name": "builder", "agent": "codex", "model": "gpt-5.5-mini" }
                ],
                "routing": { "rules": [
                    { "id": "r1", "kinds": ["review"], "role": "reviewer" },
                    { "id": "r2", "role": "builder" }
                ]},
                "turnedOff": off
            }))
            .expect("settings"),
        );
        core
    }

    fn target(core: &Core, call: Value) -> Result<(String, Option<String>), String> {
        worker_target(core, call.as_object().expect("arguments"))
    }

    fn runs_on(agent: &str, model: Option<&str>) -> Result<(String, Option<String>), String> {
        Ok((agent.into(), model.map(ToOwned::to_owned)))
    }

    fn call(core: &Core, name: &str, arguments: Value) -> Result<Value, String> {
        call_tool(core, name, arguments.as_object().expect("arguments"), None)
    }

    #[test]
    fn with_nothing_off_a_call_runs_on_what_it_names() {
        let core = core_with(&ALL, json!([]));
        assert_eq!(target(&core, json!({})), runs_on("codex", None));
        let named = json!({ "agent": "agy", "model": "gemini-3" });
        assert_eq!(
            target(&core, named),
            runs_on("antigravity", Some("gemini-3"))
        );
        assert!(!planner_instructions(&core, None).contains("turned these off"));
        let status = call(&core, "alethe_status", json!({})).unwrap();
        assert!(status.get("turnedOff").is_none());
    }

    #[test]
    fn an_agent_that_is_off_is_neither_picked_nor_offered() {
        let core = core_with(&ALL, json!(["codex"]));
        core.set_agent_fitness("codex", json!({ "used": 1 }));
        core.set_agent_fitness("claude", json!({ "used": 90 }));
        assert_eq!(target(&core, json!({})), runs_on("claude", None));
        assert_eq!(
            target(&core, json!({ "agent": "codex" })).unwrap_err(),
            "the person turned codex off for planners. Use one of these instead: claude, \
             opencode, antigravity."
        );
        let told = planner_instructions(&core, None);
        assert!(told.contains("Workers available now: antigravity, claude, opencode."));
        assert!(told.contains("never ask for them: codex.\n"));

        let status = call(&core, "alethe_status", json!({})).unwrap();
        assert_eq!(status["turnedOff"], json!(["codex"]));
        assert_eq!(status["fitness"]["headroom"], json!("claude"));
        assert!(status["fitness"].get("codex").is_none());
        let roles = status["roles"].as_array().unwrap().iter();
        let names: Vec<_> = roles.map(|role| role["name"].clone()).collect();
        assert_eq!(names, [json!("reviewer"), json!("scout")]);
    }

    #[test]
    fn with_every_agent_off_the_planner_is_told_to_work_alone() {
        let core = core_with(&["claude", "codex"], json!(["claude", "codex"]));
        let refused = call(&core, "alethe_delegate", json!({ "tasks": ["x"] })).unwrap_err();
        assert!(refused.contains("every agent off"), "{refused}");
        let named = target(&core, json!({ "agent": "claude" })).unwrap_err();
        assert!(named.ends_with("No other agent is on, so do the work yourself."));
        let told = planner_instructions(&core, None);
        assert!(told.contains("the person turned every agent off"));
        assert!(!told.contains("Ask before you start"));

        // Nothing installed is another matter, and says so.
        let told = planner_instructions(&core_with(&[], json!(["claude"])), None);
        assert!(told.contains("No worker is configured yet"));
    }

    #[test]
    fn a_claude_model_is_off_under_every_name_it_goes_by() {
        let core = core_with(&ALL, json!(["claude:opus"]));
        let on = |model: Option<&str>| target(&core, json!({ "agent": "claude", "model": model }));
        for model in ["opus", "opus[1m]", "claude-opus-5-5", "Opus"] {
            assert_eq!(
                on(Some(model)).unwrap_err(),
                format!(
                    "the person turned {model} off for planners. Pass one of these: sonnet, haiku."
                )
            );
        }
        for model in ["sonnet", "claude-haiku-5"] {
            assert_eq!(on(Some(model)), runs_on("claude", Some(model)));
        }
        // What the CLI would pick by itself could be Opus.
        for model in [None, Some("best"), Some("default"), Some("opusplan")] {
            let refused = on(model).unwrap_err();
            assert!(
                refused.contains("starts on by itself"),
                "{model:?}: {refused}"
            );
        }
        let told = planner_instructions(&core, None);
        assert!(told.contains("never ask for them: opus (claude).\n"));
        assert!(told.contains("Name the model in every call to claude:"));
    }

    #[test]
    fn a_codex_call_without_a_model_learns_which_ones_are_on() {
        let core = core_with(&ALL, json!(["codex:gpt-5.5"]));
        assert!(target(&core, json!({}))
            .unwrap_err()
            .ends_with("may be one of them. Pass one of these: gpt-5.5-mini."));
        let mini = json!({ "model": "gpt-5.5-mini" });
        assert_eq!(target(&core, mini), runs_on("codex", Some("gpt-5.5-mini")));
    }

    #[test]
    fn opencode_starts_on_the_first_combo_that_is_on() {
        let opencode = |off: Value, model: Option<&str>| {
            let core = core_with(&ALL, off);
            target(&core, json!({ "agent": "opencode", "model": model }))
        };
        let work_off = || json!(["opencode:freeway/work", "opencode:nvidia/"]);
        assert_eq!(
            opencode(work_off(), None),
            runs_on("opencode", Some("freeway/fast"))
        );
        let free = Some("opencode/hy4");
        assert_eq!(opencode(work_off(), free), runs_on("opencode", free));
        for model in ["freeway/work", "nvidia/kimi"] {
            assert_eq!(
                opencode(work_off(), Some(model)).unwrap_err(),
                format!(
                    "the person turned {model} off for planners. Pass one of these: freeway/fast."
                )
            );
        }
        // The one in use is on, so the worker still starts there.
        let fast_off = json!(["opencode:freeway/fast"]);
        assert_eq!(
            opencode(fast_off, None),
            runs_on("opencode", Some("freeway/work"))
        );
        let no_combo = json!(["opencode:freeway/"]);
        assert!(opencode(no_combo, None)
            .unwrap_err()
            .ends_with("Name one that is on."));

        let status = call(&core_with(&ALL, work_off()), "alethe_status", json!({})).unwrap();
        assert_eq!(status["opencode"]["inUse"], json!("freeway/fast"));
        assert_eq!(
            status["opencode"]["combos"],
            json!([{ "model": "freeway/fast" }])
        );
        let told = planner_instructions(&core_with(&ALL, work_off()), None);
        assert!(told.contains("Without a model its workers run on\n  freeway/fast."));
        assert!(!told.contains("Name the model in every call"));
    }

    #[test]
    fn a_role_that_cannot_run_is_skipped_by_the_rules_and_refused_by_name() {
        let core = core_with(&ALL, json!(["claude:opus"]));
        let review = json!({ "tasks": ["x"], "kind": "review" });
        let routed = resolve_routing_rule(&core, review.as_object().unwrap(), None);
        let (arguments, note) = routed.unwrap().expect("a rule");
        assert_eq!(
            (&arguments["role"], &note["rule"]),
            (&json!("builder"), &json!("r2"))
        );

        let named = json!({ "tasks": ["x"], "role": "reviewer" });
        assert_eq!(
            call(&core, "alethe_delegate", named).unwrap_err(),
            "role reviewer cannot run: the person turned opus off for planners. Pass one of \
             these: sonnet, haiku. Pass agent and model in place of the role."
        );

        // Its stand-in is off, so the scout stays where it is even with its window nearly gone.
        core.set_agent_fitness("claude", json!({ "used": 95 }));
        let scout = json!({ "role": "scout" });
        let resolved = resolve_role(&core, scout.as_object().unwrap(), None).unwrap();
        let (arguments, note) = resolved.expect("a role");
        assert_eq!((&arguments["model"], note), (&json!("haiku"), None));
    }

    #[test]
    fn a_long_list_is_cut_in_the_instructions() {
        let many: Vec<String> = (0..30).map(|n| format!("opencode:nvidia/m{n}")).collect();
        let told = planner_instructions(&core_with(&ALL, json!(many)), None);
        assert!(told.contains("nvidia/m19 (opencode), and more, which alethe_status lists."));
        assert!(!told.contains("nvidia/m20"));
    }
}
