//! Finding other computers with Alethe on this network, and being found: DNS-SD over multicast DNS,
//! service `_alethe._tcp`. The announcement says only which computer this is, its name, its system
//! and the version of the link request.

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr};
use std::sync::{Arc, Weak};
use std::thread;
use std::time::{Duration, Instant};

use mdns_sd::{IfKind, ResolvedService, ServiceDaemon, ServiceEvent, ServiceInfo};

use super::super::store::{clean_name, clean_platform};
use super::messages::{Caller, VERSION};
use super::{lock, Desk};

const SERVICE: &str = "_alethe._tcp.local.";
const MAX_FOUND: usize = 24;
const HOST_CHARACTERS: usize = 12;
/// A firewall here may drop the question of another computer, but not what this one says unasked.
/// So the two find each other when only one of them can hear.
const REPEAT: Duration = Duration::from_secs(5);

/// A computer that announces itself. Nothing here is proven: the number both people compare is what
/// proves which computer it is.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Found {
    pub machine_id: String,
    pub name: String,
    pub platform: String,
    /// `http://<ip>:<port>` of its link requests.
    pub address: String,
}

/// This computer on the network, until dropped.
pub(super) struct Air {
    daemon: ServiceDaemon,
    announcement: ServiceInfo,
}

impl Air {
    /// Announces on the interface of `ip` only, so no other network hears of it.
    pub(super) fn announce(caller: &Caller, ip: Ipv4Addr, port: u16) -> Result<Self, String> {
        let failed = |error: mdns_sd::Error| format!("the network could not be searched: {error}");
        let air = Self {
            daemon: ServiceDaemon::new().map_err(failed)?,
            announcement: announcement(caller, ip, port).map_err(failed)?,
        };
        air.daemon.disable_interface(IfKind::All).map_err(failed)?;
        air.daemon
            .enable_interface(IfKind::Addr(IpAddr::V4(ip)))
            .map_err(failed)?;
        air.daemon
            .register(air.announcement.clone())
            .map_err(failed)?;
        Ok(air)
    }

    /// Keeps the desk's list of computers up to date, and says who this one is again and again, until
    /// [`Air::stop_browsing`].
    pub(super) fn browse(&self, desk: &Arc<Desk>) -> Result<(), String> {
        let events = self
            .daemon
            .browse(SERVICE)
            .map_err(|error| format!("the network could not be searched: {error}"))?;
        let desk: Weak<Desk> = Arc::downgrade(desk);
        let (daemon, announcement) = (self.daemon.clone(), self.announcement.clone());
        thread::spawn(move || {
            let mut said_at = Instant::now();
            while !events.is_disconnected() {
                let event = events
                    .recv_timeout(REPEAT.saturating_sub(said_at.elapsed()))
                    .ok();
                let Some(desk) = desk.upgrade() else { break };
                if said_at.elapsed() >= REPEAT {
                    said_at = Instant::now();
                    if daemon.register(announcement.clone()).is_err() {
                        break;
                    }
                }
                let Some(event) = event else { continue };
                match event {
                    ServiceEvent::ServiceResolved(service) => {
                        if let Some(found) = read(&service) {
                            desk.found(service.get_fullname(), found);
                        }
                    }
                    ServiceEvent::ServiceRemoved(_, name) => desk.gone(&name),
                    ServiceEvent::SearchStopped(_) => break,
                    _ => {}
                }
            }
        });
        Ok(())
    }

    pub(super) fn stop_browsing(&self) {
        let _ = self.daemon.stop_browse(SERVICE);
    }
}

impl Drop for Air {
    fn drop(&mut self) {
        // Says goodbye too, so the others forget this computer at once.
        let _ = self.daemon.shutdown();
    }
}

pub(super) fn announcement(
    caller: &Caller,
    ip: Ipv4Addr,
    port: u16,
) -> Result<ServiceInfo, mdns_sd::Error> {
    let short: String = caller
        .machine_id
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .take(HOST_CHARACTERS)
        .collect();
    let instance = format!("alethe-{}", short.to_lowercase());
    let version = VERSION.to_string();
    let properties = [
        ("id", caller.machine_id.as_str()),
        ("name", caller.name.as_str()),
        ("os", caller.platform.as_str()),
        ("v", version.as_str()),
    ];
    ServiceInfo::new(
        SERVICE,
        &instance,
        &format!("{instance}.local."),
        IpAddr::V4(ip),
        port,
        &properties[..],
    )
}

/// `None` for an announcement this version cannot link with.
pub(super) fn read(service: &ResolvedService) -> Option<Found> {
    let text = |key: &str| service.get_property_val_str(key).map(ToOwned::to_owned);
    if text("v")? != VERSION.to_string() {
        return None;
    }
    let caller = Caller {
        machine_id: text("id")?,
        name: text("name")?,
        platform: text("os")?,
    };
    // The lowest, so the same announcement always gives the same address.
    let ip = service.get_addresses_v4().into_iter().min()?;
    caller.is_plausible().then(|| Found {
        machine_id: caller.machine_id,
        name: clean_name(&caller.name),
        platform: clean_platform(&caller.platform),
        address: format!("http://{ip}:{}", service.get_port()),
    })
}

/// By the full name of the announcement, which is what a goodbye carries.
#[derive(Default)]
pub(super) struct Nearby(HashMap<String, Found>);

impl Nearby {
    pub(super) fn sorted(&self) -> Vec<Found> {
        let mut found: Vec<Found> = self.0.values().cloned().collect();
        found.sort_by(|a, b| (&a.name, &a.machine_id).cmp(&(&b.name, &b.machine_id)));
        found
    }
}

impl Desk {
    pub(super) fn found(&self, announcement: &str, found: Found) {
        if found.machine_id == self.linked.store.machine_id() {
            return;
        }
        let mut nearby = lock(&self.nearby);
        let is_known = nearby.0.contains_key(announcement);
        if !is_known && nearby.0.len() >= MAX_FOUND {
            return;
        }
        if nearby.0.insert(announcement.to_string(), found.clone()) == Some(found) {
            return;
        }
        drop(nearby);
        self.host.desk_changed();
    }

    pub(super) fn gone(&self, announcement: &str) {
        if lock(&self.nearby).0.remove(announcement).is_some() {
            self.host.desk_changed();
        }
    }

    pub(super) fn nearby(&self) -> Vec<Found> {
        lock(&self.nearby).sorted()
    }

    pub(super) fn forget_nearby(&self) {
        *lock(&self.nearby) = Nearby::default();
    }
}
