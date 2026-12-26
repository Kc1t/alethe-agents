use serde_json::json;

use super::common::{call, rpc, settings, shell_core, silent_launcher};
use super::orchestrator_core::{handle_mcp_body, Core, RuleSet};

#[test]
fn the_core_serves_the_shipped_rules_until_the_app_injects_its_own() {
    let core = Core::default();
    let names: Vec<String> = core.rule_sets().into_iter().map(|set| set.name).collect();
    assert_eq!(
        names,
        vec!["General", "Backend", "Frontend", "Review", "Research"]
    );

    core.set_rule_sets(vec![RuleSet {
        id: "general".into(),
        name: "Geral".into(),
        text: "minhas regras".into(),
        when: String::new(),
    }]);
    let names: Vec<String> = core.rule_sets().into_iter().map(|set| set.name).collect();
    assert_eq!(
        names,
        vec!["Geral"],
        "the person's list replaces ours entirely"
    );

    core.set_rule_sets(vec![]);
    assert!(
        core.rule_sets().is_empty(),
        "an empty injection is the person's choice and must not fall back to ours"
    );
}

#[test]
fn the_handshake_advertises_every_tool() {
    let core = Core::default();
    let initialized = rpc(&core, 1, "initialize", json!({}));
    assert_eq!(initialized["result"]["serverInfo"]["name"], json!("alethe"));

    let listed = rpc(&core, 2, "tools/list", json!({}));
    let names: Vec<&str> = listed["result"]["tools"]
        .as_array()
        .expect("tools")
        .iter()
        .map(|tool| tool["name"].as_str().expect("name"))
        .collect();

    for expected in [
        "alethe_delegate",
        "alethe_check",
        "alethe_status",
        "alethe_steer",
        "alethe_send",
        "alethe_cancel",
        "alethe_release",
        "alethe_diff",
    ] {
        assert!(names.contains(&expected), "missing {expected} in {names:?}");
    }
}

#[test]
fn the_handshake_tells_the_planner_it_is_inside_alethe() {
    let core = Core::default();
    core.set_launcher(silent_launcher());
    let initialized = rpc(&core, 1, "initialize", json!({}));
    let text = initialized["result"]["instructions"]
        .as_str()
        .expect("server instructions");

    assert!(text.contains("inside Alethe"), "{text}");
    assert!(text.contains("alethe_delegate"), "{text}");
    assert!(text.contains("Workers available now: codex."), "{text}");
    assert!(text.contains("Up to 4 run at once"), "{text}");
}

#[test]
fn with_no_worker_configured_the_instructions_say_delegation_will_fail() {
    let core = Core::default();
    let initialized = rpc(&core, 1, "initialize", json!({}));
    let text = initialized["result"]["instructions"]
        .as_str()
        .expect("server instructions");

    assert!(!text.contains("Workers available now"), "{text}");
    assert!(text.contains("No worker is configured"), "{text}");
}

#[test]
fn the_guide_tool_answers_in_plain_markdown() {
    let core = Core::default();
    let listed = rpc(&core, 1, "tools/list", json!({}));
    assert!(
        listed["result"]["tools"]
            .as_array()
            .expect("tools")
            .iter()
            .any(|tool| tool["name"] == "alethe_guide"),
        "{listed}"
    );

    let response = rpc(
        &core,
        2,
        "tools/call",
        json!({ "name": "alethe_guide", "arguments": {} }),
    );
    let text = response["result"]["content"][0]["text"]
        .as_str()
        .expect("guide text");
    let opening: String = text.chars().take(80).collect();
    assert!(
        text.starts_with("# "),
        "markdown, not an escaped JSON string: {opening}"
    );
    assert!(text.contains("Preferences"), "{opening}");
    assert!(text.contains("orchestration board"), "{opening}");
}

#[test]
fn the_briefing_names_the_rule_sets_and_says_to_choose_one() {
    let core = Core::default();
    let initialized = rpc(&core, 1, "initialize", json!({}));
    let text = initialized["result"]["instructions"]
        .as_str()
        .expect("instructions");

    assert!(text.contains("General (always applied)"), "{text}");
    assert!(
        text.contains("Backend") && text.contains("Frontend"),
        "{text}"
    );
    assert!(
        text.contains("name the set"),
        "it tells the planner to choose: {text}"
    );

    // With the general set alone there is nothing to choose, so asking for a choice would send the
    // planner looking for names that do not exist.
    core.set_rule_sets(vec![RuleSet {
        id: "general".into(),
        name: "General".into(),
        text: "always".into(),
        when: String::new(),
    }]);
    let alone = instructions_of(&core);
    assert!(alone.contains("General (always applied)"), "{alone}");
    assert!(!alone.contains("name the set"), "nothing to name: {alone}");
    assert!(
        alone.contains("alethe_rules"),
        "reading one still applies: {alone}"
    );
}

