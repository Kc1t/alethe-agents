use serde_json::{json, Value};

use super::common::{call_as, settings, workspace};
use super::orchestrator_core::{Core, OrchestrationSettings, Planner};

// A role falls back to the role it names when its provider is running out (#268).
fn roles_with_fallbacks() -> OrchestrationSettings {
    settings(json!({
        "roles": [
            {
                "name": "executor-t2",
                "agent": "claude",
                "model": "claude-opus-5-5",
                "effort": "high",
                "readOnly": false,
                "timeoutSeconds": 600,
                "fallback": "executor-codex"
            },
            {
                "name": "executor-codex",
                "agent": "codex",
                "model": "gpt-6.1-sol",
                "effort": "medium",
                "readOnly": false,
                "timeoutSeconds": 900
            },
            {
                "name": "reviewer",
                "agent": "codex",
                "model": "gpt-6.1-sol",
                "effort": "medium",
                "readOnly": true,
                "timeoutSeconds": 600,
                "fallback": "executor-t2"
            }
        ],
        "maxConcurrent": 4,
        "defaultTimeoutSeconds": 900
    }))
}

fn quota(core: &Core, claude: u32, codex: u32) {
    core.set_agent_fitness(
        "claude",
        json!({ "worst": "5h", "used": claude, "rateLimited": false }),
    );
    core.set_agent_fitness(
        "codex",
        json!({ "worst": "week", "used": codex, "rateLimited": false }),
    );
}

fn delegate_role(core: &Core, dir: &std::path::Path, role: &str) -> (Value, Value) {
    delegate_role_as(core, dir, role, None)
}

fn delegate_role_as(
    core: &Core,
    dir: &std::path::Path,
    role: &str,
    planner: Option<&str>,
) -> (Value, Value) {
    let delegated = call_as(
        core,
        planner,
        "alethe_delegate",
        json!({ "tasks": ["do the work"], "cwd": dir.to_string_lossy(), "role": role }),
    );
    let snapshot = core.snapshot();
    let job = snapshot["jobs"]
        .as_array()
        .and_then(|jobs| jobs.last())
        .cloned()
        .unwrap_or(Value::Null);
    (delegated, job)
}

