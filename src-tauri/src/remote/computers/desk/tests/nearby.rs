use std::net::Ipv4Addr;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use super::super::super::tests::link_to;
use super::super::commands::{view, DeskNetwork};
use super::super::nearby::{announcement, read, Found};
use super::Seat;

const LAN: Ipv4Addr = Ipv4Addr::new(192, 0, 2, 7);

fn found(machine: &str, name: &str) -> Found {
    Found {
        machine_id: machine.to_string(),
        name: name.to_string(),
        platform: "linux".to_string(),
        address: "http://192.0.2.7:9361".to_string(),
    }
}

#[test]
fn announces_who_it_is_and_nothing_else() {
    let seat = Seat::new("Escritório");
    let caller = seat.desk.caller();
    let service = announcement(&caller, LAN, 9361)
        .expect("service")
        .as_resolved_service();
    let mut keys: Vec<&str> = service
        .get_properties()
        .iter()
        .map(|property| property.key())
        .collect();
    keys.sort_unstable();
    assert_eq!(keys, ["id", "name", "os", "v"]);
    let mut expected = found(&caller.machine_id, "Escritório");
    expected.platform = "linux".to_string();
    assert_eq!(read(&service), Some(expected));
}

#[test]
fn lists_others_by_name_without_itself_or_the_linked_ones() {
    let seat = Seat::new("Tower");
    let own = seat.desk.caller().machine_id;
    link_to(&seat.computer, "l1", "known");
    for (at, machine) in ["b", "a", "known", &own].into_iter().enumerate() {
        let name = format!("PC {machine}");
        seat.desk
            .found(&format!("service-{at}"), found(machine, &name));
    }
    let names = || -> Vec<String> {
        let seen = view(&seat.desk, DeskNetwork::Lan);
        seen.nearby.into_iter().map(|found| found.name).collect()
    };
    let changes = || seat.told.changes.load(Ordering::SeqCst);
    assert_eq!(names(), ["PC a", "PC b"]);
    assert_eq!(changes(), 3);
    seat.desk.found("service-0", found("b", "PC b"));
    assert_eq!(changes(), 3);
    seat.desk.gone("service-0");
    assert_eq!(names(), ["PC a"]);
}

#[test]
fn says_when_the_network_cannot_be_searched_and_recovers() {
    let seat = Seat::new("Tower");
    // Not an address of this computer, so nothing can listen on it.
    seat.desk.set_screen_open(true, Some(LAN));
    assert!(seat.desk.is_blocked());
    seat.desk.set_screen_open(false, None);
    assert!(!seat.desk.is_blocked());
}

/// Needs a network that carries multicast, which the build machines may not have.
#[test]
#[ignore = "uses the real network"]
fn two_computers_find_each_other_link_and_disappear_when_turned_off() {
    let ip: Ipv4Addr = crate::remote::util::local_ip().parse().expect("an address");
    let (one, two) = (Seat::new("One"), Seat::new("Two"));
    let until = |what: &str, done: &dyn Fn() -> bool| {
        let started = Instant::now();
        while !done() {
            assert!(started.elapsed() < Duration::from_secs(15), "{what}");
            std::thread::sleep(Duration::from_millis(100));
        }
        eprintln!("{what} after {:?}", started.elapsed());
    };
    let sees = |seat: &Seat, name: &str| seat.desk.nearby().iter().any(|found| found.name == name);
    for seat in [&one, &two] {
        seat.desk.set_screen_open(true, Some(ip));
        assert!(!seat.desk.is_blocked());
    }
    until("both seen", &|| sees(&one, "Two") && sees(&two, "One"));

    let target = one
        .desk
        .nearby()
        .into_iter()
        .find(|found| found.name == "Two");
    super::wait(one.desk.ask(&target.expect("found"))).expect("asked");
    assert_eq!(one.code_here(), two.code_there());
    one.desk.confirm();
    two.desk.answer_person(true);
    one.follow_once();
    assert!(one.computer.linked.has_any() && two.computer.linked.has_any());

    two.computer.linked.set_active(false);
    two.desk.active_changed(Some(ip));
    until("the one turned off is gone", &|| !sees(&one, "Two"));
    assert!(two.desk.nearby().is_empty());
}
