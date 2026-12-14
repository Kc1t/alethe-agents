//! A browser tab rendered inside an Alethe pane.
//!
//! Frames arrive over CDP screencast and are forwarded to the frontend, which paints them on a
//! canvas; mouse and keyboard go back the same way. Unlike a native child webview, this is ordinary
//! DOM, so clipping, z-order and dragging come for free.
//!
//! Every pane gets its own tab in the browser `browser_session` owns — the same browser Playwright
//! MCP attaches to, so the agent and the user act on one browser instead of two.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::browser::cdp::{browser_ws_url, CdpClient};
use crate::browser::session::{browser_session_start, BrowserSessionState};

mod lifecycle;
mod params;

pub use params::*;

const DEFAULT_QUALITY: u32 = 60;
const MOUSE_KINDS: [&str; 4] = ["mousePressed", "mouseReleased", "mouseMoved", "mouseWheel"];
const KEY_KINDS: [&str; 3] = ["keyDown", "keyUp", "char"];
const BUTTONS: [&str; 5] = ["none", "left", "middle", "right", "back"];

#[derive(Default)]
pub struct BrowserPaneState {
    client: tokio::sync::Mutex<Option<Arc<CdpClient>>>,
    panes: Arc<Mutex<HashMap<String, PaneAttachment>>>,
}

