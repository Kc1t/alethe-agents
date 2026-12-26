//! Commands for the remote control page, callable from the main window only: the v2 switch,
//! pairing with its four words, the trusted phones, and the window's answer when a phone starts
//! a session.

use std::sync::Arc;

use alethe_host::HostHandle;
use alethe_proto::ids::DeviceId;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, WebviewWindow};

use super::app_desktop::{AppDesktop, MAIN_WINDOW};
use super::engine::Engine;
use super::{service, Offer};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteV2Info {
    enabled: bool,
    running: bool,
    starting: bool,
    port: Option<u16>,
    error: Option<String>,
    pairing: Option<RemoteV2Pairing>,
    request: Option<RemoteV2PairingRequest>,
    devices: Vec<RemoteV2Device>,
    /// Phones removed and refused whose removal is not saved yet: a restart before the save
    /// could trust them again.
    unsaved_removals: Vec<String>,
}

/// The open pairing window. The QR code carries its one-time secret; the URI itself is not
/// handed to the page.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteV2Pairing {
    code: Option<String>,
    /// Unix milliseconds.
    expires_at: u64,
    qr_svg: String,
}

/// A phone that finished the handshake and waits for the person to compare the words.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteV2PairingRequest {
    id: u64,
    name: String,
    os: String,
    model: Option<String>,
    words: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteV2Device {
    id: String,
    name: String,
    os: String,
    model: Option<String>,
    /// Unix milliseconds.
    paired_at: u64,
    last_seen_at: u64,
    connected: bool,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum PairingAction {
    Open,
    Close,
    Approve { id: u64 },
    Reject { id: u64 },
}

fn require_main(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == MAIN_WINDOW {
        Ok(())
    } else {
        Err(format!(
            "window {} may not control remote access",
            window.label()
        ))
    }
}

fn not_running() -> String {
    "Remote access v2 is not running".to_owned()
}

/// The running host's handle and engine, taken out of the service lock.
fn host() -> Result<(HostHandle, Arc<Engine>, u16), String> {
    let service = service();
    let running = service.running.as_ref().ok_or_else(not_running)?;
    Ok((
        running.handle.clone(),
        Arc::clone(&running.engine),
        running.port,
    ))
}

fn info() -> RemoteV2Info {
    let (enabled, starting, error, running) = {
        let mut service = service();
        let running = service.running.as_mut().map(|running| {
            if !running.handle.is_pairing_open() {
                running.offer = None;
            }
            (
                running.handle.clone(),
                Arc::clone(&running.engine),
                running.port,
                running.offer.clone(),
                Arc::clone(&running.trust),
            )
        });
        (
            super::approvals_enabled(),
            service.starting,
            service.error.clone(),
            running,
        )
    };
    let Some((handle, engine, port, offer, trust)) = running else {
        return RemoteV2Info {
            enabled,
            running: false,
            starting,
            port: None,
            error,
            pairing: None,
            request: None,
            devices: Vec::new(),
            unsaved_removals: Vec::new(),
        };
    };
    let connected = handle.connected_devices();
    let devices = handle
        .trusted_devices()
        .into_iter()
        .map(|device| RemoteV2Device {
            id: device.id.to_hex(),
            name: device.name,
            os: device.os.wire_name().to_owned(),
            model: device.model,
            paired_at: device.paired_at,
            last_seen_at: device.last_seen_at,
            connected: connected.contains(&device.id),
        })
        .collect();
    let request = engine
        .pending_pairing()
        .map(|pending| RemoteV2PairingRequest {
            id: pending.request.id,
            name: pending.request.name,
            os: pending.request.os.wire_name().to_owned(),
            model: pending.request.model,
            words: pending
                .request
                .words
                .iter()
                .map(|word| (*word).to_owned())
                .collect(),
        });
    RemoteV2Info {
        enabled,
        running: true,
        starting,
        port: Some(port),
        error,
        pairing: offer.map(|offer| RemoteV2Pairing {
            code: offer.offer.code,
            expires_at: offer.offer.expires_at.saturating_mul(1000),
            qr_svg: offer.qr_svg,
        }),
        request,
        devices,
        unsaved_removals: engine.unsaved_removals(|device| trust.holds(device)),
    }
}

fn open_pairing() -> Result<(), String> {
    let (handle, _, port) = host()?;
    let addresses = super::pairing_addresses(port);
    if addresses.is_empty() {
        return Err("This computer has no network address a phone can reach".to_owned());
    }
    let offer = handle.open_pairing(&addresses).ok_or_else(not_running)?;
    let qr_svg = super::qr_svg(&offer.uri)?;
    if let Some(running) = service().running.as_mut() {
        running.offer = Some(Offer { offer, qr_svg });
    }
    Ok(())
}

fn close_pairing() -> Result<(), String> {
    let (handle, _, _) = host()?;
    handle.close_pairing();
    if let Some(running) = service().running.as_mut() {
        running.offer = None;
    }
    Ok(())
}

fn resolve_pairing(id: u64, approve: bool) -> Result<(), String> {
    let (handle, engine, _) = host()?;
    let resolved = handle.resolve_pairing(id, approve);
    engine.clear_pairing(id);
    if resolved {
        Ok(())
    } else {
        Err("This pairing request is no longer waiting".to_owned())
    }
}

#[tauri::command(async)]
pub fn remote_v2_info(window: WebviewWindow) -> Result<RemoteV2Info, String> {
    require_main(&window)?;
    Ok(info())
}

#[tauri::command(async)]
pub fn remote_v2_set_enabled(
    app: AppHandle,
    window: WebviewWindow,
    enabled: bool,
) -> Result<RemoteV2Info, String> {
    require_main(&window)?;
    super::set_enabled(&app, enabled)?;
    Ok(info())
}

#[tauri::command(async)]
pub fn remote_v2_pairing(
    window: WebviewWindow,
    action: PairingAction,
) -> Result<RemoteV2Info, String> {
    require_main(&window)?;
    match action {
        PairingAction::Open => open_pairing()?,
        PairingAction::Close => close_pairing()?,
        PairingAction::Approve { id } => resolve_pairing(id, true)?,
        PairingAction::Reject { id } => resolve_pairing(id, false)?,
    }
    Ok(info())
}

#[tauri::command(async)]
pub fn remote_v2_revoke_device(window: WebviewWindow, id: String) -> Result<RemoteV2Info, String> {
    require_main(&window)?;
    let device = DeviceId::from_hex(&id).ok_or_else(|| "Unknown device".to_owned())?;
    let (handle, engine, _) = host()?;
    if let Some(known) = handle
        .trusted_devices()
        .into_iter()
        .find(|known| known.id == device)
    {
        engine.removing(device, known.name);
    }
    if handle.revoke_device(&device) {
        engine.removed(&device);
    }
    Ok(info())
}

/// The window created the tab a phone asked for (`session_id`), or could not (`error`).
#[tauri::command(async)]
pub fn remote_v2_session_created(
    window: WebviewWindow,
    request_id: u64,
    session_id: Option<String>,
    error: Option<String>,
) -> Result<(), String> {
    require_main(&window)?;
    let desktop: Option<Arc<AppDesktop>> = service()
        .running
        .as_ref()
        .map(|running| Arc::clone(&running.desktop));
    let result = match (session_id.filter(|id| !id.is_empty()), error) {
        (Some(id), _) => Ok(id),
        (None, Some(error)) => Err(error),
        (None, None) => Err("the window created no session".to_owned()),
    };
    if let Some(desktop) = desktop {
        desktop.session_created(request_id, result);
    }
    Ok(())
}
