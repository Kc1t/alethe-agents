use super::*;

fn routing_core(settings: Value) -> Core {
    let core = Core::default();
    let parsed: OrchestrationSettings = serde_json::from_value(settings).expect("settings");
    core.apply_settings(parsed);
    core
}

fn routed(core: &Core, arguments: Value) -> Option<(Map<String, Value>, Value)> {
    resolve_routing_rule(core, arguments.as_object().expect("arguments"), None).expect("routing")
}

#[test]
fn the_first_matching_rule_picks_the_role() {
    let core = routing_core(json!({
        "maxConcurrent": 4,
        "defaultTimeoutSeconds": 900,
        "roles": [
            { "name": "builder", "agent": "codex" },
            { "name": "scout", "agent": "claude", "model": "haiku" }
        ],
        "routing": { "rules": [
            { "id": "r1", "enabled": true, "kinds": ["research"], "efforts": [], "gates": [], "role": "builder" },
            { "id": "r2", "enabled": true, "kinds": ["research"], "efforts": [], "gates": [], "role": "scout" },
            { "id": "r3", "enabled": false, "kinds": ["research"], "efforts": [], "gates": [], "role": "scout" }
        ]}
    }));
    let (arguments, note) =
        routed(&core, json!({ "tasks": ["x"], "kind": "research" })).expect("a match");
    assert_eq!(arguments["role"], json!("builder"), "the first match wins");
    assert_eq!(
        note,
        json!({ "verdict": "rule", "rule": "r1", "role": "builder" })
    );

    // A kind no rule lists still reaches the rules open to any kind — none here.
    assert!(routed(&core, json!({ "tasks": ["x"], "kind": "code" })).is_none());
}

#[test]
fn empty_kinds_and_efforts_match_anything_but_a_call_without_effort_skips_effort_rules() {
    let core = routing_core(json!({
        "maxConcurrent": 4,
        "defaultTimeoutSeconds": 900,
        "roles": [
            { "name": "deep", "agent": "codex" },
            { "name": "any", "agent": "codex" }
        ],
        "routing": { "rules": [
            { "id": "r-deep", "enabled": true, "kinds": [], "efforts": ["deep"], "gates": [], "role": "deep" },
            { "id": "r-any", "enabled": true, "kinds": [], "efforts": [], "gates": [], "role": "any" }
        ]}
    }));
    // No effortClass: the deep rule cannot match, the any-effort one does.
    let (arguments, _) = routed(&core, json!({ "tasks": ["x"], "kind": "code" })).expect("a match");
    assert_eq!(arguments["role"], json!("any"));
    // effortClass deep: the deep rule wins; the snake_case alias reads the same.
    for key in ["effortClass", "effort_class"] {
        let mut call = Map::new();
        call.insert("tasks".into(), json!(["x"]));
        call.insert("kind".into(), json!("code"));
        call.insert(key.into(), json!("deep"));
        let (arguments, _) = resolve_routing_rule(&core, &call, None)
            .expect("routing")
            .expect("a match");
        assert_eq!(arguments["role"], json!("deep"), "{key}");
    }
    // A standard effort skips the deep rule and lands on the open one.
    let (arguments, _) = routed(
        &core,
        json!({ "tasks": ["x"], "kind": "code", "effortClass": "standard" }),
    )
    .expect("a match");
    assert_eq!(arguments["role"], json!("any"));
}

#[test]
fn a_rule_for_an_unknown_role_is_skipped() {
    let core = routing_core(json!({
        "maxConcurrent": 4,
        "defaultTimeoutSeconds": 900,
        "roles": [{ "name": "any", "agent": "codex" }],
        "routing": { "rules": [
            { "id": "r-ghost", "enabled": true, "kinds": [], "efforts": [], "gates": [], "role": "ghost" },
            { "id": "r-any", "enabled": true, "kinds": [], "efforts": [], "gates": [], "role": "any" }
        ]}
    }));
    let (_, note) = routed(&core, json!({ "tasks": ["x"], "kind": "code" })).expect("a match");
    assert_eq!(note["rule"], json!("r-any"));
}

