use serde_json::{json, Value};

use super::super::link_box::{Direction, LinkBox, Purpose};
use super::super::store::MAX_COMPUTERS;
use super::*;

const PAIR: &str = "/api/computers/pair";

fn pair_body(token: &str, message: Value) -> Value {
    let sealed = LinkBox::new(token, Purpose::Pair)
        .and_then(|link_box| link_box.seal(&object(message), Direction::Request))
        .expect("sealed");
    json!({ "box": sealed })
}

fn from_machine(machine: &str) -> Value {
    json!({
        "from": machine, "name": "Laptop", "platform": "macos",
        "url": "http://127.0.0.1:9341"
    })
}

fn open_window(computer: &Computer) -> String {
    computer.hub.open_pairing_window();
    computer.hub.open_pairing_token().expect("token")
}

#[test]
fn links_whoever_sealed_with_the_token_and_closes_the_window() {
    let here = Computer::new("Desk");
    let token = open_window(&here);
    let answer = here.post(PAIR, &pair_body(&token, from_machine("other")), HERE);
    assert_eq!(answer.status, 200);
    assert!(!answer.body.contains("secret"));

    let reply = open_reply(&answer, &token, Purpose::Pair);
    let kept = here.linked.store.computers();
    assert_eq!(kept.len(), 1);
    assert_eq!(reply["id"], json!(kept[0].id));
    assert_eq!(reply["secret"], json!(kept[0].secret));
    assert_eq!(kept[0].secret.len(), 43);
    assert_eq!(kept[0].name, "Laptop");
    assert_eq!(kept[0].url.as_deref(), Some("http://127.0.0.1:9341"));
    assert_eq!(
        reply["computer"],
        json!({
            "machineId": here.linked.store.machine_id(), "name": "Desk", "platform": "linux",
            "url": "http://127.0.0.1:9340"
        })
    );
    assert_eq!(here.calls.changes.load(Ordering::SeqCst), 1);
    assert_eq!(here.hub.pairing_remaining(), 0);
    let again = here.post(PAIR, &pair_body(&token, from_machine("third")), HERE);
    assert_eq!(
        (again.status, error_of(&again).as_str()),
        (401, "Pairing window is closed")
    );
}

#[test]
fn refuses_a_wrong_token_and_counts_it() {
    let here = Computer::new("Desk");
    open_window(&here);
    for _ in 0..10 {
        let answer = here.post(PAIR, &pair_body("guess", from_machine("other")), HERE);
        assert_eq!(
            (answer.status, error_of(&answer).as_str()),
            (401, "Invalid pairing token")
        );
    }
    assert!(here.hub.auth_blocked(HERE));
    assert!(!here.linked.has_any());
}

#[test]
fn an_address_elsewhere_is_not_believed() {
    let here = Computer::new("Desk");
    let token = open_window(&here);
    let mut message = from_machine("other");
    message["url"] = json!("http://10.1.2.3:9340");
    here.post(PAIR, &pair_body(&token, message), HERE);
    assert_eq!(here.linked.store.computers()[0].url, None);
}

#[test]
fn a_computer_linked_again_replaces_its_link() {
    let here = Computer::new("Desk");
    for _ in 0..2 {
        let token = open_window(&here);
        here.post(PAIR, &pair_body(&token, from_machine("other")), HERE);
    }
    assert_eq!(here.linked.store.computers().len(), 1);
}

#[test]
fn refuses_itself_and_a_ninth_computer_without_spending_the_link() {
    let here = Computer::new("Desk");
    let token = open_window(&here);
    let own = here.linked.store.machine_id();
    let answer = here.post(PAIR, &pair_body(&token, from_machine(&own)), HERE);
    assert_eq!(answer.status, 409);
    for index in 0..MAX_COMPUTERS {
        link_to(&here, &format!("l{index}"), &format!("m{index}"));
    }
    let answer = here.post(PAIR, &pair_body(&token, from_machine("ninth")), HERE);
    assert_eq!(answer.status, 409);
    assert_eq!(here.linked.store.computers().len(), MAX_COMPUTERS);
    let known = here.post(PAIR, &pair_body(&token, from_machine("m3")), HERE);
    assert_eq!(known.status, 200);
    assert_eq!(here.linked.store.computers().len(), MAX_COMPUTERS);
}

#[test]
fn does_not_count_as_a_phone_and_survives_disconnecting_all() {
    let here = Computer::new("Desk");
    let token = open_window(&here);
    here.post(PAIR, &pair_body(&token, from_machine("other")), HERE);
    assert_eq!(here.hub.connected_device_count(), 0);
    here.hub.shutdown();
    assert!(here.linked.has_any());
}

#[test]
fn only_the_two_routes_answer_and_only_to_a_post() {
    let here = Computer::new("Desk");
    for (method, path) in [("GET", PAIR), ("POST", "/api/computers/other")] {
        let request = ComputerRequest {
            method,
            path,
            body: b"{}",
            address: HERE,
        };
        let answer = here.linked.answer(&request, &here.hub, &*here.calls);
        assert_eq!(answer, None);
    }
}
