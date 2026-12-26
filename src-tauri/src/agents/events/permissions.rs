use std::sync::OnceLock;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

/// How long a `PermissionRequest` is held for a voice answer before Alethe answers it with no
/// decision, which makes Claude show its own prompt.
pub(super) const PERMISSION_HOLD: Duration = Duration::from_secs(290);
const PERMISSION_RELEASED_EVENT: &str = "agent-permission://released";

/// Answers a held hook request. `None` is an empty 200: no decision.
pub(crate) trait PermissionResponder: Send {
    fn answer(self: Box<Self>, body: Option<String>);
}

impl PermissionResponder for tiny_http::Request {
    fn answer(self: Box<Self>, body: Option<String>) {
        let result = match body {
            Some(body) => {
                let header = tiny_http::Header::from_bytes("Content-Type", "application/json")
                    .expect("static header");
                (*self).respond(tiny_http::Response::from_string(body).with_header(header))
            }
            None => (*self).respond(tiny_http::Response::empty(200)),
        };
        if let Err(error) = result {
            eprintln!("[agent_events] permission answer failed: {error}");
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum PermissionBehavior {
    Allow,
    Deny,
    Defer,
}

impl PermissionBehavior {
    pub(super) fn parse(value: &str) -> Result<Self, String> {
        match value {
            "allow" => Ok(Self::Allow),
            "deny" => Ok(Self::Deny),
            "defer" => Ok(Self::Defer),
            other => Err(format!("unknown permission behavior: {other}")),
        }
    }
}

/// The `PermissionRequest` hook output Claude Code reads (code.claude.com/docs/en/hooks).
pub(super) fn permission_decision_body(
    behavior: PermissionBehavior,
    message: Option<&str>,
) -> Option<String> {
    let mut decision = match behavior {
        PermissionBehavior::Defer => return None,
        PermissionBehavior::Allow => serde_json::json!({ "behavior": "allow" }),
        PermissionBehavior::Deny => serde_json::json!({ "behavior": "deny" }),
    };
    if behavior == PermissionBehavior::Deny {
        if let Some(message) = message.map(str::trim).filter(|m| !m.is_empty()) {
            decision["message"] = serde_json::Value::String(message.to_string());
        }
    }
    Some(
        serde_json::json!({
            "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": decision }
        })
        .to_string(),
    )
}

struct HeldPermission {
    planner: String,
    deadline: Instant,
    responder: Box<dyn PermissionResponder>,
    /// A paired phone (remote control v2) shows it too: changing the voice targets keeps it.
    remote: bool,
}

/// Permission requests waiting for a voice or panel answer. The listener loop is serial, so a
/// request is parked here instead of blocking every other hook while the person decides.
#[derive(Default)]
pub(crate) struct PendingPermissions {
    held: std::sync::Mutex<std::collections::HashMap<String, HeldPermission>>,
    targets: std::sync::Mutex<std::collections::HashSet<String>>,
    expiry_wake: std::sync::Condvar,
}

impl PendingPermissions {
    pub(crate) fn is_target(&self, planner: &str) -> bool {
        self.targets
            .lock()
            .map(|targets| targets.contains(planner))
            .unwrap_or(false)
    }

    /// Replaces the voice targets and releases what was held for a terminal that left them.
    pub(crate) fn set_targets(&self, planners: Vec<String>) -> Vec<String> {
        let next: std::collections::HashSet<String> = planners.into_iter().collect();
        if let Ok(mut targets) = self.targets.lock() {
            *targets = next.clone();
        }
        self.release_where(|_, held| !held.remote && !next.contains(&held.planner))
    }

    /// Holds a request that a paired phone may answer (`remote`), the voice panel, or both.
    pub(crate) fn hold_for(
        &self,
        planner: String,
        responder: Box<dyn PermissionResponder>,
        now: Instant,
        remote: bool,
    ) -> String {
        let id = nanoid::nanoid!(16);
        let held = HeldPermission {
            planner,
            deadline: now + PERMISSION_HOLD,
            responder,
            remote,
        };
        match self.held.lock() {
            Ok(mut map) => {
                map.insert(id.clone(), held);
                self.expiry_wake.notify_all();
            }
            Err(_) => held.responder.answer(None),
        }
        id
    }

    /// Blocks until the earliest held request reaches its deadline.
    pub(crate) fn wait_for_expiry(&self) {
        let Ok(mut map) = self.held.lock() else {
            std::thread::sleep(Duration::from_secs(1));
            return;
        };
        loop {
            let now = Instant::now();
            let next = map.values().map(|held| held.deadline).min();
            map = match next {
                Some(deadline) if deadline <= now => return,
                Some(deadline) => match self.expiry_wake.wait_timeout(map, deadline - now) {
                    Ok((map, _)) => map,
                    Err(_) => return,
                },
                None => match self.expiry_wake.wait(map) {
                    Ok(map) => map,
                    Err(_) => return,
                },
            };
        }
    }

    pub(crate) fn decide(
        &self,
        id: &str,
        behavior: PermissionBehavior,
        message: Option<&str>,
    ) -> Result<(), String> {
        self.answer(id, permission_decision_body(behavior, message))?;
        crate::remote::v2::permission_settled(id, Some(behavior));
        Ok(())
    }

    /// Answers a held request with a ready hook reply (`None`: no decision).
    pub(crate) fn answer(&self, id: &str, body: Option<String>) -> Result<(), String> {
        let held = self
            .held
            .lock()
            .map_err(|_| "the permission map is poisoned".to_string())?
            .remove(id)
            .ok_or_else(|| format!("no pending permission request {id}"))?;
        held.responder.answer(body);
        Ok(())
    }

    /// Takes held requests away from phones. A terminal the voice panel targets keeps its
    /// request held for it; the others are answered with no decision.
    pub(crate) fn release_remote(&self, ids: &[String]) -> Vec<String> {
        let wanted = |id: &str| ids.iter().any(|wanted| wanted == id);
        let targets = self
            .targets
            .lock()
            .map(|targets| targets.clone())
            .unwrap_or_default();
        let kept: Vec<String> = match self.held.lock() {
            Ok(mut map) => map
                .iter_mut()
                .filter(|(id, held)| held.remote && wanted(id) && targets.contains(&held.planner))
                .map(|(id, held)| {
                    held.remote = false;
                    id.clone()
                })
                .collect(),
            Err(_) => Vec::new(),
        };
        for id in &kept {
            crate::remote::v2::permission_settled(id, None);
        }
        self.release_where(|id, held| held.remote && wanted(id))
    }

    pub(crate) fn release_expired(&self, now: Instant) -> Vec<String> {
        self.release_where(|_, held| held.deadline <= now)
    }

    pub(crate) fn release_all(&self) -> Vec<String> {
        self.release_where(|_, _| true)
    }

    /// Answers outside the lock, so a slow socket never blocks a concurrent decide.
    fn release_where(
        &self,
        mut predicate: impl FnMut(&str, &HeldPermission) -> bool,
    ) -> Vec<String> {
        let released: Vec<(String, HeldPermission)> = match self.held.lock() {
            Ok(mut map) => {
                let ids: Vec<String> = map
                    .iter()
                    .filter(|(id, held)| predicate(id, held))
                    .map(|(id, _)| id.clone())
                    .collect();
                ids.into_iter()
                    .filter_map(|id| map.remove(&id).map(|held| (id, held)))
                    .collect()
            }
            Err(_) => Vec::new(),
        };
        released
            .into_iter()
            .map(|(id, held)| {
                held.responder.answer(None);
                if held.remote {
                    crate::remote::v2::permission_settled(&id, None);
                }
                id
            })
            .collect()
    }
}

pub(super) fn pending_permissions() -> &'static PendingPermissions {
    static PENDING: OnceLock<PendingPermissions> = OnceLock::new();
    PENDING.get_or_init(PendingPermissions::default)
}

pub(super) fn emit_released(app: &AppHandle, ids: &[String], reason: &str) {
    for id in ids {
        let _ = app.emit(
            PERMISSION_RELEASED_EVENT,
            serde_json::json!({ "requestId": id, "reason": reason }),
        );
    }
}

/// Every window can call every custom command (no app manifest in build.rs), so commands that
/// answer for the person check who is calling.
pub(super) fn require_main_window(label: &str) -> Result<(), String> {
    if label == "main" {
        Ok(())
    } else {
        Err(format!("window {label} may not answer agent permissions"))
    }
}

/// Called on exit: Claude shows its own prompt instead of waiting on a closed app.
pub fn release_all_permissions(app: &AppHandle) {
    emit_released(app, &pending_permissions().release_all(), "shutdown");
}