#[test]
fn a_role_falls_back_when_its_provider_is_running_out() {
    let dir = workspace("role-fallback");
    let core = Core::default();
    core.apply_settings(roles_with_fallbacks());
    quota(&core, 86, 20);

    let (delegated, job) = delegate_role(&core, &dir, "executor-t2");
    assert_eq!(delegated["timeoutSeconds"], json!(900), "{delegated}");
    assert_eq!(
        job["role"], "executor-t2",
        "the planner's role is kept: {job}"
    );
    assert_eq!(job["agent"], "codex", "{job}");
    assert_eq!(job["model"], "gpt-6.1-sol", "{job}");
    assert_eq!(job["effort"], "medium", "{job}");
    assert_eq!(
        job["routing"],
        json!({
            "verdict": "fallback",
            "from": "executor-t2",
            "to": "executor-codex",
            "agent": "claude",
            "window": "5h",
            "used": 86.0
        }),
        "{job}"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_role_runs_as_configured_unless_its_fallback_has_room() {
    let dir = workspace("role-no-fallback");
    let core = Core::default();
    core.apply_settings(roles_with_fallbacks());

    quota(&core, 50, 20);
    let (_, below) = delegate_role(&core, &dir, "executor-t2");
    assert_eq!(below["agent"], "claude", "below the threshold: {below}");

    quota(&core, 86, 90);
    let (_, both) = delegate_role(&core, &dir, "executor-t2");
    assert_eq!(both["agent"], "claude", "both running out: {both}");
    assert_eq!(both["model"], "claude-opus-5-5", "{both}");

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_read_only_role_never_falls_back_to_a_writable_one() {
    let dir = workspace("role-fallback-read-only");
    let core = Core::default();
    core.apply_settings(roles_with_fallbacks());
    quota(&core, 10, 95);

    let (_, job) = delegate_role(&core, &dir, "reviewer");
    assert_eq!(job["agent"], "codex", "{job}");
    assert_eq!(job["readOnly"], true, "{job}");
    assert_ne!(
        job["routing"]["verdict"], "fallback",
        "a read-only role was run writable: {job}"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn the_headroom_hint_reads_the_agent_a_role_runs_on() {
    let dir = workspace("role-headroom-hint");
    let core = Core::default();
    // No fallback configured for this one, so the hint is all the planner gets.
    core.apply_settings(settings(json!({
        "roles": [{
            "name": "executor-t2",
            "agent": "claude",
            "model": "claude-opus-5-5",
            "effort": null,
            "readOnly": false,
            "timeoutSeconds": null
        }],
        "maxConcurrent": 4,
        "defaultTimeoutSeconds": 900
    })));
    quota(&core, 86, 20);

    let (delegated, job) = delegate_role(&core, &dir, "executor-t2");
    assert_eq!(job["agent"], "claude", "{job}");
    assert_eq!(
        delegated["headroomHint"]["agent"], "codex",
        "the hint has to be about claude, the agent this role runs on: {delegated}"
    );
    assert_eq!(job["routing"]["verdict"], "ignored", "{job}");

    let _ = std::fs::remove_dir_all(&dir);
}

// A role name means the row for the orchestrator that delegates, else the row for any (#276).
fn roles_per_orchestrator() -> OrchestrationSettings {
    settings(json!({
        "roles": [
            {
                "name": "executor-t2",
                "orchestrator": "claude",
                "agent": "claude",
                "model": "claude-opus-5-5",
                "fallback": "spare"
            },
            {
                "name": "executor-t2",
                "orchestrator": "codex",
                "agent": "codex",
                "model": "gpt-6.1-sol",
                "fallback": "spare"
            },
            { "name": "reviewer", "agent": "codex", "model": "gpt-6-astra", "readOnly": true },
            {
                "name": "scout",
                "orchestrator": "claude",
                "agent": "claude",
                "model": "claude-sonnet-5-5"
            },
            { "name": "scout", "agent": "codex", "model": "gpt-6-astra" },
            { "name": "spare", "orchestrator": "claude", "agent": "codex", "model": "gpt-6-spare" },
            {
                "name": "spare",
                "orchestrator": "codex",
                "agent": "claude",
                "model": "claude-haiku-5"
            }
        ],
        "maxConcurrent": 4,
        "defaultTimeoutSeconds": 900
    }))
}

fn with_planners(core: &Core) {
    for agent in ["claude", "codex"] {
        core.register_planner(Planner {
            id: format!("{agent}-pane"),
            label: agent.to_string(),
            agent: agent.to_string(),
            cwd: None,
            orchestrate: false,
        });
    }
}

#[test]
fn a_role_runs_as_the_row_for_the_orchestrator_that_delegates() {
    let dir = workspace("role-per-orchestrator");
    let core = Core::default();
    core.apply_settings(roles_per_orchestrator());
    with_planners(&core);

    let (_, claude) = delegate_role_as(&core, &dir, "executor-t2", Some("claude-pane"));
    assert_eq!(claude["agent"], "claude", "{claude}");
    assert_eq!(claude["model"], "claude-opus-5-5", "{claude}");
    let (_, codex) = delegate_role_as(&core, &dir, "executor-t2", Some("codex-pane"));
    assert_eq!(codex["agent"], "codex", "{codex}");
    assert_eq!(codex["model"], "gpt-6.1-sol", "{codex}");

    // A role with only a row for any orchestrator is the same for every planner.
    for planner in [Some("claude-pane"), Some("codex-pane"), None] {
        let (_, job) = delegate_role_as(&core, &dir, "reviewer", planner);
        assert_eq!(job["model"], "gpt-6-astra", "{planner:?}: {job}");
    }

    // A row for another orchestrator is not this planner's: it gets the row for any.
    let (_, scout) = delegate_role_as(&core, &dir, "scout", Some("codex-pane"));
    assert_eq!(scout["agent"], "codex", "{scout}");
    assert_eq!(scout["model"], "gpt-6-astra", "{scout}");
    let (_, scout) = delegate_role_as(&core, &dir, "scout", Some("claude-pane"));
    assert_eq!(scout["model"], "claude-sonnet-5-5", "{scout}");

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_role_with_no_row_for_the_planner_is_refused() {
    let dir = workspace("role-per-orchestrator-refused");
    let core = Core::default();
    core.apply_settings(roles_per_orchestrator());
    with_planners(&core);
    let cwd = dir.to_string_lossy().into_owned();

    // No planner, or one Alethe does not know, only reaches the rows for any orchestrator.
    for planner in [None, Some("unregistered-pane")] {
        let refused = call_as(
            &core,
            planner,
            "alethe_delegate",
            json!({ "tasks": ["anything"], "cwd": cwd, "role": "executor-t2" }),
        );
        assert_eq!(
            refused["error"], "error: unknown role executor-t2; configured roles: reviewer, scout",
            "{planner:?}"
        );
    }
    let unknown = call_as(
        &core,
        Some("claude-pane"),
        "alethe_delegate",
        json!({ "tasks": ["anything"], "cwd": cwd, "role": "auditor" }),
    );
    assert_eq!(
        unknown["error"],
        "error: unknown role auditor; configured roles: executor-t2, reviewer, scout, spare",
        "each name once"
    );
    assert_eq!(core.snapshot()["jobs"].as_array().map(Vec::len), Some(0));

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_fallback_name_resolves_for_the_orchestrator_that_delegates() {
    let dir = workspace("role-fallback-per-orchestrator");
    let core = Core::default();
    core.apply_settings(roles_per_orchestrator());
    with_planners(&core);

    quota(&core, 90, 10);
    let (_, claude) = delegate_role_as(&core, &dir, "executor-t2", Some("claude-pane"));
    assert_eq!(claude["agent"], "codex", "{claude}");
    assert_eq!(claude["model"], "gpt-6-spare", "{claude}");
    assert_eq!(claude["routing"]["to"], "spare", "{claude}");

    quota(&core, 10, 90);
    let (_, codex) = delegate_role_as(&core, &dir, "executor-t2", Some("codex-pane"));
    assert_eq!(codex["agent"], "claude", "{codex}");
    assert_eq!(codex["model"], "claude-haiku-5", "{codex}");
    assert_eq!(codex["routing"]["to"], "spare", "{codex}");

    let _ = std::fs::remove_dir_all(&dir);
}

// Fallbacks between a row for one orchestrator and a row for any (#276).
fn fallbacks_across_rows() -> OrchestrationSettings {
    settings(json!({
        "roles": [
            {
                "name": "lead",
                "orchestrator": "claude",
                "agent": "claude",
                "model": "claude-opus-5-5",
                "fallback": "backup"
            },
            { "name": "backup", "agent": "codex", "model": "gpt-6-backup" },
            { "name": "auditor", "agent": "claude", "model": "claude-sonnet-5-5", "fallback": "helper" },
            { "name": "helper", "orchestrator": "codex", "agent": "codex", "model": "gpt-6-helper" },
            { "name": "helper", "agent": "codex", "model": "gpt-6-helper-any" },
            {
                "name": "inspector",
                "orchestrator": "claude",
                "agent": "codex",
                "model": "gpt-6-astra",
                "readOnly": true,
                "fallback": "writer"
            },
            { "name": "writer", "orchestrator": "claude", "agent": "claude", "model": "claude-haiku-5" }
        ],
        "maxConcurrent": 4,
        "defaultTimeoutSeconds": 900
    }))
}

#[test]
fn a_row_for_one_orchestrator_falls_back_to_the_row_for_any() {
    let dir = workspace("role-fallback-to-any");
    let core = Core::default();
    core.apply_settings(fallbacks_across_rows());
    with_planners(&core);
    quota(&core, 90, 10);

    let (_, job) = delegate_role_as(&core, &dir, "lead", Some("claude-pane"));
    assert_eq!(job["agent"], "codex", "{job}");
    assert_eq!(job["model"], "gpt-6-backup", "{job}");
    assert_eq!(job["routing"]["to"], "backup", "{job}");

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_row_for_any_falls_back_to_the_row_for_the_planner() {
    let dir = workspace("role-fallback-from-any");
    let core = Core::default();
    core.apply_settings(fallbacks_across_rows());
    with_planners(&core);
    quota(&core, 90, 10);

    let (_, job) = delegate_role_as(&core, &dir, "auditor", Some("codex-pane"));
    assert_eq!(job["agent"], "codex", "{job}");
    assert_eq!(job["model"], "gpt-6-helper", "{job}");
    assert_eq!(job["routing"]["to"], "helper", "{job}");

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_read_only_row_never_falls_back_to_the_planners_writable_row() {
    let dir = workspace("role-fallback-read-only-row");
    let core = Core::default();
    core.apply_settings(fallbacks_across_rows());
    with_planners(&core);
    quota(&core, 10, 90);

    let (_, job) = delegate_role_as(&core, &dir, "inspector", Some("claude-pane"));
    assert_eq!(job["agent"], "codex", "{job}");
    assert_eq!(job["model"], "gpt-6-astra", "{job}");
    assert_eq!(job["readOnly"], true, "{job}");
    assert_ne!(job["routing"]["verdict"], "fallback", "{job}");

    let _ = std::fs::remove_dir_all(&dir);
}
