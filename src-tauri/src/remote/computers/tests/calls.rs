use serde_json::{json, Value};

use super::super::link_box::{Direction, LinkBox, Purpose};
use super::*;

const CALL: &str = "/api/computers/call";

fn message(link: &LinkedComputer, tool: &str) -> Value {
    json!({
        "from": link.machine_id, "url": null, "time": unix_ms(),
        "nonce": nanoid::nanoid!(24), "tool": tool, "arguments": { "limit": 3 }
    })
}

fn sealed(link: &LinkedComputer, message: &Value) -> Value {
    let sealed = LinkBox::new(&link.secret, Purpose::Call)
        .and_then(|link_box| link_box.seal(&object(message.clone()), Direction::Request))
        .expect("sealed");
    json!({ "id": link.id, "box": sealed })
}

fn send(here: &Computer, link: &LinkedComputer, message: &Value) -> Map<String, Value> {
    let answer = here.post(CALL, &sealed(link, message), HERE);
    assert_eq!(answer.status, 200, "{}", answer.body);
    open_reply(&answer, &link.secret, Purpose::Call)
}

fn refusal(here: &Computer, link: &LinkedComputer, message: &Value) -> String {
    let reply = send(here, link, message);
    assert_eq!(reply.get("result"), None);
    reply["error"].as_str().expect("error").to_string()
}

fn allowed() -> (Computer, LinkedComputer) {
    let here = Computer::new("Desk");
    here.linked.set_allowed(true);
    let link = link_to(&here, "link", "other");
    (here, link)
}

#[test]
fn runs_the_tool_as_that_link_and_answers_the_same_nonce() {
    let (here, link) = allowed();
    let message = message(&link, "alethe_terminals");
    let reply = send(&here, &link, &message);
    assert_eq!(reply["nonce"], message["nonce"]);
    assert_eq!(reply["result"], json!({ "ran": "alethe_terminals" }));
    assert_eq!(
        here.asked(),
        [(
            "link".to_string(),
            "alethe_terminals".to_string(),
            json!({ "limit": 3 })
        )]
    );
}

#[test]
fn an_unknown_link_or_a_box_that_does_not_open_counts_as_a_failure() {
    let (here, link) = allowed();
    let mut stranger = link.clone();
    stranger.id = "nobody".to_string();
    let mut impostor = link.clone();
    impostor.secret = "a guess".to_string();
    for caller in [&stranger, &impostor] {
        for _ in 0..5 {
            let body = sealed(caller, &message(caller, "alethe_terminals"));
            let answer = here.post(CALL, &body, HERE);
            assert_eq!(
                (answer.status, error_of(&answer).as_str()),
                (401, "This computer is not linked")
            );
        }
    }
    assert!(here.hub.auth_blocked(HERE));
    assert!(here.asked().is_empty());
}

#[test]
fn a_recorded_call_does_not_run_twice() {
    let (here, link) = allowed();
    let body = sealed(&link, &message(&link, "alethe_terminals"));
    here.post(CALL, &body, HERE);
    let again = open_reply(&here.post(CALL, &body, HERE), &link.secret, Purpose::Call);
    assert_eq!(again["error"], json!("that call was already answered"));
    assert_eq!(here.asked().len(), 1);
}

#[test]
fn refuses_an_old_or_undated_call_and_a_wrong_sender() {
    let (here, link) = allowed();
    for time in [
        json!(unix_ms() - 121_000),
        json!(unix_ms() + 125_000),
        json!(null),
    ] {
        let mut old = message(&link, "alethe_terminals");
        old["time"] = time;
        assert_eq!(
            refusal(&here, &link, &old),
            "the clocks of the two computers are too far apart"
        );
    }
    // Its own machine id is what a call sent back to its author carries.
    for from in ["third".to_string(), here.linked.store.machine_id()] {
        let mut wrong = message(&link, "alethe_terminals");
        wrong["from"] = json!(from);
        assert_eq!(
            refusal(&here, &link, &wrong),
            "that call did not come from the linked computer"
        );
    }
    assert!(here.asked().is_empty());
}

