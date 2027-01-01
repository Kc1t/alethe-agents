use super::board::orchestration_window_label;
use super::skill_playbooks::{read_playbooks, reset_playbooks, write_playbooks, BUNDLED_PLAYBOOKS};
use super::skill_policy::{skill_policy_value, write_skill_policy};
use super::OrchestrationSettings;
use serde_json::{json, Value};

// One detached board window per orchestration pane, with a label the capability matches (#247).
#[test]
fn a_board_window_label_is_safe_and_matches_its_capability() {
    assert_eq!(
        orchestration_window_label("orchestrator-mWHJe7AX_ilh-tn"),
        "orchestration-orchestrator-mWHJe7AX_ilh-tn"
    );
    assert_eq!(
        orchestration_window_label("../pane id?"),
        "orchestration-___pane_id_"
    );
}

#[test]
fn the_local_skill_policy_carries_preferences_without_mcp() {
    let settings: OrchestrationSettings = serde_json::from_value(json!({
        "maxConcurrent": 3,
        "defaultTimeoutSeconds": 900,
        "skill": {
            "backend": "skill",
            "defaultStrategy": "economy",
            "providerSwitch": "automatic",
            "conserveProvider": "claude",
            "preferredProvider": "kimi"
        }
    }))
    .expect("settings");

    let policy = skill_policy_value(&settings, &Value::Null);
    assert_eq!(policy["backend"], json!("skill"));
    assert_eq!(policy["defaultStrategy"], json!("economy"));
    assert_eq!(policy["conserveProviders"], json!(["claude"]));
    assert_eq!(
        policy["providerOrder"],
        json!(["kimi", "codex", "claude", "agy"])
    );
    assert_eq!(policy["maxConcurrent"], json!(3));
    assert_eq!(policy["onboarded"], json!(false));
}

#[test]
fn the_app_keeps_the_skill_settings_it_does_not_show() {
    let settings: OrchestrationSettings = serde_json::from_value(json!({
        "maxConcurrent": 3,
        "defaultTimeoutSeconds": 900,
        "skill": {
            "backend": "auto",
            "defaultStrategy": "auto",
            "providerSwitch": "ask",
            "preferredProvider": "claude"
        }
    }))
    .expect("settings");
    let saved = json!({
        "version": 1,
        "onboarded": true,
        "backend": "skill",
        "providerOrder": ["agy", "kimi", "claude", "antigravity"],
        "maxWorkers": 6,
        "budget": { "maxCalls": 4 },
        "modelTiers": { "cheap": { "codex": { "effort": "low" } } }
    });

    let policy = skill_policy_value(&settings, &saved);
    assert_eq!(policy["providerOrder"], json!(["claude", "agy", "kimi"]));
    assert_eq!(policy["budget"], json!({ "maxCalls": 4 }));
    assert_eq!(policy["modelTiers"], saved["modelTiers"]);
    assert_eq!(policy["maxWorkers"], json!(6));
    assert_eq!(policy["onboarded"], json!(true));
    assert_eq!(policy["backend"], json!("auto"));
    assert_eq!(policy["maxConcurrent"], json!(3));
}

// The skill has no switch of its own per agent, so one that is off counts as one to spare.
#[test]
fn the_skill_spares_the_agents_that_are_off_for_planners() {
    let policy = |off: Value| {
        let settings: OrchestrationSettings = serde_json::from_value(json!({
            "maxConcurrent": 3,
            "defaultTimeoutSeconds": 900,
            "skill": { "conserveProvider": "claude" },
            "turnedOff": off
        }))
        .expect("settings");
        skill_policy_value(&settings, &json!({ "conserveProviders": ["codex"] }))
    };
    let off = json!(["antigravity", "opencode", "claude", "codex:gpt-5.5"]);
    assert_eq!(policy(off)["conserveProviders"], json!(["claude", "agy"]));
    assert_eq!(policy(json!([]))["conserveProviders"], json!(["claude"]));
}

#[test]
fn an_invalid_local_skill_policy_is_refused_before_writing() {
    let settings: OrchestrationSettings = serde_json::from_value(json!({
        "maxConcurrent": 3,
        "defaultTimeoutSeconds": 900,
        "skill": { "backend": "remote" }
    }))
    .expect("settings");

    assert_eq!(
        write_skill_policy(&settings).unwrap_err(),
        "invalid_orchestrator_skill_policy"
    );
}
fn scratch_playbooks() -> std::path::PathBuf {
    std::env::temp_dir()
        .join(format!("alethe-playbooks-{}", nanoid::nanoid!(8)))
        .join("alethe-playbooks.yaml")
}

#[test]
fn the_bundled_playbooks_stand_in_until_the_person_saves_a_copy() {
    let path = scratch_playbooks();
    let read = read_playbooks(&path).expect("read");
    assert!(!read.custom);
    assert_eq!(read.text, BUNDLED_PLAYBOOKS);

    let saved = write_playbooks(&path, "version: 1\nplaybooks: {}\n").expect("save");
    assert!(saved.custom);
    assert_eq!(saved.text, "version: 1\nplaybooks: {}\n");
    assert!(!path.with_extension("yaml.tmp").exists());

    let again = write_playbooks(&path, "version: 1\nplaybooks: { a: {} }\n").expect("save");
    assert_eq!(again.text, "version: 1\nplaybooks: { a: {} }\n");
    let _ = std::fs::remove_dir_all(path.parent().expect("parent"));
}

#[test]
fn resetting_playbooks_keeps_the_broken_copy_aside() {
    let path = scratch_playbooks();
    write_playbooks(&path, "playbooks: [unclosed\n").expect("save");

    let reset = reset_playbooks(&path).expect("reset");
    assert_eq!(reset.text, BUNDLED_PLAYBOOKS);
    assert_eq!(
        std::fs::read_to_string(path.with_extension("yaml.bak")).expect("backup"),
        "playbooks: [unclosed\n"
    );

    let _ = std::fs::remove_dir_all(path.parent().expect("parent"));
}

#[test]
fn empty_or_oversized_playbooks_are_refused() {
    let path = scratch_playbooks();
    assert_eq!(
        write_playbooks(&path, "  \n").unwrap_err(),
        "invalid_playbooks"
    );
    assert_eq!(
        write_playbooks(&path, &"a".repeat((1 << 20) + 1)).unwrap_err(),
        "invalid_playbooks"
    );
    assert!(!path.exists());
}
