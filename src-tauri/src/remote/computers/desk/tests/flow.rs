use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::atomic::Ordering;
use std::time::Duration;

use super::super::super::LinkErrorKind;
use super::super::outgoing::Progress;
use super::super::{lock, LINK_TIME};
use super::{wait, Computer, Seat};

fn progress(seat: &Seat) -> Progress {
    seat.desk.asked().expect("a request made here").progress
}

fn nobody_is_linked(seats: [&Seat; 2]) -> bool {
    seats.iter().all(|seat| !seat.computer.linked.has_any())
}

#[test]
fn links_both_once_each_person_agreed() {
    let (here, there) = (Seat::new("Laptop"), Seat::new("Tower"));
    let (_listener, tower) = there.listen();
    wait(here.desk.ask(&tower)).expect("asked");
    assert_eq!(here.code_here(), there.code_there());
    let seen = there.desk.seen().expect("on screen");
    assert_eq!((seen.name.as_str(), seen.accepted), ("Laptop", false));

    assert!(here.follow_once());
    here.desk.confirm();
    assert!(here.follow_once());
    assert!(there.desk.answer_person(true));
    assert!(nobody_is_linked([&here, &there]));
    assert!(!here.follow_once());
    assert_eq!(progress(&here), Progress::Linked);

    let mine = here.computer.linked.store.computers();
    let theirs = there.computer.linked.store.computers();
    assert_eq!((mine.len(), theirs.len()), (1, 1));
    assert_eq!(mine[0].id, theirs[0].id);
    assert!(mine[0].secret == theirs[0].secret);
    assert_eq!(mine[0].name, "Tower");
    assert_eq!(theirs[0].name, "Laptop");
    // Remote control is off at both, so each expects the other at the usual port.
    for link in [&mine[0], &theirs[0]] {
        assert_eq!(link.url.as_deref(), Some("http://127.0.0.1:9340"));
    }
    assert!(there.desk.seen().is_none());
    assert_eq!(here.told.links.load(Ordering::SeqCst), 1);
    assert_eq!(there.told.links.load(Ordering::SeqCst), 1);
}

#[test]
fn a_link_made_with_a_click_carries_calls() {
    let computer = Computer::new("Tower");
    let url = computer.serve();
    let there = Seat::sat_at(computer, Some(url.clone()));
    let here = Seat::new("Laptop");
    let (_listener, tower) = there.listen();
    wait(here.desk.ask(&tower)).expect("asked");
    here.desk.confirm();
    there.desk.answer_person(true);
    here.follow_once();
    let link = here.computer.linked.store.computers().remove(0);
    assert_eq!(link.url, Some(url));
    assert_eq!(wait(here.desk.client().allows_control(&link)), Ok(false));
}

#[test]
fn accepting_there_is_not_enough_without_confirming_here() {
    let (here, there) = (Seat::new("Laptop"), Seat::new("Tower"));
    let (_listener, tower) = there.listen();
    wait(here.desk.ask(&tower)).expect("asked");
    there.desk.answer_person(true);
    assert!(here.follow_once());
    assert_eq!(progress(&here), Progress::Comparing);
    assert!(nobody_is_linked([&here, &there]));
}

#[test]
fn a_refusal_there_ends_it_here() {
    let (here, there) = (Seat::new("Laptop"), Seat::new("Tower"));
    let (_listener, tower) = there.listen();
    wait(here.desk.ask(&tower)).expect("asked");
    here.desk.confirm();
    assert!(there.desk.answer_person(false));
    assert!(there.desk.seen().is_none());
    assert!(!here.follow_once());
    assert_eq!(progress(&here), Progress::Refused);
    assert!(!there.desk.answer_person(true));
    assert!(nobody_is_linked([&here, &there]));
}

#[test]
fn giving_up_here_takes_it_off_the_other_screen() {
    let (here, there) = (Seat::new("Laptop"), Seat::new("Tower"));
    let (_listener, tower) = there.listen();
    wait(here.desk.ask(&tower)).expect("asked");
    wait(here.desk.cancel());
    assert!(here.desk.asked().is_none() && there.desk.seen().is_none());
    assert!(!there.desk.answer_person(true));
}

