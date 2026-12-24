use std::io::Read;
use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

use super::codex::{install_tag, INSTANCE_ENV, PLANNER_ENV};
use super::hook_payload;
use super::hook_settings::hook_log_line;
use super::permissions::{emit_released, pending_permissions};

const HOST: &str = "127.0.0.1";
const DEFAULT_PORT: u16 = 9123;
const MAX_PORT: u16 = 9143;
const BODY_LIMIT: u64 = 1024 * 1024; // 1 MB
static LISTENER_PORT: AtomicU16 = AtomicU16::new(0);
static LISTENER_TOKEN: OnceLock<String> = OnceLock::new();

pub(super) fn init_token() -> &'static str {
    LISTENER_TOKEN.get_or_init(|| nanoid::nanoid!(32))
}

fn check_token(request: &tiny_http::Request) -> bool {
    let expected = init_token();
    // Header names are case-insensitive, and clients do send them lowercased.
    request
        .headers()
        .iter()
        .any(|h| h.field.equiv("X-Alethe-Token") && h.value.as_str() == expected)
}

fn listener_addr(port: u16) -> String {
    format!("{HOST}:{port}")
}

pub(super) fn listener_endpoint(port: u16) -> String {
    format!("http://{HOST}:{port}")
}

fn current_listener_port() -> Option<u16> {
    let port = LISTENER_PORT.load(Ordering::SeqCst);
    (port != 0).then_some(port)
}

