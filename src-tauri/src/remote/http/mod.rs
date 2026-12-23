//! The LAN HTTP listener: pairing, the `/api/*` surface, and the static
//! remote-client asset bundle.

use serde::Deserialize;
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager};

use crate::pty::PtySessions;

use super::appearance::{projects_document, remote_appearance, selected_brand_icon};
use super::computers::{linked, AppLinks, LinkedCalls, LinkedComputers};
use super::pty_bridge::{read_pty_size, read_scrollback, write_remote};
use super::util::{query_value, sanitize_remote_message};
use super::workspace::{
    orchestration_snapshot, project_exists, pty_agent, pty_is_shared, shared_tab,
    workspace_snapshot,
};
use super::{
    ConnectionGuard, RemoteHub, ACCEPT_FAILURES, ACCEPT_PAUSE, IDLE_DISABLE_SECS, MAX_BODY,
    MAX_MESSAGE, MAX_REQUEST, MAX_SCROLLBACK, MAX_STATIC_ASSET, SOCKET_TIMEOUT,
};

mod api;
mod respond;
use api::*;
#[cfg(test)]
pub(super) use respond::read_request;
use respond::*;

const COMPUTERS_ROUTE: &str = "/api/computers/";
const MAX_TRANSCRIPT_EVENTS: usize = 160;
const CACHE_NO_STORE: &str = "no-store";
const CACHE_IMMUTABLE: &str = "public, max-age=31536000, immutable";

pub(crate) fn run_http(
    listener: TcpListener,
    app: AppHandle,
    hub: Arc<RemoteHub>,
    sessions: PtySessions,
    generation: u64,
) {
    let mut failures = 0;
    while hub.is_active(generation) {
        let stream = match listener.accept() {
            Ok((stream, _)) => {
                failures = 0;
                stream
            }
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                if hub.is_idle(IDLE_DISABLE_SECS) && !linked().has_any() {
                    if super::stop_generation(&hub, generation) {
                        eprintln!(
                            "[remote] auto-disabled after {}s with no paired device",
                            IDLE_DISABLE_SECS
                        );
                        let _ = app.emit("remote://auto-disabled", ());
                    }
                    break;
                }
                thread::sleep(Duration::from_millis(50));
                continue;
            }
            Err(_) if failures < ACCEPT_FAILURES => {
                failures += 1;
                thread::sleep(ACCEPT_PAUSE);
                continue;
            }
            Err(_) => break,
        };
        let Some(guard) = ConnectionGuard::acquire(&hub) else {
            continue;
        };
        let mut stream = stream;
        let _ = stream.set_nonblocking(false);
        let _ = stream.set_read_timeout(Some(SOCKET_TIMEOUT));
        let _ = stream.set_write_timeout(Some(SOCKET_TIMEOUT));
        let hub = Arc::clone(&hub);
        let sessions = Arc::clone(&sessions);
        let app = app.clone();
        thread::spawn(move || {
            let _guard = guard;
            if let Err(error) = handle_http(&mut stream, &app, &hub, &sessions, generation) {
                eprintln!("[remote] HTTP request failed: {error}");
                let _ = respond(
                    &mut stream,
                    400,
                    "application/json",
                    r#"{"error":"Bad request"}"#,
                );
            }
        });
    }
    // Reached with the generation still live only when the listener itself
    // died; never leave remote control half up with one listener gone.
    if super::stop_generation(&hub, generation) {
        eprintln!("[remote] LAN HTTP listener stopped unexpectedly");
        let _ = app.emit("remote://start-failed", ());
    }
}

