//! Linking two computers with a click: they find each other on the local network, both show the same
//! six digits, and the link exists once the person at each one agreed. The contract is section 4 of
//! `docs/COMPUTER_LINK.md`. No agent tool reaches any of this.
//!
//! [`nearby`] announces this computer and finds the others, [`listener`] hears requests,
//! [`incoming`] is the side that is asked and [`outgoing`] the side that asks, [`handshake`] is what
//! both compute, and [`commands`] is what the screen uses.

mod commands;
mod handshake;
mod incoming;
mod listener;
mod messages;
mod nearby;
mod outgoing;
#[cfg(test)]
mod tests;

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

use super::{linked, AppLinks, Client, LinkError, LinkedComputers};
use crate::remote::{hub, HTTP_START};
use incoming::Incoming;
use listener::Listener;
use messages::Caller;
use nearby::{Air, Nearby};
use outgoing::Outgoing;

pub use commands::*;

/// From the request to the link, both people included.
const LINK_TIME: Duration = Duration::from_secs(120);
const FINISH_EVERY: Duration = Duration::from_secs(1);

/// The app around the desk. Tests fake it.
pub(super) trait DeskHost: Send + Sync {
    /// Where remote control answers here, while it is on.
    fn own_url(&self) -> Option<String>;
    /// Something the screen shows changed.
    fn desk_changed(&self);
    /// A computer was linked.
    fn linked(&self);
}

pub(crate) struct Desk {
    linked: Arc<LinkedComputers>,
    host: Box<dyn DeskHost>,
    incoming: Mutex<Option<Incoming>>,
    outgoing: Mutex<Option<Outgoing>>,
    nearby: Mutex<Nearby>,
    /// When each address asked lately.
    asks: Mutex<HashMap<IpAddr, Vec<Instant>>>,
    presence: Mutex<Presence>,
}

/// Why this computer is on the network, and what that keeps running.
#[derive(Default)]
struct Presence {
    screen_open: bool,
    /// Remote control while it is on, and a link accepted here that the other side has to finish.
    holds: usize,
    running: Option<Running>,
    /// The last try to be found on the network did not work.
    blocked: bool,
}

struct Running {
    ip: Ipv4Addr,
    air: Air,
    _listener: Listener,
}

impl Desk {
    fn new(linked: Arc<LinkedComputers>, host: Box<dyn DeskHost>) -> Self {
        Self {
            linked,
            host,
            incoming: Mutex::default(),
            outgoing: Mutex::default(),
            nearby: Mutex::default(),
            asks: Mutex::default(),
            presence: Mutex::default(),
        }
    }

    fn caller(&self) -> Caller {
        let identity = self.linked.identity();
        Caller {
            machine_id: self.linked.store.machine_id(),
            name: identity.name.clone(),
            platform: identity.platform.to_string(),
        }
    }

    fn client(&self) -> Client {
        Client::new(Arc::clone(&self.linked), self.host.own_url())
    }

    /// Announces this computer and looks for others while the screen is open.
    /// Linking with a pasted link works even when the network cannot be searched.
    fn set_screen_open(self: &Arc<Self>, open: bool, ip: Option<Ipv4Addr>) {
        let mut presence = lock(&self.presence);
        if let Some(running) = presence.running.as_ref().filter(|_| !open) {
            running.air.stop_browsing();
        }
        if !open {
            self.forget_nearby();
        }
        let is_browsing = presence.screen_open;
        presence.screen_open = open;
        let was = presence.running.as_ref().map(|running| running.ip);
        self.settle(&mut presence, ip);
        // It was only announced so far. What starts now looks for others by itself.
        let browses = presence
            .running
            .as_ref()
            .filter(|running| open && !is_browsing && was == Some(running.ip))
            .map(|running| running.air.browse(self));
        if let Some(Err(error)) = browses {
            presence.blocked = true;
            eprintln!("[remote] {error}");
        }
    }

