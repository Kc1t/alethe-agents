use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;
use std::time::Instant;

use super::*;

#[derive(Default)]
struct FakeComputers {
    received: Mutex<Vec<(String, String, Arguments)>>,
    busy_answers: AtomicUsize,
    /// What it answers to each `alethe_wait`. After the last one it does not answer.
    waits: Mutex<Vec<Value>>,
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
            problem: None,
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
        match tool {
            "alethe_wait" => {
                let mut waits = self.waits.lock().expect("waits");
                if waits.is_empty() {
                    return Err("offline".into());
                }
                return Ok(("Tower".into(), waits.remove(0)));
            }
            "alethe_open_terminal" => {
                return Ok(("Tower".into(), json!({ "terminalId": "far" })));
            }
            _ => {}
        }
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
    for tool in [
        "alethe_computers",
        "alethe_report",
        "alethe_delegate",
        "alethe_open_shell",
    ] {
        assert_eq!(from(tool, json!({})), Err(format!("unknown tool {tool}")));
    }
}

/// Puts an agent to work on the other computer.
fn open_far(linked: &WorkspaceControl) {
    call(
        linked,
        "alethe_open_terminal",
        json!({ "project": "Api", "message": "go", "computer": "tower" }),
    )
    .expect("opened");
}

fn pass_until(linked: &WorkspaceControl, is_done: impl Fn() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(10);
    while !is_done() {
        assert!(Instant::now() < deadline, "it never happened");
        linked.refresh_news();
        linked.wake_planners();
        thread::sleep(Duration::from_millis(5));
    }
}

#[test]
fn work_on_another_computer_wakes_the_planner_here() {
    let (host, computers, linked) = linked();
    host.change("me", |t| t.activity = Some(Activity::Done));
    *computers.waits.lock().expect("waits") = vec![
        json!({ "news": [], "working": [{ "terminalId": "far" }] }),
        json!({
            "news": [{ "terminalId": "far", "outcome": "done", "project": "Api" }],
            "working": []
        }),
    ];
    open_far(&linked);
    let notices = || host.notices.lock().expect("notices").clone();
    pass_until(&linked, || !notices().is_empty());
    assert!(notices()[0].contains("the agent in Api on Tower (far) is done"));

    let read = call(&linked, "alethe_wait", json!({})).expect("waited");
    assert_eq!(
        read["news"],
        json!([{
            "terminalId": "far", "outcome": "done", "project": "Api", "computer": "Tower"
        }])
    );
    assert_eq!(linked.followed().unread().count(), 0);
    let received = computers.received.lock().expect("received");
    let asked: Vec<&Arguments> = received
        .iter()
        .filter(|(_, tool, _)| tool == "alethe_wait")
        .map(|(_, _, arguments)| arguments)
        .collect();
    assert_eq!(asked.len(), 2);
    for arguments in asked {
        assert_eq!(
            json!(arguments),
            json!({ "terminalIds": ["far"], "timeoutMs": 15_000 })
        );
    }
}

#[test]
fn waiting_for_the_end_there_leaves_nothing_to_tell() {
    let (_, _, linked) = linked();
    open_far(&linked);
    assert_eq!(linked.followed().unread().count(), 1);
    call(
        &linked,
        "alethe_read_terminal",
        json!({ "terminalId": "far", "wait": true, "computer": "tower" }),
    )
    .expect("read");
    assert_eq!(linked.followed().unread().count(), 0);
}

#[test]
fn a_question_there_is_told_once_and_then_asked_about_less_often() {
    let (_, computers, linked) = linked();
    let asks = json!({
        "news": [{ "terminalId": "far", "outcome": "needs_person" }], "working": []
    });
    *computers.waits.lock().expect("waits") = vec![asks.clone(), asks];
    open_far(&linked);
    let left = || computers.waits.lock().expect("waits").len();
    let has_news = || linked.followed().unread().count() == 0;
    pass_until(&linked, has_news);
    let read = call(&linked, "alethe_wait", json!({ "timeoutMs": 0 })).expect("waited");
    assert_eq!(read["news"][0]["outcome"], "needs_person");
    // Asked at once whether it is still so, and the same answer again is not news.
    pass_until(&linked, || left() == 0);
    for _ in 0..5 {
        linked.refresh_news();
        thread::sleep(Duration::from_millis(5));
    }
    assert_eq!(linked.followed().unread().count(), 1);
    let received = computers.received.lock().expect("received");
    let asked = received.iter().filter(|(_, tool, _)| tool == "alethe_wait");
    assert_eq!(asked.count(), 2);
}

#[test]
fn a_computer_that_stays_out_of_reach_is_told() {
    let (_, _, mut linked) = linked();
    linked.pace.outage = Duration::ZERO;
    open_far(&linked);
    pass_until(&linked, || linked.followed().unread().count() == 0);
    let read = call(&linked, "alethe_wait", json!({})).expect("waited");
    assert_eq!(
        read["news"],
        json!([{ "terminalId": "far", "outcome": "unreachable", "computer": "tower" }])
    );
}

#[test]
fn an_answer_about_an_older_message_says_nothing_about_the_new_one() {
    let (_, _, linked) = linked();
    linked.followed().follow("me", "far", Some("tower"), true);
    let asked = linked.followed().start_questions().remove(0).1;
    assert!(linked.followed().start_questions().is_empty());
    linked.followed().follow("me", "far", Some("tower"), true);
    linked.learn(
        "Tower",
        &json!({ "news": [{ "terminalId": "far", "outcome": "done" }] }),
        &asked,
    );
    assert_eq!(linked.followed().unread().count(), 1);
}

#[test]
fn a_linked_computer_is_answered_about_the_terminals_it_names() {
    let host = Arc::new(FakeHost::new(shop()));
    let control = control(&host);
    let from = |tool: &str, arguments: Value| {
        control.call_from_linked_computer("l1", tool, arguments.as_object().expect("arguments"))
    };
    let answer = from(
        "alethe_wait",
        json!({ "terminalIds": ["me", "gone"], "timeoutMs": 500 }),
    )
    .expect("answered");
    assert_eq!(
        answer,
        json!({
            "news": [{ "terminalId": "gone", "outcome": "closed" }],
            "working": [{ "terminalId": "me" }]
        })
    );
    let answer = from(
        "alethe_wait",
        json!({ "terminalIds": ["me"], "timeoutMs": 20 }),
    )
    .expect("answered");
    assert_eq!(answer["news"], json!([]));
    assert_eq!(
        from("alethe_wait", json!({})),
        Err("missing terminalIds".to_string())
    );
    // It sends work here too, and follows that on its own side.
    from(
        "alethe_open_terminal",
        json!({ "project": "Shop", "message": "go" }),
    )
    .expect("opened");
    assert!(!control.followed().is_waiting());
    let opened = host.opened.lock().expect("opened").clone();
    assert!(opened
        .and_then(|request| request.message)
        .is_some_and(|message| message.contains("by an agent on a linked computer, on the")));
}

#[test]
fn waiting_and_reporting_take_no_computer() {
    let (_, computers, linked) = linked();
    for tool in ["alethe_wait", "alethe_report"] {
        assert_eq!(
            call(&linked, tool, json!({ "computer": "tower" })),
            Err(format!(
                "{tool} takes no computer: it already covers the linked ones"
            ))
        );
    }
    assert!(computers.received.lock().expect("received").is_empty());
}
