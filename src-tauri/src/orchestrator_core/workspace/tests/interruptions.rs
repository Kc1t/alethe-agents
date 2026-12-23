//! Waits that are cut short, and agents that look finished before they are.

use std::thread;

use super::following::Office;
use super::*;

#[test]
fn a_screen_that_still_changes_means_the_turn_goes_on() {
    let office = Office::new();
    office.prompt("a", "pty-me");
    office.host.change("a", |t| {
        t.activity = Some(Activity::Done);
        t.quiet_seconds = Some(1);
    });
    office.pass(8);
    assert!(!office.is_told());
    office.host.change("a", |t| t.quiet_seconds = Some(5));
    office.pass_until(|| office.is_told());
}

#[test]
fn a_cancelled_wait_leaves_the_news_for_later() {
    let office = Office::new();
    office.prompt("a", "pty-me");
    let control = office.control.clone();
    let waiting = thread::spawn(move || {
        let caller = Caller {
            id: "pty-me".into(),
            agent: None,
            request: Some("7".into()),
        };
        control.call("alethe_wait", &Arguments::new(), &caller)
    });
    thread::sleep(Duration::from_millis(20));
    office.control.cancel("pty-me", "7");
    let answer = waiting.join().expect("waited");
    assert_eq!(answer, Err(CANCELLED.to_string()));
    office.set("a", Activity::Done);
    office.pass_until(|| office.is_told());
}

#[test]
fn news_that_never_arrived_is_told_again() {
    let office = Office::new();
    office.prompt("a", "pty-me");
    office.set("a", Activity::Done);
    office.pass_until(|| office.is_told());
    let mut followed = office.control.followed();
    let told = followed.take_news("me", None);
    assert_eq!(told.len(), 1);
    assert_eq!(followed.of("me", None).count(), 0);
    followed.give_back(told);
    drop(followed);
    assert_eq!(office.wait(10_000)["news"][0]["terminalId"], "a");
}

#[test]
fn an_agent_that_waits_for_the_person_does_not_hide_the_end_of_another() {
    let office = Office::new();
    office.set("a", Activity::NeedsInput);
    let asked = json!({ "terminalIds": ["a", "b"], "timeoutMs": 10_000 });
    let answer = office
        .control
        .call_from_linked_computer("l1", "alethe_wait", asked.as_object().expect("object"))
        .expect("waited");
    assert_eq!(answer["news"].as_array().map(Vec::len), Some(2));
}

#[test]
fn a_computer_is_out_of_reach_after_several_failures_not_after_one_long_sleep() {
    let mut followed = Followed::default();
    let none = Duration::ZERO;
    for _ in 0..4 {
        assert!(!followed.failed("l1", none, none));
    }
    assert!(followed.failed("l1", none, none));
    followed.answered("l1", none);
    assert!(!followed.failed("l1", none, none));
    assert!(!followed.failed("l2", none, Duration::from_secs(600)));
}

#[test]
fn a_planner_that_started_again_is_not_held_to_what_it_cancelled_before() {
    let office = Office::new();
    office.prompt("a", "pty-me");
    office.set("a", Activity::Done);
    office.control.cancel("pty-me", "7");
    office.control.cancel("pty-other", "7");
    office.control.forget_cancelled("pty-me");
    let wait_as = |id: &str| {
        let caller = Caller {
            id: id.into(),
            agent: None,
            request: Some("7".into()),
        };
        office
            .control
            .call("alethe_wait", &Arguments::new(), &caller)
    };
    assert!(wait_as("pty-me").is_ok());
    assert_eq!(wait_as("pty-other"), Err(CANCELLED.to_string()));
}

#[test]
fn a_question_that_blinks_is_told_once_to_who_already_read_it() {
    let office = Office::new();
    office.prompt("a", "pty-me");
    office.set("a", Activity::NeedsInput);
    let mut blinking = office
        .host
        .workspace
        .lock()
        .expect("workspace")
        .terminals_mut()
        .find(|terminal| terminal.id == "a")
        .cloned()
        .expect("terminal");
    blinking.quiet_seconds = Some(0);
    office.control.settle_follow("me", &blinking, true);
    let followed = office.control.followed();
    let open: Vec<bool> = followed
        .of("me", None)
        .map(|follow| follow.is_waiting_for_person)
        .collect();
    assert_eq!(open, [true]);
}