#[test]
fn the_briefing_names_come_from_live_state_not_the_defaults() {
    // Proves the section is built from `core.rule_sets()` rather than a hardcoded string: a
    // custom list replaces the shipped names entirely, the same way `the_core_serves_the_shipped_
    // rules_until_the_app_injects_its_own` proves it for `rule_sets()` itself.
    let core = Core::default();
    core.set_rule_sets(vec![
        RuleSet {
            id: "general".into(),
            name: "General".into(),
            text: "g".into(),
            when: String::new(),
        },
        RuleSet {
            id: "db".into(),
            name: "Banco de Dados".into(),
            text: "sql".into(),
            when: String::new(),
        },
    ]);
    let text = instructions_of(&core);
    assert!(text.contains("Banco de Dados"), "{text}");
    assert!(
        !text.contains("Backend"),
        "stale defaults must not leak through: {text}"
    );
}

#[test]
fn with_no_rule_sets_at_all_the_briefing_says_nothing_about_them() {
    let core = Core::default();
    core.set_rule_sets(vec![]);
    let text = instructions_of(&core);
    assert!(!text.contains("Rule sets"), "{text}");
    assert!(!text.contains("General (always applied)"), "{text}");
}

#[test]
fn without_a_general_set_the_briefing_does_not_claim_one_applies() {
    // The core trusts nothing but its own state: General cannot be deleted through the editor,
    // but that invariant lives in the frontend, not here.
    let core = Core::default();
    core.set_rule_sets(vec![RuleSet {
        id: "db".into(),
        name: "Banco de Dados".into(),
        text: "sql".into(),
        when: String::new(),
    }]);
    let text = instructions_of(&core);
    assert!(text.contains("Banco de Dados"), "{text}");
    assert!(!text.contains("General (always applied)"), "{text}");
}

#[test]
fn the_rules_tool_lists_names_and_returns_one_set() {
    let core = Core::default();
    let listed = call(&core, "alethe_rules", json!({}));
    let names = listed["sets"].as_array().expect("names");
    assert!(names.iter().any(|value| value == "Frontend"), "{listed}");

    let one = rpc(
        &core,
        2,
        "tools/call",
        json!({ "name": "alethe_rules", "arguments": { "name": "frontend" } }),
    );
    let text = one["result"]["content"][0]["text"].as_str().expect("text");
    assert!(
        text.starts_with("# Frontend"),
        "plain markdown, not escaped JSON: {text}"
    );
}

#[test]
fn the_rules_tool_refuses_an_unknown_name() {
    let core = Core::default();
    let result = call(&core, "alethe_rules", json!({ "name": "Backhand" }));
    let text = result["error"].as_str().unwrap_or_default();
    assert!(
        text.contains("unknown rule set"),
        "the call must be refused: {result}"
    );
    assert!(
        text.contains("Backend"),
        "the refusal lists what exists: {text}"
    );
}

fn instructions_of(core: &Core) -> String {
    rpc(core, 1, "initialize", json!({}))["result"]["instructions"]
        .as_str()
        .expect("server instructions")
        .to_string()
}

#[test]
fn the_instructions_send_questions_about_alethe_to_the_guide() {
    let core = Core::default();
    let text = instructions_of(&core);
    assert!(text.contains("alethe_guide"), "{text}");
}

#[test]
fn the_instructions_teach_shells_only_where_they_exist() {
    let bare = instructions_of(&Core::default());
    assert!(!bare.contains("alethe_open_shell"), "{bare}");

    let (core, _) = shell_core();
    let text = instructions_of(&core);
    assert!(text.contains("alethe_open_shell"), "{text}");
    assert!(text.contains("in two ways"), "{text}");
    assert!(text.contains("up -d"), "{text}");
}

#[test]
fn a_notification_gets_no_response_body() {
    let core = Core::default();
    let body = r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#;
    assert!(handle_mcp_body(&core, body, None).is_none());
}

#[test]
fn the_briefing_says_when_each_set_fits_and_carries_the_persons_instructions() {
    let core = Core::default();
    core.set_rule_sets(vec![
        RuleSet {
            id: "general".into(),
            name: "General".into(),
            text: "always".into(),
            when: String::new(),
        },
        RuleSet {
            id: "db".into(),
            name: "Database".into(),
            text: "sql".into(),
            when: "Schema changes and queries.".into(),
        },
    ]);
    let plain = instructions_of(&core);
    assert!(
        plain.contains("- Database: Schema changes and queries."),
        "{plain}"
    );
    assert!(!plain.contains("own instructions"), "{plain}");

    core.apply_settings(settings(json!({
        "maxConcurrent": 2,
        "defaultTimeoutSeconds": 60,
        "plannerInstructions": "  State the plan in one line first.  "
    })));
    let text = instructions_of(&core);
    assert!(
        text.contains(
            "own instructions for you as a planner:\nState the plan in one line first.\n"
        ),
        "{text}"
    );
}