/// Delivers one request to `address` and closes without giving its answer back.
fn swallow_one_answer(address: &str) -> (String, std::thread::JoinHandle<()>) {
    let relay = TcpListener::bind("127.0.0.1:0").expect("relay");
    let url = format!("http://{}", relay.local_addr().expect("address"));
    let to = address.trim_start_matches("http://").to_string();
    let passing = std::thread::spawn(move || {
        let (mut from, _) = relay.accept().expect("a caller");
        let mut there = std::net::TcpStream::connect(to).expect("the other computer");
        let mut back = there.try_clone().expect("the way back");
        let mut asking = from.try_clone().expect("the way there");
        std::thread::spawn(move || {
            let mut chunk = [0; 4096];
            while let Ok(read @ 1..) = asking.read(&mut chunk) {
                if there.write_all(&chunk[..read]).is_err() {
                    break;
                }
            }
        });
        assert!(back.read(&mut [0; 4096]).expect("an answer") > 0);
        from.shutdown(std::net::Shutdown::Both).expect("closed");
        let _ = from.flush();
    });
    (url, passing)
}

#[test]
fn an_answer_lost_at_the_end_still_links_both() {
    let (here, there) = (Seat::new("Laptop"), Seat::new("Tower"));
    let (_listener, tower) = there.listen();
    wait(here.desk.ask(&tower)).expect("asked");
    here.desk.confirm();
    assert!(there.desk.answer_person(true));

    let (relay, passing) = swallow_one_answer(&tower.address);
    let reach = |address: String| {
        lock(&here.desk.outgoing).as_mut().expect("asked").address = address;
    };
    reach(relay);
    assert!(here.follow_once());
    passing.join().expect("passed on");
    assert_eq!(there.computer.linked.store.computers().len(), 1);
    assert_eq!(progress(&here), Progress::Waiting);

    reach(tower.address.clone());
    assert!(!here.follow_once());
    assert_eq!(progress(&here), Progress::Linked);
    let ours = here.computer.linked.store.computers();
    let theirs = there.computer.linked.store.computers();
    assert_eq!((ours.len(), theirs.len()), (1, 1));
    assert_eq!(ours[0].id, theirs[0].id);
}

#[test]
fn a_request_nobody_answers_expires_on_both() {
    let (here, there) = (Seat::new("Laptop"), Seat::new("Tower"));
    let (_listener, tower) = there.listen();
    wait(here.desk.ask(&tower)).expect("asked");
    here.desk.confirm();
    there.desk.age_incoming(LINK_TIME);
    assert!(there.desk.seen().is_none());
    assert!(!there.desk.answer_person(true));
    assert!(!here.follow_once());
    assert_eq!(progress(&here), Progress::Expired);

    wait(here.desk.ask(&tower)).expect("asked again");
    here.desk.age_outgoing(LINK_TIME);
    assert!(!here.follow_once());
    assert_eq!(progress(&here), Progress::Expired);
}

#[test]
fn turned_off_it_hears_nobody_and_drops_the_open_request() {
    let (here, there) = (Seat::new("Laptop"), Seat::new("Tower"));
    let (_listener, tower) = there.listen();
    wait(here.desk.ask(&tower)).expect("asked");
    there.computer.linked.set_active(false);
    there.desk.active_changed(None);
    assert!(there.desk.seen().is_none());
    assert!(!there.desk.answer_person(true));
    let error = wait(here.desk.ask(&tower)).expect_err("off");
    assert_eq!(error.kind, LinkErrorKind::Refused);
}

#[test]
fn whoever_answers_as_another_computer_is_refused() {
    let (here, there) = (Seat::new("Laptop"), Seat::new("Tower"));
    let (_listener, mut tower) = there.listen();
    tower.machine_id = "somebody-else".to_string();
    let error = wait(here.desk.ask(&tower)).expect_err("refused");
    assert_eq!(error.kind, LinkErrorKind::Refused);
    assert!(here.desk.asked().is_none() && there.desk.seen().is_none());
}

#[test]
fn says_when_nobody_listens_there() {
    let (here, there) = (Seat::new("Laptop"), Seat::new("Tower"));
    let (listener, mut tower) = there.listen();
    drop(listener);
    // A port nothing listens on, whatever the other tests opened meanwhile.
    tower.address = "http://127.0.0.1:9".to_string();
    let started = std::time::Instant::now();
    let error = wait(here.desk.ask(&tower)).expect_err("nobody");
    assert_eq!(error.kind, LinkErrorKind::Unreachable);
    assert!(started.elapsed() < Duration::from_secs(10));
}
