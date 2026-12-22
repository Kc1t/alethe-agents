use super::*;
use crate::orchestrator_core::{handle_mcp_body, Core, Planner};

fn settings(workspace_control: bool) -> crate::orchestrator_core::OrchestrationSettings {
    serde_json::from_value(json!({
        "maxConcurrent": 4,
        "defaultTimeoutSeconds": 900,
        "workspaceControl": workspace_control
    }))
    .expect("settings")
}

fn core(enabled: bool) -> Core {
    let core = Core::default();
    core.set_workspace_control(control(&Arc::new(FakeHost::new(shop()))));
    core.apply_settings(settings(enabled));
    core
}

fn listed(core: &Core) -> Vec<String> {
    let body = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }).to_string();
    let reply = handle_mcp_body(core, &body, Some("pty-me")).expect("a reply");
    let reply: Value = serde_json::from_str(&reply).expect("json");
    reply["result"]["tools"]
        .as_array()
        .expect("tools")
        .iter()
        .filter_map(|tool| tool["name"].as_str().map(ToOwned::to_owned))
        .collect()
}

fn called(core: &Core, planner: Option<&str>, name: &str) -> Value {
    let body = json!({
        "jsonrpc": "2.0", "id": 1, "method": "tools/call",
        "params": { "name": name, "arguments": {} }
    })
    .to_string();
    let reply = handle_mcp_body(core, &body, planner).expect("a reply");
    serde_json::from_str::<Value>(&reply).expect("json")["result"].clone()
}

#[test]
fn the_tools_exist_only_while_the_person_allows_them() {
    let names: Vec<String> = tools()
        .iter()
        .filter_map(|tool| tool["name"].as_str().map(ToOwned::to_owned))
        .collect();
    assert_eq!(names.len(), 15);

    let off = core(false);
    assert!(names.iter().all(|name| !listed(&off).contains(name)));
    let refused = called(&off, Some("pty-me"), "alethe_terminals");
    assert_eq!(refused["isError"], true);
    assert_eq!(
        refused["content"][0]["text"],
        "error: unknown tool alethe_terminals"
    );

    let on = core(true);
    assert!(names.iter().all(|name| listed(&on).contains(name)));
    let answer = called(&on, Some("pty-me"), "alethe_terminals");
    assert!(answer["isError"].is_null(), "{answer}");
    assert_eq!(on.live_workers("pty-me"), 0);
}

#[test]
fn only_an_agent_in_alethe_can_call_them() {
    let refused = called(&core(true), None, "alethe_terminals");
    assert_eq!(
        refused["content"][0]["text"],
        "error: only an agent running in an Alethe terminal can use alethe_terminals"
    );
}

#[test]
fn every_listed_tool_is_implemented() {
    let host = Arc::new(FakeHost::new(shop()));
    for tool in tools() {
        let name = tool["name"].as_str().expect("name");
        let answer = call(&control(&host), name, json!({}));
        assert!(
            !answer
                .as_ref()
                .is_err_and(|error| error.starts_with("unknown tool")),
            "{name}: {answer:?}"
        );
    }
}

#[test]
fn lists_projects_with_what_each_terminal_is_doing() {
    let host = Arc::new(FakeHost::new(shop()));
    let answer = call(&control(&host), "alethe_terminals", json!({})).expect("list");
    let project = &answer["projects"][0];
    assert_eq!(project["projectId"], "p1");
    assert_eq!(
        project["grids"],
        json!([{ "gridId": "g1", "name": "Checkout" }])
    );
    assert_eq!(
        project["terminals"][0],
        json!({
            "terminalId": "me", "title": "Lead", "agent": "codex", "state": "running",
            "activity": "working", "quietSeconds": 0, "you": true
        })
    );
    assert_eq!(
        project["terminals"][1],
        json!({
            "terminalId": "idle", "title": "API", "agent": "claude", "state": "running",
            "activity": "idle", "quietSeconds": 1800, "memoryMB": 400, "gridId": "g1"
        })
    );
    assert_eq!(
        project["terminals"][2],
        json!({
            "terminalId": "asleep", "title": "Docs", "agent": "claude", "state": "suspended"
        })
    );
    // The app finds the conversation with these, and no answer carries them.
    let asleep = &shop().projects[0].terminals[2];
    assert_eq!(asleep.session_id.as_deref(), Some("session-9"));
    assert_eq!(asleep.cwd.as_deref(), Some("/work/shop/docs"));
}

