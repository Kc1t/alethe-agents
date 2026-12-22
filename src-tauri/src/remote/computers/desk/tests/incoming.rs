//! The side that is asked, against someone who does not play by the rules.

use std::net::{IpAddr, Ipv4Addr};
use std::time::Duration;

use serde_json::{json, Value};

use super::super::super::server::Answer;
use super::super::super::tests::link_to;
use super::super::handshake::OwnKey;
use super::super::messages::{encode, ASK, RESULT, SHOW};
use super::{Seat, HERE};

const ELSEWHERE: IpAddr = IpAddr::V4(Ipv4Addr::new(192, 0, 2, 7));

fn post(seat: &Seat, path: &str, body: &Value, address: IpAddr) -> Answer {
    let body = body.to_string();
    seat.desk
        .answer(path, body.as_bytes(), address)
        .expect("a route")
}

fn ask_body(machine: &str, key: &OwnKey) -> Value {
    json!({
        "version": 1,
        "computer": { "machineId": machine, "name": "Laptop", "platform": "macos" },
        "commitment": encode(&key.picked.commitment()),
    })
}

fn request_of(answer: &Answer) -> String {
    let body: Value = serde_json::from_str(&answer.body).expect("json");
    body["request"].as_str().expect("request").to_string()
}

fn show_body(request: &str, key: &OwnKey) -> Value {
    json!({
        "request": request,
        "key": encode(&key.picked.key),
        "nonce": encode(&key.picked.nonce),
    })
}

#[test]
fn nothing_reaches_the_screen_before_the_other_side_shows_its_values() {
    let there = Seat::new("Tower");
    let key = OwnKey::new().expect("key");
    let answer = post(&there, ASK, &ask_body("other", &key), HERE);
    assert_eq!(answer.status, 200);
    assert!(there.desk.seen().is_none());
    assert!(!there.desk.answer_person(true));
    let shown = post(&there, SHOW, &show_body(&request_of(&answer), &key), HERE);
    assert_eq!(shown.status, 200);
    assert_eq!(there.code_there().len(), 6);
}

#[test]
fn values_other_than_the_committed_ones_end_the_request() {
    let there = Seat::new("Tower");
    let (key, other) = (OwnKey::new().expect("key"), OwnKey::new().expect("key"));
    let request = request_of(&post(&there, ASK, &ask_body("other", &key), HERE));
    let changed = post(&there, SHOW, &show_body(&request, &other), HERE);
    assert_eq!(changed.status, 401);
    let honest = post(&there, SHOW, &show_body(&request, &key), HERE);
    assert_eq!(honest.status, 401);
    assert!(there.desk.seen().is_none());
}

#[test]
fn a_request_belongs_to_the_address_that_made_it() {
    let there = Seat::new("Tower");
    let key = OwnKey::new().expect("key");
    let request = request_of(&post(&there, ASK, &ask_body("other", &key), HERE));
    let stolen = post(&there, SHOW, &show_body(&request, &key), ELSEWHERE);
    assert_eq!(stolen.status, 401);
    assert!(there.desk.seen().is_none());
}

#[test]
fn only_one_computer_asks_at_a_time_and_a_silent_one_does_not_hold_the_place() {
    let there = Seat::new("Tower");
    let key = OwnKey::new().expect("key");
    let ask = |machine: &str, address| post(&there, ASK, &ask_body(machine, &key), address).status;
    assert_eq!(ask("one", HERE), 200);
    assert_eq!(ask("two", ELSEWHERE), 429);
    assert_eq!(ask("one", HERE), 200);
    there.desk.age_incoming(Duration::from_secs(10));
    assert_eq!(ask("two", ELSEWHERE), 200);
}

#[test]
fn an_address_that_keeps_asking_has_to_wait() {
    let there = Seat::new("Tower");
    let key = OwnKey::new().expect("key");
    let ask = || post(&there, ASK, &ask_body("one", &key), HERE).status;
    for _ in 0..6 {
        assert_eq!(ask(), 200);
    }
    assert_eq!(ask(), 429);
}

#[test]
fn refuses_itself_another_version_and_a_ninth_computer() {
    let there = Seat::new("Tower");
    let key = OwnKey::new().expect("key");
    let ask = |body: &Value| post(&there, ASK, body, HERE).status;
    let own = there.computer.linked.store.machine_id();
    assert_eq!(ask(&ask_body(&own, &key)), 400);
    let mut newer = ask_body("one", &key);
    newer["version"] = json!(2);
    assert_eq!(ask(&newer), 404);
    for index in 0..8 {
        link_to(&there.computer, &format!("l{index}"), &format!("m{index}"));
    }
    assert_eq!(ask(&ask_body("ninth", &key)), 409);
    assert_eq!(ask(&ask_body("m3", &key)), 200);
}

#[test]
fn nobody_without_the_secret_learns_or_ends_a_request() {
    let there = Seat::new("Tower");
    let key = OwnKey::new().expect("key");
    let request = request_of(&post(&there, ASK, &ask_body("other", &key), HERE));
    post(&there, SHOW, &show_body(&request, &key), HERE);
    there.desk.answer_person(true);
    let guess = json!({ "request": request, "box": "AAAA" });
    assert_eq!(post(&there, RESULT, &guess, HERE).status, 401);
    assert!(there.desk.seen().is_some());
    assert!(!there.computer.linked.has_any());
}

#[test]
fn garbage_and_other_routes_are_refused() {
    let there = Seat::new("Tower");
    for path in [ASK, SHOW, RESULT] {
        let answer = there.desk.answer(path, b"not json", HERE).expect("a route");
        assert_eq!(answer.status, 401);
    }
    let call = there.desk.answer("/api/computers/call", b"{}", HERE);
    assert!(call.is_none());
}
