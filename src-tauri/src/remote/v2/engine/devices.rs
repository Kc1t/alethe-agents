//! Phones: which ones are connected (held approvals need one), the pairing request waiting for
//! the person to compare the four words, and removals the trust store has not saved yet.

use std::sync::Arc;

use alethe_host::{DeviceEvent, PairingPolicy, PairingRequest};
use alethe_proto::ids::DeviceId;

use super::Engine;
use crate::remote::v2::desktop::UiEvent;

/// A phone that finished the pairing handshake and waits for the person's answer.
#[derive(Clone, Debug)]
pub(crate) struct PendingPairing {
    pub(crate) request: PairingRequest,
}

impl Engine {
    /// Must return at once: anything slow (answering held requests) runs on its own thread.
    pub(crate) fn device_event(&self, event: DeviceEvent) {
        let mut orphaned = Vec::new();
        {
            let mut state = self.lock();
            match &event {
                DeviceEvent::Connected { device, .. } => {
                    state.phones.insert(*device);
                }
                DeviceEvent::Disconnected { device }
                | DeviceEvent::Revoked { device }
                | DeviceEvent::Unpaired { device } => {
                    if !matches!(event, DeviceEvent::Disconnected { .. }) {
                        state.unsaved_removals.remove(device);
                    }
                    state.phones.remove(device);
                    // With no phone left, nobody can answer what waits for one.
                    if state.phones.is_empty() {
                        orphaned = state.holds.keys().cloned().collect();
                    }
                }
                DeviceEvent::Paired { device, .. } => {
                    state.pairing = None;
                    state.unsaved_removals.remove(device);
                }
                DeviceEvent::PairingFailed { .. } => {
                    state.pairing = None;
                }
            }
        }
        if !orphaned.is_empty() {
            let desktop = Arc::clone(&self.desktop);
            std::thread::spawn(move || desktop.permission_release(&orphaned));
        }
        self.desktop.ui_event(UiEvent::Changed);
    }

    pub(crate) fn pairing_request(&self, request: &PairingRequest) -> PairingPolicy {
        self.lock().pairing = Some(PendingPairing {
            request: request.clone(),
        });
        self.desktop.ui_event(UiEvent::PairingRequest);
        PairingPolicy::AskUser
    }

    pub(crate) fn pending_pairing(&self) -> Option<PendingPairing> {
        self.lock().pairing.clone()
    }

    /// The person removes `device`. Marked before the removal runs: when its save fails, the host
    /// retries, and its `Revoked` event, whenever it comes, clears the mark.
    pub(crate) fn removing(&self, device: DeviceId, name: String) {
        self.lock().unsaved_removals.insert(device, name);
    }

    /// The removal of `device` is saved.
    pub(crate) fn removed(&self, device: &DeviceId) {
        self.lock().unsaved_removals.remove(device);
    }

    /// Names of the phones the person removed that the trust store still lists (`held`): their
    /// removal is not saved yet. A mark whose phone the store let go of some other way is ignored.
    pub(crate) fn unsaved_removals(&self, held: impl Fn(&DeviceId) -> bool) -> Vec<String> {
        let marked: Vec<(DeviceId, String)> = self
            .lock()
            .unsaved_removals
            .iter()
            .map(|(device, name)| (*device, name.clone()))
            .collect();
        let mut names: Vec<String> = marked
            .into_iter()
            .filter(|(device, _)| held(device))
            .map(|(_, name)| name)
            .collect();
        names.sort();
        names
    }

    /// The person answered (or the request went away).
    pub(crate) fn clear_pairing(&self, request: u64) {
        let mut state = self.lock();
        if state
            .pairing
            .as_ref()
            .is_some_and(|pending| pending.request.id == request)
        {
            state.pairing = None;
        }
    }
}