#[derive(Clone)]
struct PaneAttachment {
    target_id: String,
    session_id: String,
    // The tab this pane opened is its to close, even while it shows an agent's tab instead.
    owned_target: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserPaneInfo {
    pub pane_id: String,
    pub target_id: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FramePayload {
    pub data: String,
    pub device_width: f64,
    pub device_height: f64,
    pub offset_top: f64,
    pub page_scale_factor: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MouseInput {
    pub kind: String,
    pub x: f64,
    pub y: f64,
    pub button: Option<String>,
    pub click_count: Option<u32>,
    pub delta_x: Option<f64>,
    pub delta_y: Option<f64>,
    pub modifiers: Option<u32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyInput {
    pub kind: String,
    pub key: Option<String>,
    pub code: Option<String>,
    pub text: Option<String>,
    pub windows_virtual_key_code: Option<i64>,
    pub modifiers: Option<u32>,
}

fn attachment(
    panes: &Arc<Mutex<HashMap<String, PaneAttachment>>>,
    pane_id: &str,
) -> Result<PaneAttachment, String> {
    panes
        .lock()
        .map_err(|_| "browser pane lock poisoned")?
        .get(pane_id)
        .cloned()
        .ok_or_else(|| "pane_not_attached".to_string())
}

fn pane_for_session(
    panes: &Arc<Mutex<HashMap<String, PaneAttachment>>>,
    session: &str,
) -> Option<String> {
    panes
        .lock()
        .ok()?
        .iter()
        .find(|(_, pane)| pane.session_id == session)
        .map(|(id, _)| id.clone())
}

async fn ensure_client(
    app: &AppHandle,
    state: &BrowserPaneState,
) -> Result<Arc<CdpClient>, String> {
    let mut guard = state.client.lock().await;
    if let Some(client) = guard.as_ref() {
        return Ok(Arc::clone(client));
    }

    let session_state = app.state::<BrowserSessionState>();
    let info = browser_session_start(app.clone(), session_state, None).await?;
    let ws = browser_ws_url(&info.endpoint).await?;
    let client = CdpClient::connect(&ws).await?;

    spawn_frame_pump(app.clone(), Arc::clone(&client), Arc::clone(&state.panes));
    // Without discovery the client never hears about tabs it did not open itself, which is exactly
    // the case that matters: a page an agent just opened.
    let _ = client
        .call(
            "Target.setDiscoverTargets",
            json!({ "discover": true }),
            None,
        )
        .await;
    *guard = Some(Arc::clone(&client));
    Ok(client)
}

fn spawn_frame_pump(
    app: AppHandle,
    client: Arc<CdpClient>,
    panes: Arc<Mutex<HashMap<String, PaneAttachment>>>,
) {
    let offered: Arc<Mutex<std::collections::HashSet<String>>> = Arc::default();
    let mut events = client.subscribe();
    tauri::async_runtime::spawn(async move {
        while let Some(event) = lifecycle::next_event(&mut events).await {
            // A page is worth offering when it first shows a real address. That is usually not when
            // the tab is created: an agent attaching over CDP navigates the blank tab already there,
            // which arrives as targetInfoChanged rather than targetCreated.
            if event.method == "Target.targetCreated" || event.method == "Target.targetInfoChanged"
            {
                if let Some(opened) = opened_page_from(&event.params) {
                    let owned = panes
                        .lock()
                        .map(|panes| {
                            panes
                                .values()
                                .any(|pane| pane.target_id == opened.target_id)
                        })
                        .unwrap_or(false);
                    // Offering the same tab again on every navigation would bury the reader in
                    // notifications about a page they already answered for.
                    let first_time = offered
                        .lock()
                        .map(|mut seen| seen.insert(opened.target_id.clone()))
                        .unwrap_or(false);
                    if !owned && first_time {
                        let _ = app.emit(TARGET_OPENED_EVENT, opened);
                    }
                }
                continue;
            }

            if event.method == "Target.targetDestroyed" {
                if let Some(id) = event.params.get("targetId").and_then(Value::as_str) {
                    if let Ok(mut seen) = offered.lock() {
                        seen.remove(id);
                    }
                }
                continue;
            }
            if event.method != "Page.screencastFrame" {
                continue;
            }
            let Some(session) = event.session_id.clone() else {
                continue;
            };
            let Some(pane_id) = pane_for_session(&panes, &session) else {
                continue;
            };

            if let Some(payload) = frame_payload_from(&event.params) {
                let _ = app.emit(&frame_event_name(&pane_id), payload);
            }
            if let Some(ack) = ack_id_from(&event.params) {
                let _ = client
                    .call(
                        "Page.screencastFrameAck",
                        json!({ "sessionId": ack }),
                        Some(&session),
                    )
                    .await;
            }
        }
    });
}

/// A background tab reports `visibilityState: "hidden"` and Chromium stops rendering it, so its
/// screencast yields no frames at all. Foregrounding the tab is what makes it produce a picture.
async fn bring_to_front(client: &Arc<CdpClient>, session: &str) {
    let _ = client
        .call("Page.bringToFront", Value::Null, Some(session))
        .await;
}

#[tauri::command]
pub async fn browser_pane_open(
    app: AppHandle,
    state: State<'_, BrowserPaneState>,
    pane_id: String,
    url: String,
    width: u32,
    height: u32,
) -> Result<BrowserPaneInfo, String> {
    let client = ensure_client(&app, &state).await?;

    let created = client
        .call("Target.createTarget", json!({ "url": url }), None)
        .await?;
    let target_id = created
        .get("targetId")
        .and_then(Value::as_str)
        .ok_or_else(|| "target_not_created".to_string())?
        .to_string();

    let session_id = lifecycle::prepare_opened_tab(&client, &target_id, width, height).await?;

    let replaced =
        lifecycle::record_opened(&state.panes, pane_id.clone(), &target_id, &session_id)?;
    if let Some(previous) = replaced {
        lifecycle::release(&client, &previous).await;
    }

    bring_to_front(&client, &session_id).await;
    client
        .call(
            "Page.startScreencast",
            screencast_params(width, height),
            Some(&session_id),
        )
        .await?;

    Ok(BrowserPaneInfo { pane_id, target_id })
}

#[tauri::command]
pub async fn browser_pane_close(
    app: AppHandle,
    state: State<'_, BrowserPaneState>,
    pane_id: String,
) -> Result<(), String> {
    let pane = {
        let mut guard = state
            .panes
            .lock()
            .map_err(|_| "browser pane lock poisoned")?;
        guard.remove(&pane_id)
    };
    let Some(pane) = pane else { return Ok(()) };

    let client = ensure_client(&app, &state).await?;
    lifecycle::release(&client, &pane).await;
    Ok(())
}

/// Connects to the shared browser so the app can see what happens inside it. Nothing else does
/// this on its own: a pane connects only when it opens, so without this a page an agent opened
/// would go unnoticed until someone happened to open a pane by hand.
#[tauri::command]
pub async fn browser_pane_observe(
    app: AppHandle,
    state: State<'_, BrowserPaneState>,
) -> Result<(), String> {
    ensure_client(&app, &state).await?;
    Ok(())
}

/// Every page open in the shared browser, including the ones an agent opened.
#[tauri::command]
pub async fn browser_pane_targets(
    app: AppHandle,
    state: State<'_, BrowserPaneState>,
) -> Result<Vec<crate::browser::cdp::CdpTarget>, String> {
    let client = ensure_client(&app, &state).await?;
    client.page_targets().await
}

/// Closes a tab in the shared browser. An agent that navigates a lot leaves tabs behind and
/// nothing else ever reaps them, so this is the only way to get rid of one.
#[tauri::command]
pub async fn browser_pane_close_target(
    app: AppHandle,
    state: State<'_, BrowserPaneState>,
    target_id: String,
) -> Result<(), String> {
    let client = ensure_client(&app, &state).await?;
    client
        .call("Target.closeTarget", json!({ "targetId": target_id }), None)
        .await?;

    lifecycle::forget_closed_target(&state.panes, &target_id);
    Ok(())
}

/// Points the pane at a tab that already exists, so an agent's page can be watched live.
#[tauri::command]
pub async fn browser_pane_watch(
    app: AppHandle,
    state: State<'_, BrowserPaneState>,
    pane_id: String,
    target_id: String,
    width: u32,
    height: u32,
) -> Result<(), String> {
    let client = ensure_client(&app, &state).await?;

    if attachment(&state.panes, &pane_id).is_ok_and(|previous| previous.target_id == target_id) {
        return Ok(());
    }
    let session_id =
        lifecycle::watch_target(&client, &state.panes, pane_id, target_id, width, height).await?;

    bring_to_front(&client, &session_id).await;
    client
        .call(
            "Page.startScreencast",
            screencast_params(width, height),
            Some(&session_id),
        )
        .await?;
    Ok(())
}

#[tauri::command]
pub async fn browser_pane_navigate(
    app: AppHandle,
    state: State<'_, BrowserPaneState>,
    pane_id: String,
    url: String,
) -> Result<(), String> {
    let pane = attachment(&state.panes, &pane_id)?;
    let client = ensure_client(&app, &state).await?;
    client
        .call(
            "Page.navigate",
            json!({ "url": url }),
            Some(&pane.session_id),
        )
        .await?;
    Ok(())
}

#[tauri::command]
pub async fn browser_pane_reload(
    app: AppHandle,
    state: State<'_, BrowserPaneState>,
    pane_id: String,
) -> Result<(), String> {
    let pane = attachment(&state.panes, &pane_id)?;
    let client = ensure_client(&app, &state).await?;
    // A plain reload re-serves whatever the cache holds, which is the opposite of what someone
    // pressing reload on a page they are actively editing wants.
    client
        .call(
            "Page.reload",
            json!({ "ignoreCache": true }),
            Some(&pane.session_id),
        )
        .await?;
    Ok(())
}

/// `delta` is -1 for back and 1 for forward; anything out of range is a no-op rather than an error.
#[tauri::command]
pub async fn browser_pane_history(
    app: AppHandle,
    state: State<'_, BrowserPaneState>,
    pane_id: String,
    delta: i64,
) -> Result<bool, String> {
    let pane = attachment(&state.panes, &pane_id)?;
    let client = ensure_client(&app, &state).await?;
    let history = client
        .call(
            "Page.getNavigationHistory",
            Value::Null,
            Some(&pane.session_id),
        )
        .await?;

    let Some(entry) = history_entry_at(&history, delta) else {
        return Ok(false);
    };
    client
        .call(
            "Page.navigateToHistoryEntry",
            json!({ "entryId": entry }),
            Some(&pane.session_id),
        )
        .await?;
    Ok(true)
}

#[tauri::command]
pub async fn browser_pane_resize(
    app: AppHandle,
    state: State<'_, BrowserPaneState>,
    pane_id: String,
    width: u32,
    height: u32,
) -> Result<(), String> {
    let pane = attachment(&state.panes, &pane_id)?;
    let client = ensure_client(&app, &state).await?;
    client
        .call(
            "Emulation.setDeviceMetricsOverride",
            device_metrics_params(width, height),
            Some(&pane.session_id),
        )
        .await?;
    // Restarting is what makes Chromium emit frames at the new size; the override alone does not.
    let _ = client
        .call("Page.stopScreencast", Value::Null, Some(&pane.session_id))
        .await;
    client
        .call(
            "Page.startScreencast",
            screencast_params(width, height),
            Some(&pane.session_id),
        )
        .await?;
    Ok(())
}

/// Streaming a pane nobody can see is pure waste, so visibility drives the screencast.
#[tauri::command]
pub async fn browser_pane_set_streaming(
    app: AppHandle,
    state: State<'_, BrowserPaneState>,
    pane_id: String,
    streaming: bool,
    width: u32,
    height: u32,
) -> Result<(), String> {
    let pane = attachment(&state.panes, &pane_id)?;
    let client = ensure_client(&app, &state).await?;
    if streaming {
        client
            .call(
                "Page.startScreencast",
                screencast_params(width, height),
                Some(&pane.session_id),
            )
            .await?;
    } else {
        client
            .call("Page.stopScreencast", Value::Null, Some(&pane.session_id))
            .await?;
    }
    Ok(())
}

#[tauri::command]
pub async fn browser_pane_mouse(
    app: AppHandle,
    state: State<'_, BrowserPaneState>,
    pane_id: String,
    input: MouseInput,
) -> Result<(), String> {
    let pane = attachment(&state.panes, &pane_id)?;
    let params = mouse_params(&input)?;
    let client = ensure_client(&app, &state).await?;
    client
        .call("Input.dispatchMouseEvent", params, Some(&pane.session_id))
        .await?;
    Ok(())
}

#[tauri::command]
pub async fn browser_pane_key(
    app: AppHandle,
    state: State<'_, BrowserPaneState>,
    pane_id: String,
    input: KeyInput,
) -> Result<(), String> {
    let pane = attachment(&state.panes, &pane_id)?;
    let params = key_params(&input)?;
    let client = ensure_client(&app, &state).await?;
    client
        .call("Input.dispatchKeyEvent", params, Some(&pane.session_id))
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests;
