use std::sync::Arc;

use serde_json::{json, Value};

use super::common::{call, call_as, rpc, shell_core, workspace, FakeShellHost};
use super::orchestrator_core::Core;

fn tool_names(listed: &Value) -> Vec<String> {
    listed["result"]["tools"]
        .as_array()
        .expect("tools")
        .iter()
        .filter_map(|tool| tool["name"].as_str().map(ToOwned::to_owned))
        .collect()
}

fn open_npm(core: &Core) -> Value {
    call(
        core,
        "alethe_open_shell",
        json!({ "command": "npm run dev", "cwd": "C:\\app" }),
    )
}

#[test]
fn shells_are_offered_only_where_something_can_run_them() {
    let bare = Core::default();
    let names = tool_names(&rpc(&bare, 1, "tools/list", json!({})));
    assert!(
        !names.iter().any(|name| name == "alethe_open_shell"),
        "{names:?}"
    );

    let (core, _) = shell_core();
    let names = tool_names(&rpc(&core, 1, "tools/list", json!({})));
    assert!(
        names.iter().any(|name| name == "alethe_open_shell"),
        "{names:?}"
    );
    assert!(
        names.iter().any(|name| name == "alethe_shell_output"),
        "{names:?}"
    );
}

#[test]
fn opening_a_shell_starts_it_and_lists_it() {
    let (core, host) = shell_core();
    let opened = open_npm(&core);
    assert_eq!(opened["shellId"], "shell-01", "{opened}");
    assert_eq!(opened["status"], "running", "{opened}");
    assert_eq!(
        host.calls.lock().expect("calls")[0],
        "open orchestrator-shell-01 run=1 npm run dev @ C:\\app"
    );
    let listed = &core.snapshot()["shells"][0];
    assert_eq!(listed["name"], "npm", "{listed}");
    assert_eq!(listed["ptyId"], "orchestrator-shell-01", "{listed}");
}

#[test]
fn a_shell_that_fails_to_open_leaves_nothing_behind() {
    let core = Core::default();
    core.set_shell_host(Arc::new(FakeShellHost {
        refuse_open: true,
        ..FakeShellHost::default()
    }));
    let opened = open_npm(&core);
    assert!(
        opened["error"]
            .as_str()
            .unwrap_or_default()
            .contains("does not exist"),
        "{opened}"
    );
    assert_eq!(
        core.snapshot()["shells"].as_array().expect("shells").len(),
        0
    );
}

#[test]
fn the_output_is_the_clean_tail() {
    let (core, host) = shell_core();
    open_npm(&core);
    *host.printed.lock().expect("printed") =
        "\u{1b}[32mcompiled\u{1b}[0m\r\nlistening on :3000\r\n".to_string();
    let read = call(
        &core,
        "alethe_shell_output",
        json!({ "shellId": "shell-01", "lines": 1 }),
    );
    assert_eq!(read["output"], "listening on :3000", "{read}");
    assert_eq!(read["status"], "running", "{read}");
}

#[test]
fn an_unknown_shell_is_refused() {
    let (core, _) = shell_core();
    let read = call(
        &core,
        "alethe_shell_output",
        json!({ "shellId": "shell-99" }),
    );
    assert!(
        read["error"]
            .as_str()
            .unwrap_or_default()
            .contains("unknown shell"),
        "{read}"
    );
}

#[test]
fn an_exit_report_marks_the_shell_exited_and_keeps_what_it_printed() {
    let (core, host) = shell_core();
    open_npm(&core);
    *host.printed.lock().expect("printed") = "Error: port 3000 is taken\r\n".to_string();
    core.shell_exited("shell-01", 1, Some(1));

    let shell = &core.snapshot()["shells"][0];
    assert_eq!(shell["status"], "exited", "{shell}");
    assert_eq!(shell["exitCode"], 1, "{shell}");

    *host.printed.lock().expect("printed") = String::new();
    let read = call(
        &core,
        "alethe_shell_output",
        json!({ "shellId": "shell-01" }),
    );
    assert_eq!(read["output"], "Error: port 3000 is taken", "{read}");
}

#[test]
fn an_exit_report_from_an_earlier_run_is_ignored() {
    let (core, _) = shell_core();
    open_npm(&core);
    core.shell_exited("shell-01", 0, Some(1));
    assert_eq!(core.snapshot()["shells"][0]["status"], "running");
}

