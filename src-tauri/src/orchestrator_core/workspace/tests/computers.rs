use std::sync::atomic::{AtomicUsize, Ordering};

use super::*;

#[derive(Default)]
struct FakeComputers {
    received: Mutex<Vec<(String, String, Arguments)>>,
    busy_answers: AtomicUsize,
}

impl ComputerLinks for FakeComputers {
    fn this_computer(&self) -> (String, String) {
        ("Desk".into(), "linux".into())
    }

    fn statuses(&self) -> Vec<ComputerStatus> {
        vec![ComputerStatus {
            id: "l1".into(),
            name: "Tower".into(),
            platform: "windows".into(),
            online: true,
            allows_control: Some(true),
        }]
    }

    fn call(
        &self,
        computer: &str,
        tool: &str,
        arguments: &Arguments,
    ) -> Result<(String, Value), String> {
        self.received.lock().expect("received").push((
            computer.into(),
            tool.into(),
            arguments.clone(),
        ));
        let busy = self
            .busy_answers
            .fetch_update(Ordering::SeqCst, Ordering::SeqCst, |left| {
                left.checked_sub(1)
            })
            .is_ok();
        let activity = if busy { "working" } else { "done" };
        Ok((
            "Tower".into(),
            json!({ "terminal": { "activity": activity } }),
        ))
    }
}

fn linked() -> (Arc<FakeHost>, Arc<FakeComputers>, WorkspaceControl) {
    let host = Arc::new(FakeHost::new(shop()));
    let computers = Arc::new(FakeComputers::default());
    let mut control = control(&host);
    control.computers = Some(Arc::clone(&computers) as Arc<dyn ComputerLinks>);
    (host, computers, control)
}

#[test]
fn lists_this_computer_and_the_linked_ones() {
    let (_, _, linked) = linked();
    let answer = call(&linked, "alethe_computers", json!({})).expect("computers");
    assert_eq!(
        answer,
        json!({ "computers": [
            { "computer": "this", "name": "Desk", "platform": "linux" },
            {
                "computer": "l1", "name": "Tower", "platform": "windows", "online": true,
                "allowsControl": true
            }
        ] })
    );
}

#[test]
fn a_call_for_another_computer_is_forwarded_without_the_name() {
    let (host, computers, linked) = linked();
    let answer = call(
        &linked,
        "alethe_open_project",
        json!({ "folder": "~/x", "computer": "tower" }),
    )
    .expect("forwarded");
    assert_eq!(answer["computer"], "Tower");
    assert!(host.calls().is_empty());
    let received = computers.received.lock().expect("received");
    let (computer, tool, arguments) = &received[0];
    assert_eq!(
        (computer.as_str(), tool.as_str()),
        ("tower", "alethe_open_project")
    );
    assert_eq!(json!(arguments), json!({ "folder": "~/x" }));
}

#[test]
fn naming_this_computer_runs_here() {
    let (_, computers, linked) = linked();
    for name in ["this", "desk", "DESK"] {
        let answer = call(&linked, "alethe_terminals", json!({ "computer": name }));
        let answer = answer.expect("list");
        assert_eq!(answer["projects"][0]["projectId"], "p1");
        assert!(answer.get("computer").is_none());
    }
    assert!(computers.received.lock().expect("received").is_empty());
}

#[test]
fn without_a_link_there_is_nowhere_to_forward_to() {
    let host = Arc::new(FakeHost::new(shop()));
    let refused = call(
        &control(&host),
        "alethe_terminals",
        json!({ "computer": "tower" }),
    );
    assert_eq!(
        refused,
        Err("no computer is linked to this one".to_string())
    );
}

#[test]
fn waiting_asks_again_in_short_calls_until_the_agent_stops() {
    let (_, computers, linked) = linked();
    computers.busy_answers.store(2, Ordering::SeqCst);
    let answer = call(
        &linked,
        "alethe_read_terminal",
        json!({ "terminalId": "t", "wait": true, "computer": "l1" }),
    )
    .expect("read");
    assert_eq!(answer["terminal"]["activity"], "done");
    let received = computers.received.lock().expect("received");
    assert_eq!(received.len(), 3);
    assert!(received
        .iter()
        .all(|(_, _, arguments)| arguments["timeoutMs"].as_u64().expect("wait") <= 15_000));
}

#[test]
fn a_linked_computer_cannot_relay_or_reach_other_tools() {
    let host = Arc::new(FakeHost::new(shop()));
    let control = control(&host);
    let from = |tool: &str, arguments: Value| {
        control.call_from_linked_computer("l1", tool, arguments.as_object().expect("arguments"))
    };
    let answer = from("alethe_terminals", json!({})).expect("list");
    assert_eq!(answer["projects"][0]["projectId"], "p1");
    assert_eq!(
        from("alethe_terminals", json!({ "computer": "this" })),
        Err("a linked computer cannot pass a call on to another one".to_string())
    );
    for tool in ["alethe_computers", "alethe_delegate", "alethe_open_shell"] {
        assert_eq!(from(tool, json!({})), Err(format!("unknown tool {tool}")));
    }
}