#[test]
fn a_new_terminal_runs_the_callers_agent_unless_told_otherwise() {
    let host = Arc::new(FakeHost::new(shop()));
    let control = control(&host);
    let answer = call(
        &control,
        "alethe_open_terminal",
        json!({ "project": "shop", "grid": "checkout", "message": " fix it ", "model": "big" }),
    )
    .expect("opened");
    assert_eq!(answer["terminalId"], "t-new");
    assert_eq!(answer["projectId"], "p1");
    assert_eq!(
        host.opened.lock().expect("opened").clone(),
        Some(OpenTerminal {
            project_id: "p1".into(),
            agent: "codex".into(),
            message: Some(control.signed(
                &shop(),
                "fix it",
                &Caller {
                    id: "pty-me".into(),
                    agent: None,
                    request: None
                }
            )),
            title: None,
            model: Some("big".into()),
            grid_id: Some("g1".into()),
        })
    );

    for (arguments, expected) in [
        (
            json!({ "project": "p1", "agent": "nope" }),
            "unknown agent nope: use one of claude, codex, shell",
        ),
        (
            json!({ "project": "p1", "agent": "shell", "model": "big" }),
            "model must be one word, and only claude and codex take it",
        ),
        (
            json!({ "project": "p1", "model": "--dangerous" }),
            "model must be one word, and only claude and codex take it",
        ),
        (
            json!({ "project": "nowhere" }),
            "unknown project nowhere: call alethe_terminals, or alethe_open_project with its folder",
        ),
        (json!({}), "missing project"),
    ] {
        let refused = call(&control, "alethe_open_terminal", arguments);
        assert_eq!(refused, Err(expected.to_string()));
    }
}

/// The model is an argument of a program that Windows may start through `cmd.exe`.
#[test]
fn only_a_model_name_reaches_the_command_line() {
    let host = Arc::new(FakeHost::new(shop()));
    let control = control(&host);
    let open = |model: &str| {
        let arguments = json!({ "project": "p1", "model": model });
        call(&control, "alethe_open_terminal", arguments)
    };
    for model in [
        "opus",
        "claude-opus-4-1@20250805",
        "sonnet[1m]",
        "openai/gpt-5.1",
    ] {
        assert!(open(model).is_ok(), "{model}");
    }
    for model in [
        "x&calc", "x|calc", "%PATH%", "x^y", "a\"b", "a'b", "$(id)", "a;b", "a\nb", "[1m]",
    ] {
        assert!(open(model).is_err(), "{model}");
    }
}

#[test]
fn a_chat_planner_gets_its_own_agent_and_a_linked_computer_gets_claude() {
    let core = core(true);
    let host = Arc::new(FakeHost::new(shop()));
    core.set_workspace_control(control(&host));
    core.register_planner(Planner {
        id: "chat-1".into(),
        label: "Chat".into(),
        agent: "codex".into(),
        cwd: None,
    });
    let arguments = json!({ "project": "p1" });
    let arguments = arguments.as_object().expect("arguments");
    core.call_workspace_tool("alethe_open_terminal", arguments, Some("chat-1"), None)
        .expect("handled")
        .expect("opened");
    let agent = |host: &FakeHost| {
        let opened = host.opened.lock().expect("opened");
        opened.as_ref().map(|request| request.agent.clone())
    };
    assert_eq!(agent(&host).as_deref(), Some("codex"));

    control(&host)
        .call_from_linked_computer("l1", "alethe_open_terminal", arguments)
        .expect("opened");
    assert_eq!(agent(&host).as_deref(), Some("claude"));
}

#[test]
fn resumes_only_what_is_not_running() {
    let host = Arc::new(FakeHost::new(shop()));
    let control = control(&host);
    let resume = |id: &str| {
        call(
            &control,
            "alethe_resume_terminal",
            json!({ "terminalId": id }),
        )
    };
    assert_eq!(resume("idle"), Err("it is already running".to_string()));
    assert_eq!(
        resume("gone"),
        Err("unknown terminal gone: call alethe_terminals for the current ids".to_string())
    );
    let answer = resume("asleep").expect("resumed");
    assert_eq!(answer["state"], "running");
    assert_eq!(answer["activity"], "starting");
    assert_eq!(host.calls(), ["resume asleep"]);
}
