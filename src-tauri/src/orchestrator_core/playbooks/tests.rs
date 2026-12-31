use super::super::{call_tool, guard, restart_job, Core, Job};
use super::resolve::{resolve_phase, Context, Explicit, PhaseResolution};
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
    let settings = catalog.settings(&[]);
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
            Context::default(),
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
fn no_phase_runs_on_a_provider_that_is_off() {
    let catalog = catalog_of(document());
    let without = |ids: &[&str]| Context {
        off: ids.iter().map(ToString::to_string).collect(),
        facts: vec!["checks-failed".into()],
        ..Context::default()
    };
    assert_eq!(
        resolve(&catalog, "build", without(&["claude"])).agent,
        "codex"
    );

    // A rule of the phase asks for the one that is off.
    let build = resolve(&catalog, "build", without(&["codex"]));
    assert_eq!(build.agent, "claude");
    let why = "claude runs it: the rule asks for codex, but the person turned it off for planners";
    assert!(build.why.iter().any(|line| line == why), "{:?}", build.why);

    let read = resolve_phase(&catalog, "scout", "read", &without(&["codex"])).unwrap_err();
    assert!(read.starts_with("phase read runs read-only"), "{read}");
    assert!(
        read.ends_with("; the person turned codex off for planners"),
        "{read}"
    );

    let loaded = Loaded::from_document(&document(), 7);
    let shown = listing(&loaded, Some("scout"), vec!["claude".into()]).expect("listing");
    assert_eq!(shown["providers"], json!(["codex"]));
    assert_eq!(shown["phases"][2]["resolved"]["agent"], json!("codex"));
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
    let call =
        |value: Value| call_tool(&core, "alethe_delegate", &arguments(value), None).unwrap_err();
    let role =
        call(json!({ "tasks": ["x"], "playbook": "scout", "phase": "read", "role": "reviewer" }));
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