#[test]
fn stopping_a_shell_ignores_the_exit_its_own_stop_causes() {
    let (core, host) = shell_core();
    open_npm(&core);
    core.stop_shell("shell-01").expect("stopped");
    core.shell_exited("shell-01", 1, Some(-1073741510));

    let shell = &core.snapshot()["shells"][0];
    assert_eq!(shell["status"], "stopped", "{shell}");
    assert!(host
        .calls
        .lock()
        .expect("calls")
        .contains(&"stop orchestrator-shell-01".to_string()));
}

#[test]
fn restarting_runs_the_same_command_again_as_a_new_run() {
    let (core, host) = shell_core();
    open_npm(&core);
    core.shell_exited("shell-01", 1, Some(1));
    core.restart_shell("shell-01").expect("restarted");

    let calls = host.calls.lock().expect("calls").clone();
    assert!(
        calls.contains(&"stop orchestrator-shell-01".to_string()),
        "{calls:?}"
    );
    assert_eq!(
        calls.last().map(String::as_str),
        Some("open orchestrator-shell-01 run=2 npm run dev @ C:\\app"),
        "{calls:?}"
    );
    let shell = &core.snapshot()["shells"][0];
    assert_eq!(shell["status"], "running", "{shell}");
    assert_eq!(shell["exitCode"], Value::Null, "{shell}");
}

#[test]
fn a_running_shell_cannot_be_removed() {
    let (core, _) = shell_core();
    open_npm(&core);
    assert!(core.remove_shell("shell-01").is_err());
    core.stop_shell("shell-01").expect("stopped");
    core.remove_shell("shell-01").expect("removed");
    assert_eq!(
        core.snapshot()["shells"].as_array().expect("shells").len(),
        0
    );
}

#[test]
fn a_second_open_with_the_same_command_and_cwd_adopts_the_running_shell() {
    let (core, host) = shell_core();
    let first = call_as(
        &core,
        Some("planner-a"),
        "alethe_open_shell",
        json!({ "command": "npm run dev", "cwd": "C:\\app" }),
    );
    assert_eq!(first["shellId"], "shell-01", "{first}");
    assert!(first.get("reused").is_none(), "{first}");

    let second = call_as(
        &core,
        Some("planner-b"),
        "alethe_open_shell",
        json!({ "command": "npm run dev", "cwd": "C:\\app" }),
    );
    assert_eq!(
        second["shellId"], "shell-01",
        "a second call must adopt the same shell: {second}"
    );
    assert_eq!(second["reused"], json!(true), "{second}");

    let calls = host.calls.lock().expect("calls").clone();
    assert_eq!(
        calls
            .iter()
            .filter(|call| call.starts_with("open "))
            .count(),
        1,
        "a second process must not be spawned: {calls:?}"
    );
    let shells = core.snapshot()["shells"]
        .as_array()
        .expect("shells")
        .clone();
    assert_eq!(
        shells.len(),
        1,
        "only one shell must remain in the snapshot"
    );
    assert_eq!(shells[0]["owner"]["kind"], json!("planner"), "{shells:?}");
    assert_eq!(
        shells[0]["owner"]["id"],
        json!("planner-b"),
        "the new planner must adopt the shell: {shells:?}"
    );
}

#[test]
fn a_stopped_shell_is_not_reused_and_a_fresh_one_opens_instead() {
    let (core, host) = shell_core();
    open_npm(&core);
    core.stop_shell("shell-01").expect("stopped");

    let reopened = open_npm(&core);
    assert_eq!(
        reopened["shellId"], "shell-02",
        "a stopped shell must not be reused: {reopened}"
    );
    assert!(reopened.get("reused").is_none(), "{reopened}");

    let calls = host.calls.lock().expect("calls").clone();
    assert_eq!(
        calls
            .iter()
            .filter(|call| call.starts_with("open "))
            .count(),
        2,
        "{calls:?}"
    );
}

#[test]
fn shells_come_back_stopped_after_a_restart_and_keep_counting() {
    let dir = workspace("shell-store");
    let store = dir.join("orchestrator.json");
    let (core, _) = shell_core();
    core.set_store(store.clone());
    open_npm(&core);

    let (reopened, _) = shell_core();
    reopened.set_store(store);
    reopened.restore();
    assert_eq!(reopened.snapshot()["shells"][0]["status"], "stopped");
    let next = call(
        &reopened,
        "alethe_open_shell",
        json!({ "command": "cargo watch", "cwd": "C:\\app" }),
    );
    assert_eq!(next["shellId"], "shell-02", "{next}");

    let _ = std::fs::remove_dir_all(&dir);
}
