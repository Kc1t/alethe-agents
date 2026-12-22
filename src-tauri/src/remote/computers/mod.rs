//! Computers linked to this one. Each can run the workspace tools on the other, over the remote
//! control server, once the person linked them and allowed it. The contract is
//! `docs/COMPUTER_LINK.md`; the macOS app implements the same one.
//!
//! [`server`] answers `/api/computers/*`, [`client`] calls another computer, [`link_box`] encrypts
//! both, [`store`] keeps the links, [`presence`] tells the others where this computer answers,
//! [`desk`] links two computers with a click, and [`app`] connects them to the running app.

mod app;
mod client;
mod commands;
mod desk;
mod link_box;
mod presence;
mod repeats;
mod server;
mod store;
#[cfg(test)]
mod tests;

use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;

pub(crate) use app::AppLinks;
pub(crate) use client::Client;
pub use commands::*;
pub use desk::*;
pub(crate) use presence::{stay_known, Presence, HELLO_EVERY};
use repeats::Repeats;
pub(crate) use server::LinkedCalls;
pub(crate) use store::{ComputerStore, LinkedComputer};

const HELLO: &str = "hello";
const GOODBYE: &str = "goodbye";
const LINK_ID_LENGTH: usize = 21;
const SECRET_LENGTH: usize = 43;
const OFF_HERE: &str =
    "linked computers are turned off here: the person can turn on the Computers plugin";

/// The tools that change something. A call to one carries a `request`, the same however many times
/// it is sent, so an answer lost on the way never runs it twice.
const CHANGING_TOOLS: [&str; 8] = [
    "alethe_open_project",
    "alethe_open_grid",
    "alethe_describe",
    "alethe_create_folder",
    "alethe_open_terminal",
    "alethe_prompt_terminal",
    "alethe_suspend_terminals",
    "alethe_resume_terminal",
];

/// What this computer calls itself to the others.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Identity {
    pub name: String,
    pub platform: &'static str,
}

impl Identity {
    fn of_this_computer() -> Self {
        let platform = if cfg!(target_os = "windows") {
            "windows"
        } else if cfg!(target_os = "macos") {
            "macos"
        } else {
            "linux"
        };
        Self {
            name: store::own_name(sysinfo::System::host_name(), sysinfo::System::name()),
            platform,
        }
    }
}

/// Why a link or a call did not work. The kinds are the ones Settings has a sentence for.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LinkErrorKind {
    InvalidLink,
    ExpiredLink,
    OwnLink,
    LimitReached,
    /// Another request is open there, or this computer asked too often.
    Busy,
    Unsupported,
    Unreachable,
    /// It was reached, but its answer never came.
    Unanswered,
    Refused,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct LinkError {
    pub kind: LinkErrorKind,
    pub message: String,
}

impl LinkError {
    fn new(kind: LinkErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }
}

#[derive(Default)]
struct Traffic {
    /// Nonces answered lately, with when, so a recorded call cannot be sent again.
    nonces: HashMap<String, u64>,
    /// When each link called in the last minute.
    calls: HashMap<String, Vec<u64>>,
}

pub(crate) struct LinkedComputers {
    pub(crate) store: ComputerStore,
    identity: Identity,
    /// Whether the Computers plugin is on. Off until the app says otherwise; while off, this
    /// computer neither answers the others nor calls them.
    active: AtomicBool,
    /// "Let linked computers control this Alethe". Off until the app says otherwise.
    allowed: AtomicBool,
    traffic: Mutex<Traffic>,
    repeats: Repeats,
}

impl LinkedComputers {
    fn new(identity: Identity) -> Self {
        Self {
            store: ComputerStore::default(),
            identity,
            active: AtomicBool::new(false),
            allowed: AtomicBool::new(false),
            traffic: Mutex::default(),
            repeats: Repeats::default(),
        }
    }

    pub(crate) fn identity(&self) -> &Identity {
        &self.identity
    }

    fn set_allowed(&self, allowed: bool) {
        self.allowed.store(allowed, Ordering::SeqCst);
    }

    fn is_allowed(&self) -> bool {
        self.allowed.load(Ordering::SeqCst)
    }

    /// Opens the links of a profile. The Computers plugin may be off in another one, so linked
    /// computers are off there until it says otherwise.
    pub(crate) fn open(&self, path: &Path) -> Result<(), String> {
        if self.store.open(path)? {
            self.set_active(false);
        }
        Ok(())
    }

    fn set_active(&self, active: bool) {
        self.active.store(active, Ordering::SeqCst);
    }

    fn is_active(&self) -> bool {
        self.active.load(Ordering::SeqCst)
    }

    /// While one is linked, remote control stays on however long nobody calls.
    pub(crate) fn has_any(&self) -> bool {
        self.is_active() && !self.store.computers().is_empty()
    }
}

static LINKED: OnceLock<Arc<LinkedComputers>> = OnceLock::new();

pub(crate) fn linked() -> Arc<LinkedComputers> {
    LINKED
        .get_or_init(|| Arc::new(LinkedComputers::new(Identity::of_this_computer())))
        .clone()
}

fn unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64)
        .unwrap_or_default()
}
