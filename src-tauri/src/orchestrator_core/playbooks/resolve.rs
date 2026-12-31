use std::collections::HashMap;

use serde_json::Value;

use super::catalog::Catalog;
use super::settings::{apply_use, input_price, main_load, Choice, Settings};
use super::{cond_list, owned, some, PhaseUse, Playbook, Rule, EFFORT_CLASSES, OUTCOMES};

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
    /// The providers the person turned off for planners: no phase runs on one.
    pub off: Vec<String>,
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

pub(super) fn use_entries(choose: &PhaseUse) -> [(&'static str, &Option<String>); 4] {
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

pub(super) fn phase_names(book: &Playbook) -> String {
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
    let settings = catalog.settings(&ctx.off);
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
                settings.unsupported(&picked.provider)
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
