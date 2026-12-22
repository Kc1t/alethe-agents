//! Two desks in one process, each on the links and the remote control of its own computer.

mod flow;
mod handshake;
mod incoming;
mod nearby;

use std::net::{IpAddr, Ipv4Addr};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use super::super::tests::{wait, Computer};
use super::listener::Listener;
use super::nearby::Found;
use super::{Desk, DeskHost};

const HERE: IpAddr = IpAddr::V4(Ipv4Addr::LOCALHOST);

#[derive(Default)]
struct Told {
    changes: AtomicUsize,
    links: AtomicUsize,
}

struct FakeHost {
    url: Option<String>,
    told: Arc<Told>,
}

impl DeskHost for FakeHost {
    fn own_url(&self) -> Option<String> {
        self.url.clone()
    }

    fn desk_changed(&self) {
        self.told.changes.fetch_add(1, Ordering::SeqCst);
    }

    fn linked(&self) {
        self.told.links.fetch_add(1, Ordering::SeqCst);
    }
}

struct Seat {
    computer: Computer,
    desk: Arc<Desk>,
    told: Arc<Told>,
}

impl Seat {
    /// With remote control off.
    fn new(name: &str) -> Self {
        Self::sat_at(Computer::new(name), None)
    }

    /// `url` is where its remote control answers.
    fn sat_at(computer: Computer, url: Option<String>) -> Self {
        let told = Arc::<Told>::default();
        let host = FakeHost {
            url,
            told: Arc::clone(&told),
        };
        let desk = Arc::new(Desk::new(Arc::clone(&computer.linked), Box::new(host)));
        Self {
            computer,
            desk,
            told,
        }
    }

    /// Listens for real, and says how another computer would have found it.
    fn listen(&self) -> (Listener, Found) {
        let listener = Listener::open(&self.desk, "127.0.0.1").expect("listener");
        let caller = self.desk.caller();
        let found = Found {
            machine_id: caller.machine_id,
            name: caller.name,
            platform: caller.platform,
            address: format!("http://127.0.0.1:{}", listener.port),
        };
        (listener, found)
    }

    fn follow_once(&self) -> bool {
        let request = self.desk.request().expect("a request");
        wait(self.desk.follow_once(&request))
    }

    fn code_there(&self) -> String {
        self.desk.seen().expect("a request on screen").code
    }

    fn code_here(&self) -> String {
        self.desk.asked().expect("a request made here").code
    }
}