#[test]
fn gates_read_the_cached_windows_and_unknown_readings_pass() {
    let core = routing_core(json!({
        "maxConcurrent": 4,
        "defaultTimeoutSeconds": 900,
        "roles": [
            { "name": "expert", "agent": "claude", "model": "opus" },
            { "name": "any", "agent": "codex" }
        ],
        "routing": { "rules": [
            { "id": "r-gated", "enabled": true, "kinds": [], "efforts": [], "gates": [{ "agent": "claude", "window": "opus", "below": 50 }], "role": "expert" },
            { "id": "r-any", "enabled": true, "kinds": [], "efforts": [], "gates": [], "role": "any" }
        ]}
    }));
    let call = json!({ "tasks": ["x"], "kind": "code", "effortClass": "deep" });

    // No fitness pushed yet: the gate passes on an unknown reading.
    let (arguments, _) = routed(&core, call.clone()).expect("a match");
    assert_eq!(arguments["role"], json!("expert"));

    // Opus at 40% passes a below-50 gate; the other windows do not matter.
    core.set_agent_fitness(
        "claude",
        json!({ "worst": "week", "used": 70, "rateLimited": false,
                "windows": { "5h": 10, "week": 70, "opus": 40 } }),
    );
    let (arguments, _) = routed(&core, call.clone()).expect("a match");
    assert_eq!(arguments["role"], json!("expert"), "opus is at 40%");

    // Opus at 60% fails the gate even though the worst window is another one.
    core.set_agent_fitness(
        "claude",
        json!({ "worst": "week", "used": 70, "rateLimited": false,
                "windows": { "5h": 10, "week": 70, "opus": 60 } }),
    );
    let (arguments, _) = routed(&core, call.clone()).expect("a match");
    assert_eq!(
        arguments["role"],
        json!("any"),
        "the gate held the expert rule back"
    );

    // An older snapshot without the per-window table reads its worst window when named.
    core.set_agent_fitness(
        "claude",
        json!({ "worst": "opus", "used": 90, "rateLimited": false }),
    );
    let (arguments, _) = routed(&core, call.clone()).expect("a match");
    assert_eq!(arguments["role"], json!("any"), "worst = opus at 90%");
    core.set_agent_fitness(
        "claude",
        json!({ "worst": "week", "used": 90, "rateLimited": false }),
    );
    let (arguments, _) = routed(&core, call.clone()).expect("a match");
    assert_eq!(
        arguments["role"],
        json!("expert"),
        "opus is unknown here, so it passes"
    );
}

#[test]
fn an_explicit_role_or_model_wins_over_the_rules() {
    let core = routing_core(json!({
        "maxConcurrent": 4,
        "defaultTimeoutSeconds": 900,
        "roles": [{ "name": "any", "agent": "codex" }],
        "routing": { "rules": [
            { "id": "r-any", "enabled": true, "kinds": [], "efforts": [], "gates": [], "role": "any" }
        ]}
    }));
    for call in [
        json!({ "tasks": ["x"], "kind": "code", "role": "any" }),
        json!({ "tasks": ["x"], "kind": "code", "model": "gpt-6-astra" }),
    ] {
        assert!(
            routed(&core, call).is_none(),
            "an explicit choice skips the rules"
        );
    }
    // No kind, no rules: nothing to match on.
    assert!(routed(&core, json!({ "tasks": ["x"] })).is_none());
    assert!(routed(&Core::default(), json!({ "tasks": ["x"], "kind": "code" })).is_none());
}

#[test]
fn an_unknown_kind_or_effort_class_is_refused() {
    let core = Core::default();
    for (key, value) in [("kind", "wander"), ("effortClass", "endless")] {
        let mut arguments = Map::new();
        arguments.insert("tasks".into(), json!(["x"]));
        arguments.insert(key.into(), json!(value));
        let error = resolve_routing_rule(&core, &arguments, None).expect_err("refused");
        assert!(error.contains(key), "{error}");
    }
}

#[test]
fn allow_opus_off_keeps_rules_away_from_opus_roles() {
    let settings = |allow: bool| {
        json!({
            "maxConcurrent": 4,
            "defaultTimeoutSeconds": 900,
            "roles": [
                { "name": "expert", "agent": "claude", "model": "claude-opus-4" },
                { "name": "any", "agent": "codex" }
            ],
            "routing": {
                "allowOpusOnDeep": allow,
                "rules": [
                    { "id": "r-expert", "enabled": true, "kinds": [], "efforts": [], "gates": [], "role": "expert" },
                    { "id": "r-any", "enabled": true, "kinds": [], "efforts": [], "gates": [], "role": "any" }
                ]
            }
        })
    };
    let call = json!({ "tasks": ["x"], "kind": "code" });
    let (arguments, _) = routed(&routing_core(settings(true)), call.clone()).expect("a match");
    assert_eq!(arguments["role"], json!("expert"));
    let (arguments, _) = routed(&routing_core(settings(false)), call.clone()).expect("a match");
    assert_eq!(
        arguments["role"],
        json!("any"),
        "opus is off the rules' table"
    );
}

#[test]
fn the_critical_threshold_moves_with_the_routing_settings() {
    let settings = |threshold: f64| {
        json!({
            "maxConcurrent": 4,
            "defaultTimeoutSeconds": 900,
            "roles": [
                { "name": "writer", "agent": "claude", "fallback": "typist" },
                { "name": "typist", "agent": "codex" }
            ],
            "routing": { "criticalThreshold": threshold }
        })
    };
    let fitness = |core: &Core| {
        core.set_agent_fitness(
            "claude",
            json!({ "worst": "week", "used": 60, "rateLimited": false }),
        );
        core.set_agent_fitness(
            "codex",
            json!({ "worst": "week", "used": 10, "rateLimited": false }),
        );
    };
    let mut call = Map::new();
    call.insert("role".into(), json!("writer"));

    let core = routing_core(settings(80.0));
    fitness(&core);
    let (_, note) = resolve_role(&core, &call, None)
        .expect("role")
        .expect("resolved");
    assert!(note.is_none(), "60% is not critical at 80: {note:?}");

    let core = routing_core(settings(50.0));
    fitness(&core);
    let (resolved, note) = resolve_role(&core, &call, None)
        .expect("role")
        .expect("resolved");
    assert_eq!(resolved["agent"], json!("codex"), "60% is critical at 50");
    assert_eq!(note.expect("a fallback note")["verdict"], json!("fallback"));
}

