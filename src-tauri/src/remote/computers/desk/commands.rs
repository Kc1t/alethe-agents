//! What the Computers screen does. Everything here is started by the person at this computer.

use std::sync::Arc;

use serde::Serialize;
use tauri::AppHandle;

use super::outgoing::Progress;
use super::{desk, network_address, Desk, LinkError};
use crate::remote::computers::{LinkErrorKind, OFF_HERE};
use crate::remote::hub;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct DeskComputer {
    pub name: String,
    pub platform: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct NearbyComputer {
    pub id: String,
    pub name: String,
    pub platform: String,
}

/// Whether this computer can be found by the others.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DeskNetwork {
    Lan,
    /// The person chose to be reached over Tailscale only, where nobody can be found.
    Tailscale,
    None,
    /// The network could not be searched. A pasted link still works.
    Blocked,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LinkProgress {
    Comparing,
    Waiting,
    Linked,
    Refused,
    Expired,
    Failed,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct OutgoingLink {
    pub name: String,
    pub platform: String,
    pub code: String,
    pub progress: LinkProgress,
    /// Why it failed.
    pub error: Option<LinkErrorKind>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IncomingLink {
    pub name: String,
    pub platform: String,
    pub code: String,
    /// Accepted here; the other side did not confirm yet.
    pub accepted: bool,
    pub expires_in: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct LinkDesk {
    pub here: DeskComputer,
    pub network: DeskNetwork,
    pub nearby: Vec<NearbyComputer>,
    pub outgoing: Option<OutgoingLink>,
    pub incoming: Option<IncomingLink>,
}

pub(super) fn view(desk: &Desk, network: DeskNetwork) -> LinkDesk {
    let here = desk.caller();
    let links = desk.linked.store.computers();
    let nearby = desk
        .nearby()
        .into_iter()
        .filter(|found| links.iter().all(|link| link.machine_id != found.machine_id))
        .map(|found| NearbyComputer {
            id: found.machine_id,
            name: found.name,
            platform: found.platform,
        })
        .collect();
    LinkDesk {
        here: DeskComputer {
            name: here.name,
            platform: here.platform,
        },
        network,
        nearby,
        outgoing: desk.asked().map(|asked| {
            let (progress, error) = match asked.progress {
                Progress::Comparing => (LinkProgress::Comparing, None),
                Progress::Waiting => (LinkProgress::Waiting, None),
                Progress::Linked => (LinkProgress::Linked, None),
                Progress::Refused => (LinkProgress::Refused, None),
                Progress::Expired => (LinkProgress::Expired, None),
                Progress::Failed(kind) => (LinkProgress::Failed, Some(kind)),
            };
            OutgoingLink {
                name: asked.name,
                platform: asked.platform,
                code: asked.code,
                progress,
                error,
            }
        }),
        incoming: desk.seen().map(|seen| IncomingLink {
            name: seen.name,
            platform: seen.platform,
            code: seen.code,
            accepted: seen.accepted,
            expires_in: seen.expires_in.as_secs(),
        }),
    }
}

fn network(desk: &Desk) -> DeskNetwork {
    if hub().use_tailscale() {
        DeskNetwork::Tailscale
    } else if desk.is_blocked() {
        DeskNetwork::Blocked
    } else if network_address().is_some() {
        DeskNetwork::Lan
    } else {
        DeskNetwork::None
    }
}

fn active_desk(app: &AppHandle) -> Result<Arc<Desk>, String> {
    let desk = desk(app)?;
    if !desk.linked.is_active() {
        return Err(OFF_HERE.to_string());
    }
    Ok(desk)
}

/// Turns linked computers on or off as a whole: being found, link requests and calls, both ways. The
/// links stay stored, so turning it on again needs no new link.
#[tauri::command(async)]
pub fn linked_computers_set_active(app: AppHandle, active: bool) -> Result<(), String> {
    let desk = desk(&app)?;
    desk.linked.set_active(active);
    desk.active_changed(network_address());
    Ok(())
}

/// What the screen shows now.
#[tauri::command(async)]
pub fn link_desk(app: AppHandle) -> Result<LinkDesk, String> {
    let desk = active_desk(&app)?;
    Ok(view(&desk, network(&desk)))
}

/// The Computers screen opened or closed: this computer is announced and looks for others while it
/// is open.
#[tauri::command(async)]
pub fn link_desk_set_open(app: AppHandle, open: bool) -> Result<LinkDesk, String> {
    let desk = active_desk(&app)?;
    if !open {
        desk.finish_accepted();
    }
    desk.set_screen_open(open, network_address());
    Ok(view(&desk, network(&desk)))
}

/// Asks a computer found on the network to link. Ends with the number to compare.
#[tauri::command]
pub async fn link_desk_ask(app: AppHandle, id: String) -> Result<(), LinkError> {
    let desk = active_desk(&app).map_err(|error| LinkError::new(LinkErrorKind::Refused, error))?;
    let found = desk
        .nearby()
        .into_iter()
        .find(|found| found.machine_id == id)
        .ok_or_else(|| LinkError::new(LinkErrorKind::Unreachable, "it is not on this network"))?;
    desk.ask(&found).await?;
    tauri::async_runtime::spawn(Arc::clone(&desk).follow());
    Ok(())
}

/// The person here saw the same number on the other computer.
#[tauri::command(async)]
pub fn link_desk_confirm(app: AppHandle) -> Result<(), String> {
    active_desk(&app)?.confirm();
    Ok(())
}

/// Gives up the request made here, or puts away one that ended.
#[tauri::command]
pub async fn link_desk_cancel(app: AppHandle) -> Result<(), String> {
    desk(&app)?.cancel().await;
    Ok(())
}

/// The person here accepted or refused the request another computer made.
#[tauri::command(async)]
pub fn link_desk_answer(app: AppHandle, accept: bool) -> Result<bool, String> {
    Ok(active_desk(&app)?.answer_person(accept))
}
