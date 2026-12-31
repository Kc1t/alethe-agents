//! What planners are told about the free models OpenCode works on, as the app reports them.

use super::*;

/// OpenCode lists each combo, a list of free models to go through, as a model of this provider.
const COMBO_PREFIX: &str = "freeway/";

/// Read again for each answer: the person changes it in a panel, and models fail and come back.
pub type FreeModelsSource = Arc<dyn Fn() -> FreeModels + Send + Sync>;

#[derive(Debug, Clone, Default, PartialEq)]
pub struct FreeModels {
    /// What `alethe_status` shows.
    pub status: Value,
    /// What OpenCode runs on when nobody names a model. `None` while Freeway is off.
    pub default_model: Option<String>,
    /// Every combo, the way `alethe_delegate` takes it.
    pub combos: Vec<String>,
    /// Models that cannot call tools, which is all a worker does.
    pub without_tools: Vec<String>,
}

impl FreeModels {
    /// Leaves out the combos that are off. The first one that is on stands in for a default that is
    /// off: OpenCode would start on it without being told.
    fn without(mut self, off: &TurnedOff) -> Self {
        if off.models_of("opencode").next().is_none() {
            return self;
        }
        let is_on = |model: &str| !off.has_model("opencode", model);
        self.combos.retain(|combo| is_on(combo));
        if let Some(listed) = self.status.get_mut("combos").and_then(Value::as_array_mut) {
            listed.retain(|combo| combo["model"].as_str().is_none_or(is_on));
        }
        if !self.default_model.as_deref().is_some_and(is_on) {
            self.default_model = self.combos.first().cloned();
            self.status["inUse"] = json!(self.default_model);
        }
        self
    }
}

impl Core {
    pub fn set_free_models(&self, source: FreeModelsSource) {
        *guard(&self.free_models) = Some(source);
    }

    /// `None` without OpenCode, with it off or without anyone to report them. It reads files, so it
    /// is never called under the core lock.
    pub(super) fn free_models(&self) -> Option<FreeModels> {
        let off = self.turned_off();
        if off.has_agent("opencode") || !guard(&self.launchers).contains_key("opencode") {
            return None;
        }
        let source = guard(&self.free_models).clone()?;
        Some(source().without(&off))
    }

    /// Why an OpenCode worker could do nothing on this model, when that is known beforehand.
    pub(super) fn refused_free_model(&self, model: &str) -> Option<String> {
        let models = self.free_models()?;
        let known = |list: &[String]| list.iter().any(|entry| entry == model);
        let problem = if known(&models.without_tools) {
            "cannot call tools, so a worker on it could neither read nor change anything"
        } else if model.starts_with(COMBO_PREFIX) && !known(&models.combos) {
            "is not a combo of Freeway"
        } else {
            return None;
        };
        let instead = if !models.combos.is_empty() {
            format!(
                "Leave model out, or pass one of these: {}",
                models.combos.join(", ")
            )
        } else if models.status["freeway"] == "on" {
            "Name another opencode model".to_string()
        } else {
            "Freeway is off, and the person turns it on in its panel".to_string()
        };
        Some(format!("{model} {problem}. {instead}."))
    }
}

/// The line on OpenCode in the instructions of a planner. Names only ids: a combo can come from
/// someone else, and its name is free text.
pub(super) fn free_models_note(models: &FreeModels) -> String {
    let Some(default) = &models.default_model else {
        return String::new();
    };
    format!(
        "- OpenCode has free models through Freeway. Without a model its workers run on\n  \
         {default}. Its combos go to their next model by themselves when one fails, runs out or\n  \
         cannot call tools: {}. alethe_status shows, under opencode, the\n  \
         one in use, the model each is on and what is paused.\n",
        models.combos.join(", ")
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn core_with(models: FreeModels) -> Core {
        let core = Core::default();
        core.set_launcher(Launcher::opencode_run("opencode".into()));
        core.set_free_models(Arc::new(move || models.clone()));
        core
    }

    fn on() -> FreeModels {
        FreeModels {
            status: json!({ "freeway": "on" }),
            default_model: Some("freeway/work".into()),
            combos: vec!["freeway/work".into(), "freeway/fast".into()],
            without_tools: vec!["nvidia/talker".into()],
        }
    }

    fn off() -> FreeModels {
        FreeModels {
            status: json!({ "freeway": "off" }),
            ..FreeModels::default()
        }
    }

    fn call(core: &Core, name: &str, arguments: Value) -> Result<Value, String> {
        let arguments = arguments.as_object().cloned().unwrap_or_default();
        call_tool(core, name, &arguments, Some("p"))
    }

    #[test]
    fn a_planner_learns_of_the_combos_when_it_starts_and_from_the_status() {
        let core = core_with(on());
        let told = planner_instructions(&core, Some("p"));
        assert!(told.contains("Without a model its workers run on\n  freeway/work."));
        assert!(told.contains("freeway/work, freeway/fast"));
        let status = call(&core, "alethe_status", json!({})).unwrap();
        assert_eq!(status["opencode"], json!({ "freeway": "on" }));

        let core = core_with(off());
        assert!(!planner_instructions(&core, Some("p")).contains("Freeway"));
        let status = call(&core, "alethe_status", json!({})).unwrap();
        assert_eq!(status["opencode"], json!({ "freeway": "off" }));
    }

    #[test]
    fn nothing_is_said_without_opencode() {
        let core = Core::default();
        core.set_free_models(Arc::new(on));
        assert!(!planner_instructions(&core, Some("p")).contains("Freeway"));
        let status = call(&core, "alethe_status", json!({})).unwrap();
        assert!(status.get("opencode").is_none());
    }

    #[test]
    fn a_model_no_worker_can_use_is_refused_with_what_to_do_instead() {
        let refused = |models: FreeModels, model: &str| {
            let task = json!({
                "tasks": ["x"], "agent": "opencode", "model": model, "cwd": std::env::temp_dir()
            });
            call(&core_with(models), "alethe_delegate", task).unwrap_err()
        };
        let combos = "Leave model out, or pass one of these: freeway/work, freeway/fast.";
        let talker = refused(on(), "nvidia/talker");
        assert!(talker.starts_with("nvidia/talker cannot call tools"));
        assert!(talker.ends_with(combos));
        let gone = refused(on(), "freeway/gone");
        assert_eq!(
            gone,
            format!("freeway/gone is not a combo of Freeway. {combos}")
        );
        assert!(refused(off(), "freeway/work").contains("Freeway is off"));

        let core = core_with(on());
        for model in ["freeway/fast", "opencode/hy4", "anthropic/opus"] {
            assert_eq!(core.refused_free_model(model), None, "{model}");
        }
    }
}