    /// Linked computers were turned on or off here, so their screen is not open. Off, nobody finds
    /// this computer or asks it for anything, and a request that was open is over.
    fn active_changed(self: &Arc<Self>, ip: Option<Ipv4Addr>) {
        let mut presence = lock(&self.presence);
        presence.screen_open = false;
        if !self.linked.is_active() {
            *lock(&self.incoming) = None;
            *lock(&self.outgoing) = None;
        }
        self.settle(&mut presence, ip);
    }

    fn is_blocked(&self) -> bool {
        lock(&self.presence).blocked
    }

    /// Stays on the network after the screen closes until the link accepted on it is finished.
    fn finish_accepted(self: &Arc<Self>) {
        if !self.seen().is_some_and(|seen| seen.accepted) {
            return;
        }
        lock(&self.presence).holds += 1;
        let hold = Announced(Arc::clone(self));
        thread::spawn(move || {
            while hold.0.seen().is_some() {
                thread::sleep(FINISH_EVERY);
            }
        });
    }

    /// Starts, moves or ends what runs, so it matches why this computer is on the network.
    fn settle(self: &Arc<Self>, presence: &mut Presence, ip: Option<Ipv4Addr>) {
        presence.blocked = false;
        if let Err(error) = self.try_to_settle(presence, ip) {
            presence.blocked = true;
            eprintln!("[remote] {error}");
        }
    }

    fn try_to_settle(
        self: &Arc<Self>,
        presence: &mut Presence,
        ip: Option<Ipv4Addr>,
    ) -> Result<(), String> {
        let is_wanted = self.linked.is_active() && (presence.screen_open || presence.holds > 0);
        let wanted = ip.filter(|_| is_wanted);
        if presence.running.as_ref().map(|running| running.ip) == wanted {
            return Ok(());
        }
        if presence.running.take().is_some() {
            self.forget_nearby();
        }
        let Some(ip) = wanted else { return Ok(()) };
        let listener = Listener::open(self, &ip.to_string())?;
        let air = Air::announce(&self.caller(), ip, listener.port)?;
        if presence.screen_open {
            air.browse(self)?;
        }
        presence.running = Some(Running {
            ip,
            air,
            _listener: listener,
        });
        Ok(())
    }
}

/// Keeps this computer announced until dropped.
pub(crate) struct Announced(Arc<Desk>);

pub(crate) fn announce_while_on(app: &tauri::AppHandle) -> Option<Announced> {
    let desk = desk(app)
        .map_err(|error| eprintln!("[remote] {error}"))
        .ok()?;
    let mut presence = lock(&desk.presence);
    presence.holds += 1;
    desk.settle(&mut presence, network_address());
    drop(presence);
    Some(Announced(desk))
}

impl Drop for Announced {
    fn drop(&mut self) {
        let mut presence = lock(&self.0.presence);
        presence.holds = presence.holds.saturating_sub(1);
        let ip = presence.running.as_ref().map(|running| running.ip);
        self.0.settle(&mut presence, ip);
    }
}

static DESK: OnceLock<Arc<Desk>> = OnceLock::new();

/// The desk of the running app, on the links of the active profile.
pub(crate) fn desk(app: &tauri::AppHandle) -> Result<Arc<Desk>, String> {
    let links = AppLinks::new(app.clone());
    links.computers()?;
    Ok(DESK
        .get_or_init(|| Arc::new(Desk::new(linked(), Box::new(links))))
        .clone())
}

/// This computer's address on the local network. `None` without one, and while the person chose to
/// be reached over Tailscale only.
fn network_address() -> Option<Ipv4Addr> {
    if hub().use_tailscale() {
        return None;
    }
    crate::remote::util::local_ip()
        .parse::<Ipv4Addr>()
        .ok()
        .filter(|ip| !ip.is_loopback())
}

/// Where remote control answers there when it did not say, because it is off for now.
fn default_url(ip: IpAddr) -> String {
    match ip.to_canonical() {
        IpAddr::V4(ip) => format!("http://{ip}:{HTTP_START}"),
        IpAddr::V6(ip) => format!("http://[{ip}]:{HTTP_START}"),
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}
