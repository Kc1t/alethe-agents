use std::collections::HashSet;
use std::sync::mpsc::RecvTimeoutError;
use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Value};

use super::bridge::{Pending, Request};
use super::{correct_states, parsed};
use crate::orchestrator_core::workspace::{Activity, ControlledChat, TerminalState, Workspace};

#[test]
fn an_answer_reaches_the_call_that_asked_and_no_other() {
    let pending = Arc::new(Pending::default());
    let answers = Arc::clone(&pending);
    let answered = pending.ask(Duration::from_secs(5), move |id| {
        let id = id.to_string();
        std::thread::spawn(move || {
            answers.answer("someone else", Ok(json!("wrong")));
            answers.answer(&id, Ok(json!("right")));
            answers.answer(&id, Ok(json!("late")));
        });
        Ok(())
    });
    assert_eq!(answered, Ok(Ok(json!("right"))));
}

#[test]
fn a_window_that_never_answers_does_not_hold_the_call_for_good() {
    let pending = Pending::default();
    let answered = pending.ask(Duration::from_millis(10), |_| Ok(()));
    assert_eq!(answered, Err(RecvTimeoutError::Timeout));
    let failed = pending.ask(Duration::from_secs(5), |_| Err("no window".to_string()));
    assert_eq!(failed, Ok(Err("no window".to_string())));
}

#[test]
fn requests_have_the_shape_the_window_reads() {
    let shape = |request: &Request| serde_json::to_value(request).expect("json");
    assert_eq!(shape(&Request::Workspace), json!({ "kind": "workspace" }));
    assert_eq!(
        shape(&Request::OpenTerminal {
            project_id: "p".into(),
            agent: "claude".into(),
            message: Some("hi".into()),
            title: None,
            model: None,
            grid_id: Some("g".into()),
        }),
        json!({
            "kind": "openTerminal", "projectId": "p", "agent": "claude", "message": "hi",
            "title": null, "model": null, "gridId": "g"
        })
    );
    assert_eq!(
        shape(&Request::Chat {
            planner_id: "chat-1".into()
        }),
        json!({ "kind": "chat", "plannerId": "chat-1" })
    );
    assert_eq!(
        shape(&Request::Wake {
            planner_id: "t".into(),
            notice: "News".into()
        }),
        json!({ "kind": "wake", "plannerId": "t", "notice": "News" })
    );
}

#[test]
fn reads_what_the_window_says_about_a_chat() {
    let read = |answer: Value| parsed::<Option<ControlledChat>>(answer).expect("a chat");
    assert!(read(Value::Null).is_none());
    let chat = read(json!({ "project": "Shop", "isFree": true })).expect("a chat");
    assert_eq!(
        (chat.project.as_deref(), chat.is_free),
        (Some("Shop"), true)
    );
    assert!(read(json!({ "project": null, "isFree": false }))
        .is_some_and(|chat| chat.project.is_none()));
}

/// The same object `src/lib/workspaceControl/snapshot.test.ts` checks the window produces.
#[test]
fn reads_the_windows_snapshot_and_corrects_what_already_ended() {
    let snapshot: Value = serde_json::from_str(include_str!(
        "../../../tests/fixtures/workspace-snapshot.json"
    ))
    .expect("fixture");
    let mut workspace: Workspace = parsed(snapshot).expect("snapshot");
    let states = |workspace: &Workspace| -> Vec<TerminalState> {
        workspace
            .terminals()
            .map(|terminal| terminal.state)
            .collect()
    };
    assert_eq!(states(&workspace), [TerminalState::Running]);
    correct_states(&mut workspace, &HashSet::from(["pty-1".to_string()]));
    assert_eq!(states(&workspace), [TerminalState::Running]);

    let nothing_alive = HashSet::new();
    let mut launching = workspace.clone();
    for terminal in launching.terminals_mut() {
        terminal.activity = Some(Activity::Starting);
    }
    correct_states(&mut launching, &nothing_alive);
    assert_eq!(states(&launching), [TerminalState::Running]);

    correct_states(&mut workspace, &nothing_alive);
    assert_eq!(states(&workspace), [TerminalState::Exited]);

    // After a reload the window has not looked at its terminals yet.
    for terminal in workspace.terminals_mut() {
        terminal.state = TerminalState::Stopped;
    }
    correct_states(&mut workspace, &HashSet::from(["pty-1".to_string()]));
    assert_eq!(states(&workspace), [TerminalState::Running]);
}