#[test]
fn with_the_toggle_off_only_hello_and_goodbye_answer() {
    let (here, link) = allowed();
    here.linked.set_allowed(false);
    let refused = refusal(&here, &link, &message(&link, "alethe_terminals"));
    assert_eq!(
        refused,
        "that computer does not let linked computers control it: turn it on there, in Computers"
    );
    assert!(here.asked().is_empty());

    let hello = send(&here, &link, &message(&link, "hello"));
    assert_eq!(
        hello["result"],
        json!({ "name": "Desk", "platform": "linux", "allowsControl": false })
    );
    let goodbye = send(&here, &link, &message(&link, "goodbye"));
    assert_eq!(goodbye["result"], json!({}));
    assert!(!here.linked.has_any());
    assert_eq!(here.calls.changes.load(Ordering::SeqCst), 1);
}

#[test]
fn limits_how_often_one_link_calls() {
    let (here, link) = allowed();
    for _ in 0..120 {
        send(&here, &link, &message(&link, "alethe_terminals"));
    }
    let refused = refusal(&here, &link, &message(&link, "alethe_terminals"));
    assert_eq!(refused, "too many calls to that computer: wait a minute");
    let other = link_to(&here, "link2", "third");
    send(&here, &other, &message(&other, "alethe_terminals"));
    assert_eq!(here.asked().len(), 121);
}

#[test]
fn an_answer_too_large_to_send_becomes_an_error() {
    let (here, link) = allowed();
    *here.calls.reply.lock().expect("reply") = Some(Ok(json!("x".repeat(600 * 1024))));
    let refused = refusal(&here, &link, &message(&link, "alethe_read_file"));
    assert_eq!(refused, "the answer is too large to send: ask for less");
}

#[test]
fn follows_a_linked_computer_only_to_where_it_calls_from() {
    let (here, link) = allowed();
    for (url, kept) in [
        ("http://127.0.0.1:9350", Some("http://127.0.0.1:9350")),
        ("http://10.1.2.3:9340", Some("http://127.0.0.1:9350")),
        ("https://127.0.0.1:9351", Some("http://127.0.0.1:9350")),
    ] {
        let mut moved = message(&link, "hello");
        moved["url"] = json!(url);
        send(&here, &link, &moved);
        assert_eq!(here.linked.store.computers()[0].url.as_deref(), kept);
    }
}

#[test]
fn turned_off_it_answers_nobody_and_keeps_its_links() {
    let here = Computer::new("Desk");
    link_to(&here, "l1", "other");
    here.linked.set_allowed(true);
    here.linked.set_active(false);
    here.hub.open_pairing_window();
    for path in ["/api/computers/call", "/api/computers/pair"] {
        let answer = here.post(path, &json!({ "id": "l1", "box": "AAAA" }), HERE);
        assert_eq!(answer.status, 403);
    }
    assert!(!here.linked.has_any());
    assert!(!here.hub.auth_blocked(HERE));
    here.linked.set_active(true);
    assert!(here.linked.has_any());
}

#[test]
fn a_call_sent_again_runs_once_and_gets_the_same_answer() {
    let computer = Computer::new("Target");
    computer.linked.set_allowed(true);
    let link = link_to(&computer, "link", "caller");
    let ask = |request: Option<&str>, nonce: &str| {
        let mut asked = object(json!({
            "from": "caller", "time": unix_ms(), "nonce": nonce,
            "tool": "alethe_open_terminal", "arguments": {}
        }));
        if let Some(request) = request {
            asked.insert("request".into(), json!(request));
        }
        let sealed = LinkBox::new(&link.secret, Purpose::Call)
            .expect("key")
            .seal(&asked, Direction::Request)
            .expect("sealed");
        let body = json!({ "id": link.id, "box": sealed });
        let answer = computer.post("/api/computers/call", &body, HERE);
        open_reply(&answer, &link.secret, Purpose::Call)["result"].clone()
    };
    *computer.calls.reply.lock().expect("reply") = Some(Ok(json!({ "terminalId": "t1" })));
    assert_eq!(ask(Some("r1"), "n1"), json!({ "terminalId": "t1" }));
    *computer.calls.reply.lock().expect("reply") = Some(Ok(json!({ "terminalId": "t2" })));
    assert_eq!(ask(Some("r1"), "n2"), json!({ "terminalId": "t1" }));
    assert_eq!(computer.asked().len(), 1);
    assert_eq!(ask(Some("r2"), "n3"), json!({ "terminalId": "t2" }));
    assert_eq!(ask(None, "n4"), json!({ "terminalId": "t2" }));
    assert_eq!(computer.asked().len(), 3);
}
