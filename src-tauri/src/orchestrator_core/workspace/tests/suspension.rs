use super::super::suspension::{oldest_first, suspension_refusal};
use super::*;

fn idle() -> ControlledTerminal {
    shop().terminal("idle").expect("idle")
}

#[test]
fn an_idle_agent_may_be_suspended_and_the_others_say_why_not() {
    assert_eq!(suspension_refusal(&idle(), "me", 600), None);
    type Change = fn(&mut ControlledTerminal);
    let cases: [(Change, &str); 13] = [
        (
            |t| t.planner_id = Some("me".into()),
            "it is your own terminal",
        ),
        (
            |t| t.is_shell = true,
            "it is a shell, and closing it would lose what runs in it",
        ),
        (|t| t.state = TerminalState::Suspended, "it is not running"),
        (|t| t.activity = Some(Activity::Working), "it is working"),
        (|t| t.activity = Some(Activity::Starting), "it is working"),
        (
            |t| t.activity = Some(Activity::NeedsInput),
            "it is waiting for an answer from the person",
        ),
        (|t| t.is_visible = true, "it is on screen"),
        (
            |t| t.age_seconds = Some(119),
            "it started less than two minutes ago",
        ),
        (
            |t| t.has_pending_message = true,
            "it has not started on its first message, so it may be asking the person something",
        ),
        (
            |t| t.live_workers = 1,
            "workers it delegated have not finished",
        ),
        (
            |t| t.runs_background_command = true,
            "a command it started is still running",
        ),
        (
            |t| t.hides_its_processes = true,
            "it runs inside WSL, so a command it left running could not be seen from here",
        ),
        (
            |t| t.quiet_seconds = Some(599),
            "it was active more recently than the idle time asked for",
        ),
    ];
    for (change, expected) in cases {
        let mut terminal = idle();
        change(&mut terminal);
        assert_eq!(suspension_refusal(&terminal, "me", 600), Some(expected));
    }
}

#[test]
fn the_longest_idle_goes_first() {
    let quiet = |id: &str, seconds: u64| {
        let mut terminal = idle();
        terminal.id = id.into();
        terminal.quiet_seconds = Some(seconds);
        terminal
    };
    let sorted = oldest_first(vec![quiet("b", 5), quiet("a", 5), quiet("c", 9)]);
    let ids: Vec<&str> = sorted.iter().map(|terminal| terminal.id.as_str()).collect();
    assert_eq!(ids, ["c", "a", "b"]);
}

#[test]
fn suspends_the_oldest_and_reports_the_memory_and_the_rest() {
    let host = Arc::new(FakeHost::new(shop()));
    let answer = call(
        &control(&host),
        "alethe_suspend_terminals",
        json!({ "oldest": 2 }),
    )
    .expect("suspended");
    assert_eq!(
        answer,
        json!({
            "suspended": [
                { "terminalId": "idle", "title": "API", "quietSeconds": 1800, "memoryMB": 400 }
            ],
            "freedMB": 400,
            "skipped": [
                {
                    "terminalId": "sh", "title": "Shell",
                    "reason": "it is a shell, and closing it would lose what runs in it"
                },
                { "terminalId": "me", "title": "Lead", "reason": "it is your own terminal" }
            ]
        })
    );
    assert_eq!(host.calls(), ["suspend idle"]);
}

#[test]
fn never_reports_as_suspended_what_did_not_end() {
    let mut host = FakeHost::new(shop());
    host.stuck = vec!["idle".into()];
    let host = Arc::new(host);
    let answer = call(
        &control(&host),
        "alethe_suspend_terminals",
        json!({ "terminalIds": ["idle"] }),
    )
    .expect("answered");
    assert_eq!(answer["suspended"], json!([]));
    assert_eq!(answer["freedMB"], 0);
    assert_eq!(answer["skipped"][0]["terminalId"], "idle");
}

#[test]
fn keeps_an_agent_whose_conversation_would_be_lost() {
    let mut host = FakeHost::new(shop());
    host.resumable = false;
    let host = Arc::new(host);
    let answer = call(
        &control(&host),
        "alethe_suspend_terminals",
        json!({ "terminalIds": ["idle"] }),
    )
    .expect("answered");
    assert_eq!(
        answer["skipped"][0]["reason"],
        "its conversation could not be resumed later"
    );
    assert!(host.calls().is_empty());
}

#[test]
fn asks_for_one_way_of_choosing() {
    let host = Arc::new(FakeHost::new(shop()));
    for arguments in [json!({}), json!({ "oldest": 1, "terminalIds": ["idle"] })] {
        let refused = call(&control(&host), "alethe_suspend_terminals", arguments);
        assert_eq!(
            refused,
            Err("pass either oldest or terminalIds".to_string())
        );
    }
    for arguments in [json!({ "oldest": 0 }), json!({ "terminalIds": [] })] {
        let refused = call(&control(&host), "alethe_suspend_terminals", arguments);
        assert_eq!(refused, Err("ask for at least one terminal".to_string()));
    }
}

#[test]
fn tells_a_command_from_an_mcp_server() {
    for command in [
        "/bin/zsh -c source /home/a/.claude/shell-snapshots/snapshot-zsh-1.sh && npm test",
        r#"C:\Git\bin\bash.exe -c "source C:\Users\a\.claude\shell-snapshots\s.sh && npm test""#,
        "bash -lc npm test",
        "/usr/bin/bash -lc npm test",
        r#""C:\Program Files\PowerShell\7\pwsh.exe" -NoProfile -Command npm test"#,
        r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe -Command npm test",
    ] {
        assert!(runs_background_command([command]), "{command}");
    }
    for command in [
        "node /home/a/mcp/server.js",
        r#"C:\Windows\system32\cmd.exe /d /s /c "npx -y some-mcp""#,
        "bash /home/a/mcp/start.sh",
        "npm exec @playwright/mcp@latest",
        "powershell.exe -File start-mcp.ps1",
    ] {
        assert!(!runs_background_command([command]), "{command}");
    }
}