#[test]
fn both_providers_critical_blocks_or_runs_with_a_note_as_configured() {
    let exhausted = |core: &Core| {
        core.set_agent_fitness(
            "claude",
            json!({ "worst": "week", "used": 95, "rateLimited": false }),
        );
        core.set_agent_fitness(
            "codex",
            json!({ "worst": "week", "used": 88, "rateLimited": false }),
        );
    };
    let delegate = |core: &Core| {
        let mut arguments = Map::new();
        arguments.insert("tasks".into(), json!(["something"]));
        arguments.insert("cwd".into(), json!("Z:/alethe-test/missing"));
        call_tool(core, "alethe_delegate", &arguments, None)
    };
    // Asking for the more strained side makes the headroom hint name the other one.
    let delegate_claude = |core: &Core| {
        let mut arguments = Map::new();
        arguments.insert("tasks".into(), json!(["something"]));
        arguments.insert("cwd".into(), json!("Z:/alethe-test/missing"));
        arguments.insert("agent".into(), json!("claude"));
        call_tool(core, "alethe_delegate", &arguments, None)
    };

    let blocking = routing_core(json!({
        "maxConcurrent": 4, "defaultTimeoutSeconds": 900,
        "routing": { "onBothCritical": "block" }
    }));
    exhausted(&blocking);
    let error = delegate(&blocking).expect_err("blocked");
    assert!(error.contains("both providers"), "{error}");

    let cheapest = routing_core(json!({
        "maxConcurrent": 4, "defaultTimeoutSeconds": 900,
        "routing": { "onBothCritical": "run-cheapest" }
    }));
    exhausted(&cheapest);
    let result = delegate(&cheapest).expect("runs anyway");
    let id = result["jobs"][0]["id"].as_str().expect("a job id");
    let inner = guard(&cheapest.inner);
    let note = inner.jobs[id].routing.as_ref().expect("a routing note");
    assert_eq!(note["verdict"], json!("both-critical"));
    assert_eq!(note["policy"], json!("run-cheapest"));

    // The default ("ask") runs too; the planner hears it through the headroom hint.
    let asking = routing_core(json!({ "maxConcurrent": 4, "defaultTimeoutSeconds": 900 }));
    exhausted(&asking);
    let result = delegate_claude(&asking).expect("runs, with a hint");
    assert_eq!(result["headroomHint"]["bothStrained"], json!(true));

    // One provider unknown is not "both critical": block does not fire.
    let half_known = routing_core(json!({
        "maxConcurrent": 4, "defaultTimeoutSeconds": 900,
        "routing": { "onBothCritical": "block" }
    }));
    half_known.set_agent_fitness(
        "codex",
        json!({ "worst": "week", "used": 88, "rateLimited": false }),
    );
    delegate(&half_known).expect("claude unknown is not critical");
}

#[test]
fn a_rule_routed_worker_carries_the_rule_note() {
    let core = routing_core(json!({
        "maxConcurrent": 4,
        "defaultTimeoutSeconds": 900,
        "roles": [{ "name": "scout", "agent": "claude", "model": "haiku" }],
        "routing": { "rules": [
            { "id": "r1", "enabled": true, "kinds": ["research"], "efforts": [], "gates": [], "role": "scout" }
        ]}
    }));
    let mut arguments = Map::new();
    arguments.insert("tasks".into(), json!(["map the flags"]));
    arguments.insert("cwd".into(), json!("Z:/alethe-test/missing"));
    arguments.insert("kind".into(), json!("research"));
    let result = call_tool(&core, "alethe_delegate", &arguments, None).expect("delegated");
    let id = result["jobs"][0]["id"].as_str().expect("a job id");
    let inner = guard(&core.inner);
    let job = &inner.jobs[id];
    assert_eq!(job.role.as_deref(), Some("scout"));
    assert_eq!(job.agent, "claude", "the role set the agent");
    assert_eq!(
        job.routing.as_ref().expect("a routing note"),
        &json!({ "verdict": "rule", "rule": "r1", "role": "scout" })
    );
}

#[test]
fn settings_without_routing_get_the_defaults() {
    let settings: OrchestrationSettings =
        serde_json::from_value(json!({ "maxConcurrent": 4, "defaultTimeoutSeconds": 900 }))
            .expect("older settings");
    assert_eq!(settings.routing.preset, "balanced");
    assert!(settings.routing.rules.is_empty());
    assert_eq!(
        settings.routing.critical_threshold,
        DEFAULT_CRITICAL_THRESHOLD
    );
    assert!(settings.routing.allow_opus_on_deep);
    assert_eq!(settings.routing.on_both_critical, "ask");
}