pub(super) fn wait_for_listener_port() -> Option<u16> {
    let start = Instant::now();
    loop {
        if let Some(port) = current_listener_port() {
            return Some(port);
        }
        if start.elapsed() >= Duration::from_secs(2) {
            return None;
        }
        std::thread::sleep(Duration::from_millis(25));
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum HookRoute {
    Mcp,
    Spawn,
    Codex,
    OpenCodeStatus,
    Hook,
}

pub(super) fn hook_route(method: &tiny_http::Method, url: &str) -> Result<HookRoute, u16> {
    if method != &tiny_http::Method::Post {
        return Err(405);
    }
    match url {
        "/mcp" => Ok(HookRoute::Mcp),
        "/spawn" => Ok(HookRoute::Spawn),
        "/codex" => Ok(HookRoute::Codex),
        "/opencode-status" => Ok(HookRoute::OpenCodeStatus),
        "/hook" => Ok(HookRoute::Hook),
        _ => Err(404),
    }
}

pub(super) fn accept_hook_request(
    request: tiny_http::Request,
) -> Option<(tiny_http::Request, HookRoute)> {
    let route = hook_route(request.method(), request.url()).and_then(|route| {
        if check_token(&request) {
            return Ok(route);
        }
        Err(401)
    });
    match route {
        Ok(route) => Some((request, route)),
        Err(status) => {
            let _ = request.respond(tiny_http::Response::empty(status));
            None
        }
    }
}

pub fn start_listener(app: AppHandle) {
    // Terminals inherit these; a planner id from the terminal that launched Alethe must not reach workers.
    std::env::set_var(INSTANCE_ENV, install_tag());
    std::env::remove_var(PLANNER_ENV);
    std::thread::spawn(move || {
        let mut last_error: Option<String> = None;
        let mut bound: Option<(tiny_http::Server, u16)> = None;

        for port in DEFAULT_PORT..=MAX_PORT {
            let addr = listener_addr(port);
            match tiny_http::Server::http(&addr) {
                Ok(server) => {
                    bound = Some((server, port));
                    break;
                }
                Err(e) => {
                    last_error = Some(format!("{addr}: {e}"));
                }
            }
        }

        let Some((server, port)) = bound else {
            eprintln!(
                "[agent_events] failed to start listener on {HOST}:{DEFAULT_PORT}-{MAX_PORT}: {}",
                last_error.unwrap_or_else(|| "no detailed error".to_string())
            );
            return;
        };

        LISTENER_PORT.store(port, Ordering::SeqCst);
        eprintln!("[agent_events] listening on {}", listener_addr(port));

        let sweeper = app.clone();
        std::thread::spawn(move || loop {
            pending_permissions().wait_for_expiry();
            let released = pending_permissions().release_expired(Instant::now());
            emit_released(&sweeper, &released, "timeout");
        });

        for request in server.incoming_requests() {
            let Some((mut request, route)) = accept_hook_request(request) else {
                continue;
            };

            let mut body = String::new();
            if let Err(e) = request
                .as_reader()
                .take(BODY_LIMIT)
                .read_to_string(&mut body)
            {
                eprintln!("[agent_events] failed to read body: {e}");
                let _ = request.respond(tiny_http::Response::empty(400));
                continue;
            }

            if route == HookRoute::Mcp {
                let planner = request
                    .headers()
                    .iter()
                    .find(|h| h.field.equiv("X-Alethe-Planner"))
                    .map(|h| h.value.as_str().to_string());
                let app = app.clone();
                std::thread::spawn(move || {
                    let state = app.state::<crate::orchestrator::OrchestratorState>();
                    match crate::orchestrator::handle_mcp_body(
                        Some(&app),
                        &state,
                        &body,
                        planner.as_deref(),
                    ) {
                        Some(payload) => {
                            let header = tiny_http::Header::from_bytes(
                                "Content-Type",
                                "application/json; charset=utf-8",
                            )
                            .expect("static header");
                            let _ = request.respond(
                                tiny_http::Response::from_string(payload).with_header(header),
                            );
                        }
                        None => {
                            let _ = request.respond(tiny_http::Response::empty(202));
                        }
                    }
                });
                continue;
            }

            if route == HookRoute::Spawn {
                match serde_json::from_str::<serde_json::Value>(&body) {
                    Ok(payload) => {
                        let agent = payload
                            .get("agent")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        if !matches!(agent.as_str(), "shell" | "claude" | "codex" | "opencode") {
                            let _ = request.respond(
                                tiny_http::Response::from_string(
                                    "invalid agent (use claude|codex|opencode)",
                                )
                                .with_status_code(400),
                            );
                            continue;
                        }
                        let job_id = payload
                            .get("job_id")
                            .and_then(|value| value.as_str())
                            .map(ToOwned::to_owned)
                            .unwrap_or_else(|| format!("sandbox-job-{}", nanoid::nanoid!(10)));
                        let mut event_payload = payload;
                        if let Some(object) = event_payload.as_object_mut() {
                            object.insert(
                                "job_id".to_string(),
                                serde_json::Value::String(job_id.clone()),
                            );
                        }
                        let _ = crate::system::logging::record_app_event(
                            "agent.spawn".to_string(),
                            format!("accepted agent={agent}"),
                        );
                        let _ = app.emit("agent-spawn", &event_payload);
                        let response = serde_json::json!({
                            "accepted": true,
                            "job_id": job_id,
                            "agent": agent,
                            "status": "queued"
                        });
                        let _ = request.respond(
                            tiny_http::Response::from_string(response.to_string()).with_header(
                                tiny_http::Header::from_bytes("Content-Type", "application/json")
                                    .unwrap(),
                            ),
                        );
                    }
                    Err(e) => {
                        let _ = request.respond(
                            tiny_http::Response::from_string(format!("/spawn espera JSON: {e}"))
                                .with_status_code(400),
                        );
                    }
                }
                continue;
            }

            // The legacy control plane sends raw Codex tasks through agent-spawn.
            if route == HookRoute::Codex {
                let task = body.trim().to_string();
                eprintln!("[agent_events] /codex (legado) task ({} chars)", task.len());
                let payload = serde_json::json!({ "agent": "codex", "task": task });
                let _ = app.emit("agent-spawn", &payload);
                let _ = request.respond(tiny_http::Response::from_string(
                    "queued no terminal codex do Alethe",
                ));
                continue;
            }

            // The OpenCode bridge reports the session directory and working/idle state.
            if route == HookRoute::OpenCodeStatus {
                match serde_json::from_str::<serde_json::Value>(&body) {
                    Ok(payload) => {
                        let _ = app.emit("opencode-bridge-status", &payload);
                    }
                    Err(_) => {
                        let _ = crate::system::logging::record_app_event(
                            "agent.opencode-status".to_string(),
                            "invalid JSON payload ignored".to_string(),
                        );
                    }
                }
                let _ = request.respond(tiny_http::Response::empty(200));
                continue;
            }

            match hook_payload::HookPayload::parse(&body) {
                Ok(mut payload) => {
                    // Which Claude terminal this fired from, so the frontend can hang the subagent
                    // off the same planner tree as its Codex delegations.
                    let planner = request
                        .headers()
                        .iter()
                        .find(|h| h.field.equiv("X-Alethe-Planner"))
                        .map(|h| h.value.as_str().to_string());
                    if let Some(planner) = &planner {
                        payload.insert("plannerId", planner);
                    }

                    // Which CLI's own subagent mechanism fired this — Claude's http hook carries no
                    // such header, so its absence defaults to "claude" for backward compatibility.
                    let source_agent = request
                        .headers()
                        .iter()
                        .find(|h| h.field.equiv("X-Alethe-Agent"))
                        .map(|h| h.value.as_str().to_string())
                        .unwrap_or_else(|| "claude".to_string());
                    payload.insert("sourceAgent", &source_agent);

                    if request
                        .headers()
                        .iter()
                        .any(|h| h.field.equiv("X-Alethe-Voice-Only"))
                    {
                        payload.insert("voiceOnly", &true);
                    }

                    let event_name = payload.event_name();
                    let _ = crate::system::logging::record_app_event(
                        "agent.hook".to_string(),
                        hook_log_line(&body),
                    );
                    if event_name == "PermissionRequest" {
                        let voice = planner
                            .as_deref()
                            .is_some_and(|planner| pending_permissions().is_target(planner));
                        let tool = payload.string("tool_name").unwrap_or_default();
                        let remote = planner.as_deref().is_some_and(|planner| {
                            crate::remote::v2::wants_permission(planner, &tool)
                        });
                        if let Some(planner) = planner.filter(|_| voice || remote) {
                            let id = pending_permissions().hold_for(
                                planner.clone(),
                                Box::new(request),
                                Instant::now(),
                                remote,
                            );
                            if remote {
                                crate::remote::v2::permission_held(
                                    &planner,
                                    &id,
                                    crate::remote::v2::HeldRequest {
                                        tool,
                                        input: payload.raw("tool_input").map(str::to_owned),
                                        suggestions: payload
                                            .raw("permission_suggestions")
                                            .map(str::to_owned),
                                    },
                                );
                            }
                            // The voice panel answers what carries an id; a phone-only hold is
                            // shown to the window like any unheld request.
                            if voice {
                                payload.insert("permissionRequestId", &id);
                            }
                            hook_payload::emit(&app, &payload);
                            continue;
                        }
                    }
                    // Claude waits for this reply before it goes on, so it goes out before the
                    // window, which may be busy, gets the event.
                    let _ = request.respond(tiny_http::Response::empty(200));
                    hook_payload::emit(&app, &payload);
                    continue;
                }
                Err(_) => {
                    let _ = crate::system::logging::record_app_event(
                        "agent.hook".to_string(),
                        "invalid JSON payload ignored".to_string(),
                    );
                }
            }

            let _ = request.respond(tiny_http::Response::empty(200));
        }
    });
}
