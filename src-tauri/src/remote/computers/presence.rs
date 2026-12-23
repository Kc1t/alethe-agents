//! Tells the linked computers where this one answers. Its port and address change with a restart or
//! another network, and until it calls them they only know the old ones.

use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use super::{commands, Client, LinkedComputers};
use crate::remote::RemoteHub;

pub(crate) const HELLO_EVERY: Duration = Duration::from_secs(60);
/// How long turning remote control off can go unnoticed here.
const LOOK_EVERY: Duration = Duration::from_secs(1);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Presence {
    /// Remote control was turned off, or started again elsewhere.
    Over,
    /// The address it listens on is no longer this computer's.
    Moved,
}

/// Says hello at once and then every `every`, while `generation` of the listeners is live. The call
/// carries this computer's address, which is what the other side keeps.
pub(crate) fn stay_known(
    linked: &Arc<LinkedComputers>,
    hub: &RemoteHub,
    generation: u64,
    every: Duration,
) -> Presence {
    while hub.is_active(generation) {
        if linked.has_any() {
            if hub.has_moved() {
                return Presence::Moved;
            }
            let client = Client::new(Arc::clone(linked), hub.http_url());
            tauri::async_runtime::block_on(commands::statuses(linked, &client));
        }
        let next = Instant::now() + every;
        while hub.is_active(generation) && Instant::now() < next {
            thread::sleep(LOOK_EVERY.min(every));
        }
    }
    Presence::Over
}
