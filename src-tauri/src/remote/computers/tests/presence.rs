use super::super::{stay_known, Presence};
use super::*;

const QUICKLY: Duration = Duration::from_millis(20);

fn within_a_moment(happened: impl Fn() -> bool) -> bool {
    (0..200).any(|_| {
        thread::sleep(Duration::from_millis(20));
        happened()
    })
}

#[test]
fn a_restart_on_another_port_reaches_the_other_side_without_a_call_from_it() {
    let (asker, target) = (Computer::new("Asker"), Computer::new("Target"));
    asker.serve();
    target.serve();
    wait(asker.client().link(&target.pairing_link())).expect("linked");
    let before = target.linked.store.computers()[0].url.clone();

    let address = asker.serve();
    assert_ne!(before.as_deref(), Some(address.as_str()));
    let generation = asker.hub.activate(port_of(&address), 0);
    let (linked, hub) = (Arc::clone(&asker.linked), Arc::clone(&asker.hub));
    let known = thread::spawn(move || stay_known(&linked, &hub, generation, QUICKLY));

    assert!(within_a_moment(|| {
        target.linked.store.computers()[0].url.as_deref() == Some(address.as_str())
    }));
    asker.hub.shutdown();
    assert_eq!(known.join().expect("thread"), Presence::Over);
}

#[test]
fn stops_when_the_listeners_it_belongs_to_are_replaced() {
    let here = Computer::new("Here");
    let old = here.hub.activate(PORT, PORT + 1);
    here.hub.activate(PORT, PORT + 1);
    assert_eq!(
        stay_known(&here.linked, &here.hub, old, Duration::from_secs(60)),
        Presence::Over
    );
}

fn port_of(address: &str) -> u16 {
    let port = address.rsplit(':').next().unwrap_or_default();
    port.parse().expect("port")
}