fn handle_http(
    stream: &mut TcpStream,
    app: &AppHandle,
    hub: &Arc<RemoteHub>,
    sessions: &PtySessions,
    generation: u64,
) -> Result<(), String> {
    let address = stream
        .peer_addr()
        .map(|address| address.to_string())
        .unwrap_or_else(|_| "Unknown device".into());
    if hub.auth_blocked(&address) {
        return respond(
            stream,
            429,
            "application/json",
            r#"{"error":"Too many failed attempts"}"#,
        );
    }
    if !hub.is_active(generation) {
        return respond(
            stream,
            403,
            "application/json",
            r#"{"error":"Remote control is disabled"}"#,
        );
    }
    let (head, body) = read_request(stream)?;
    let first = head.split("\r\n").next().unwrap_or("");
    let mut parts = first.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("/");
    let path = target.split('?').next().unwrap_or("/");

    if path.starts_with(COMPUTERS_ROUTE) {
        let computers = linked();
        computers
            .store
            .open(&crate::system::paths::computers_file_path(app)?)?;
        let request = ComputerRequest {
            method,
            path,
            body: &body,
            address: &address,
        };
        return answer_computer(
            stream,
            &request,
            hub,
            &computers,
            &AppLinks::new(app.clone()),
        );
    }

    if path == "/api/pair" && method == "POST" {
        let payload: PairRequest = serde_json::from_slice(&body).map_err(|e| e.to_string())?;
        let name: String = payload
            .device_name
            .unwrap_or_else(|| "Remote device".into())
            .chars()
            .take(48)
            .collect();
        return match hub.pair(&payload.token, name, address.clone()) {
            Ok((id, session_token)) => {
                hub.clear_auth_failures(&address);
                eprintln!("[remote] device {id} paired from {address}");
                let info = hub.info();
                respond(
                    stream,
                    200,
                    "application/json",
                    &json!({
                        "sessionToken": session_token,
                        "deviceId": id,
                        "wsUrl": info.ws_url,
                        "readOnly": info.read_only,
                        "allowShellInput": info.allow_shell_input,
                        "sessionExpirySecs": info.session_expiry_secs,
                    })
                    .to_string(),
                )
            }
            Err(message) => {
                hub.record_auth_failure(&address);
                respond(
                    stream,
                    401,
                    "application/json",
                    &json!({ "error": message }).to_string(),
                )
            }
        };
    }

    if path == "/appearance.json" && method == "GET" {
        return respond(
            stream,
            200,
            "application/json",
            &remote_appearance(app).to_string(),
        );
    }

    if path.starts_with("/api/") {
        let Some(session_id) = hub.session_id_for(&bearer_token(&head)) else {
            hub.record_auth_failure(&address);
            return respond(
                stream,
                401,
                "application/json",
                r#"{"error":"Remote session is not valid"}"#,
            );
        };
        hub.clear_auth_failures(&address);
        return handle_api(
            stream, app, hub, sessions, generation, session_id, method, target, &body,
        );
    }

    match path {
        "/" | "/index.html" => respond_large(
            stream,
            200,
            "text/html; charset=utf-8",
            include_str!("../../../remote/index.html"),
        ),
        "/app.js" => respond_large(
            stream,
            200,
            "text/javascript; charset=utf-8",
            include_str!("../../../remote/app.js"),
        ),
        "/locales.js" => respond_large(
            stream,
            200,
            "application/javascript; charset=utf-8",
            include_str!("../../../remote/locales.js"),
        ),
        "/app.css" => respond_large(
            stream,
            200,
            "text/css; charset=utf-8",
            include_str!("../../../remote/app.css"),
        ),
        "/theme.css" => respond(
            stream,
            200,
            "text/css; charset=utf-8",
            include_str!("../../../../src/styles/theme.css"),
        ),
        "/vendor/xterm.js" => respond_immutable_asset(
            stream,
            200,
            "text/javascript; charset=utf-8",
            // Staged by build.rs from node_modules (a stub when npm packages are missing).
            include_str!(concat!(env!("OUT_DIR"), "/xterm.js")),
        ),
        "/vendor/xterm.css" => respond_immutable_asset(
            stream,
            200,
            "text/css; charset=utf-8",
            include_str!(concat!(env!("OUT_DIR"), "/xterm.css")),
        ),
        "/vendor/addon-unicode11.js" => respond_immutable_asset(
            stream,
            200,
            "text/javascript; charset=utf-8",
            include_str!(concat!(env!("OUT_DIR"), "/addon-unicode11.js")),
        ),
        "/brand-icon.png" => respond_asset_bytes(
            stream,
            200,
            "image/png",
            selected_brand_icon(&projects_document(app)),
        ),
        "/assets/fonts/CaskaydiaCoveNerdFontMono-Regular.woff2" => respond_immutable_asset_bytes(
            stream,
            200,
            "font/woff2",
            include_bytes!("../../../../src/assets/fonts/CaskaydiaCoveNerdFontMono-Regular.woff2"),
        ),
        "/assets/fonts/CaskaydiaCoveNerdFontMono-Bold.woff2" => respond_immutable_asset_bytes(
            stream,
            200,
            "font/woff2",
            include_bytes!("../../../../src/assets/fonts/CaskaydiaCoveNerdFontMono-Bold.woff2"),
        ),
        "/assets/fonts/CaskaydiaCoveNerdFontMono-Italic.woff2" => respond_immutable_asset_bytes(
            stream,
            200,
            "font/woff2",
            include_bytes!("../../../../src/assets/fonts/CaskaydiaCoveNerdFontMono-Italic.woff2"),
        ),
        "/assets/fonts/CaskaydiaCoveNerdFontMono-BoldItalic.woff2" => {
            respond_immutable_asset_bytes(
                stream,
                200,
                "font/woff2",
                include_bytes!(
                    "../../../../src/assets/fonts/CaskaydiaCoveNerdFontMono-BoldItalic.woff2"
                ),
            )
        }
        "/manifest.webmanifest" => respond(
            stream,
            200,
            "application/manifest+json",
            include_str!("../../../remote/manifest.webmanifest"),
        ),
        "/assets/agents/claude.png" => respond_immutable_asset_bytes(
            stream,
            200,
            "image/png",
            include_bytes!("../../../../src/assets/claude-code.png"),
        ),
        "/assets/agents/codex.png" => respond_immutable_asset_bytes(
            stream,
            200,
            "image/png",
            include_bytes!("../../../../src/assets/codex.png"),
        ),
        "/assets/agents/opencode.png" => respond_immutable_asset_bytes(
            stream,
            200,
            "image/png",
            include_bytes!("../../../../src/assets/open-white.png"),
        ),
        _ => respond(stream, 404, "text/plain", "Not found"),
    }
}

pub(super) struct ComputerRequest<'a> {
    pub method: &'a str,
    pub path: &'a str,
    pub body: &'a [u8],
    pub address: &'a str,
}

/// Answers a request another computer sent, on whatever socket it came in.
pub(super) fn answer_computer(
    stream: &mut TcpStream,
    request: &ComputerRequest<'_>,
    hub: &RemoteHub,
    computers: &LinkedComputers,
    calls: &dyn LinkedCalls,
) -> Result<(), String> {
    match computers.answer(request, hub, calls) {
        Some(answer) => respond_large(stream, answer.status, "application/json", &answer.body),
        None => respond(stream, 404, "application/json", r#"{"error":"Not found"}"#),
    }
}

#[derive(Deserialize)]
struct PairRequest {
    token: String,
    #[serde(rename = "deviceName")]
    device_name: Option<String>,
}

#[cfg(test)]
mod tests;
