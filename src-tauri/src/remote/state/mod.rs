//! Pairing, session, and rate-limit state for LAN remote control.

use qrcode::{render::svg, QrCode};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::atomic::{AtomicBool, AtomicU16, AtomicU64, AtomicUsize, Ordering};
use std::sync::{mpsc, LockResult, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use super::util::{is_own_address, local_ip, peer_ip, tailscale_ip, tokens_equal, LOOPBACK};
use super::{
    AUTH_FAILURE_LIMIT, AUTH_FAILURE_WINDOW, AUTH_LOCKOUT, DEFAULT_SESSION_EXPIRY_SECS,
    MESSAGE_RATE_LIMIT, MESSAGE_RATE_WINDOW, PAIRING_WINDOW_SECS,
};

mod sessions;

#[derive(Clone, Serialize)]
pub struct RemoteDeviceInfo {
    pub id: usize,
    pub name: String,
    pub address: String,
    pub connected_at: u64,
    pub expires_at: u64,
    pub online: bool,
}

#[derive(Clone, Serialize)]
pub struct RemoteInfo {
    pub enabled: bool,
    pub connected_devices: usize,
    pub online_devices: usize,
    pub max_devices: usize,
    pub session_expiry_secs: u64,
    pub read_only: bool,
    pub allow_shell_input: bool,
    pub reach_mode: String,
    pub pairing_open: bool,
    pub pairing_expires_in: u64,
    pub devices: Vec<RemoteDeviceInfo>,
    pub pairing_url: Option<String>,
    pub qr_svg: Option<String>,
    pub http_url: Option<String>,
    pub ws_url: Option<String>,
}

/// Whether this machine has a usable Tailscale address right now, so the
/// frontend can grey out the "Tailscale" reach mode instead of letting the
/// user pick something that will fail closed.
#[derive(Clone, Serialize)]
pub struct TailscaleStatus {
    pub available: bool,
    pub ip: Option<String>,
}

struct RemoteSession {
    id: usize,
    token: String,
    name: String,
    address: String,
    connected_at: SystemTime,
    expires_at: Instant,
    expires_at_unix: u64,
    subscription: Option<String>,
    sender: Option<mpsc::SyncSender<String>>,
}

struct AuthFailures {
    count: u32,
    window_start: Instant,
    locked_until: Option<Instant>,
}

struct MessageRate {
    count: u32,
    window_start: Instant,
}

pub struct RemoteHub {
    /// Serializes start, stop, and authenticated PTY writes, so a write is
    /// either finished before a shutdown returns or rejected after it.
    lifecycle: Mutex<()>,
    pairing_token: Mutex<String>,
    pairing_until: Mutex<Option<Instant>>,
    host: Mutex<String>,
    /// Tests answer on the loopback, whatever network this computer is on.
    #[cfg(test)]
    fixed_host: Mutex<Option<String>>,
    running: AtomicBool,
    generation: AtomicU64,
    latest_control_request_id: AtomicU64,
    http_port: AtomicU16,
    ws_port: AtomicU16,
    next_session_id: AtomicUsize,
    max_devices: AtomicUsize,
    session_expiry_secs: AtomicU64,
    read_only: AtomicBool,
    allow_shell_input: AtomicBool,
    use_tailscale: AtomicBool,
    connections: AtomicUsize,
    sessions: Mutex<Vec<RemoteSession>>,
    failures: Mutex<HashMap<IpAddr, AuthFailures>>,
    message_rate: Mutex<HashMap<usize, MessageRate>>,
    qr_cache: Mutex<Option<(String, String)>>,
    last_active_unix: AtomicU64,
}

impl RemoteHub {
    pub(crate) fn new() -> Self {
        Self {
            lifecycle: Mutex::new(()),
            pairing_token: Mutex::new(nanoid::nanoid!(32)),
            pairing_until: Mutex::new(None),
            host: Mutex::new(local_ip()),
            #[cfg(test)]
            fixed_host: Mutex::default(),
            running: AtomicBool::new(false),
            generation: AtomicU64::new(0),
            latest_control_request_id: AtomicU64::new(0),
            http_port: AtomicU16::new(0),
            ws_port: AtomicU16::new(0),
            next_session_id: AtomicUsize::new(1),
            max_devices: AtomicUsize::new(1),
            session_expiry_secs: AtomicU64::new(DEFAULT_SESSION_EXPIRY_SECS),
            read_only: AtomicBool::new(true),
            allow_shell_input: AtomicBool::new(false),
            use_tailscale: AtomicBool::new(false),
            connections: AtomicUsize::new(0),
            sessions: Mutex::new(Vec::new()),
            failures: Mutex::new(HashMap::new()),
            message_rate: Mutex::new(HashMap::new()),
            qr_cache: Mutex::new(None),
            last_active_unix: AtomicU64::new(unix_now()),
        }
    }

    pub(crate) fn enabled(&self) -> bool {
        self.running.load(Ordering::SeqCst)
    }

    pub(crate) fn is_active(&self, generation: u64) -> bool {
        self.running.load(Ordering::SeqCst) && self.generation.load(Ordering::SeqCst) == generation
    }

    pub(crate) fn lock_lifecycle(&self) -> LockResult<MutexGuard<'_, ()>> {
        self.lifecycle.lock()
    }

    /// Enable/disable requests carry a monotonically increasing id from the
    /// frontend; only the newest one recorded is allowed to change state.
    pub(crate) fn record_control_request(&self, request_id: u64) {
        self.latest_control_request_id
            .fetch_max(request_id, Ordering::SeqCst);
    }

    pub(crate) fn control_request_is_current(&self, request_id: u64) -> bool {
        self.latest_control_request_id.load(Ordering::SeqCst) == request_id
    }

    /// Publishes both listener ports and only then reports the hub enabled.
    /// Callers must already hold both bound listeners and the lifecycle lock.
    pub(crate) fn activate(&self, http_port: u16, ws_port: u16) -> u64 {
        let generation = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        self.http_port.store(http_port, Ordering::SeqCst);
        self.ws_port.store(ws_port, Ordering::SeqCst);
        self.touch_activity();
        self.running.store(true, Ordering::SeqCst);
        generation
    }

    /// Callers must hold the lifecycle lock.
    pub(crate) fn shutdown(&self) {
        self.running.store(false, Ordering::SeqCst);
        self.generation.fetch_add(1, Ordering::SeqCst);
        self.http_port.store(0, Ordering::SeqCst);
        self.ws_port.store(0, Ordering::SeqCst);
        self.revoke_all();
        self.close_pairing_window();
    }

    /// Shuts down only if `generation` is still the live one, so a listener
    /// thread that outlived its run cannot tear down a newer one. Returns
    /// whether it shut anything down. Callers must hold the lifecycle lock.
    pub(crate) fn fail_generation(&self, generation: u64) -> bool {
        if self
            .generation
            .compare_exchange(
                generation,
                generation + 1,
                Ordering::SeqCst,
                Ordering::SeqCst,
            )
            .is_err()
        {
            return false;
        }
        let was_running = self.running.swap(false, Ordering::SeqCst);
        self.http_port.store(0, Ordering::SeqCst);
        self.ws_port.store(0, Ordering::SeqCst);
        self.revoke_all();
        self.close_pairing_window();
        was_running
    }

    /// Runs `write` only while `generation` is live and the session is still
    /// valid, holding the lifecycle lock so a concurrent shutdown waits for
    /// the write and every later write is refused. `Ok(false)` means the
    /// write was not attempted.
    pub(crate) fn with_active_session<F>(
        &self,
        generation: u64,
        session_id: usize,
        write: F,
    ) -> Result<bool, String>
    where
        F: FnOnce() -> Result<(), String>,
    {
        let _lifecycle = self
            .lifecycle
            .lock()
            .map_err(|_| "Remote control lifecycle lock is unavailable".to_string())?;
        if !self.is_active(generation) || !self.session_alive(session_id) {
            return Ok(false);
        }
        write()?;
        Ok(true)
    }

    pub(crate) fn http_port(&self) -> u16 {
        self.http_port.load(Ordering::SeqCst)
    }

    pub(crate) fn is_read_only(&self) -> bool {
        self.read_only.load(Ordering::Relaxed)
    }

    pub(crate) fn shell_input_allowed(&self) -> bool {
        self.allow_shell_input.load(Ordering::Relaxed)
    }

    pub(crate) fn set_max_devices(&self, value: usize) {
        self.max_devices.store(value, Ordering::Relaxed);
    }

    pub(crate) fn set_session_expiry(&self, secs: u64) {
        self.session_expiry_secs.store(secs, Ordering::Relaxed);
    }

    pub(crate) fn set_read_only(&self, value: bool) {
        self.read_only.store(value, Ordering::Relaxed);
    }

    pub(crate) fn set_allow_shell_input(&self, value: bool) {
        self.allow_shell_input.store(value, Ordering::Relaxed);
    }

    pub(crate) fn use_tailscale(&self) -> bool {
        self.use_tailscale.load(Ordering::Relaxed)
    }

    pub(crate) fn set_use_tailscale(&self, value: bool) {
        self.use_tailscale.store(value, Ordering::Relaxed);
    }

    pub(crate) fn try_acquire_connection(&self, max: usize) -> bool {
        let previous = self.connections.fetch_add(1, Ordering::SeqCst);
        if previous >= max {
            self.connections.fetch_sub(1, Ordering::SeqCst);
            return false;
        }
        true
    }

    pub(crate) fn release_connection(&self) {
        self.connections.fetch_sub(1, Ordering::SeqCst);
    }

    pub(crate) fn host(&self) -> String {
        self.host
            .lock()
            .map(|host| host.clone())
            .unwrap_or_else(|_| "127.0.0.1".into())
    }

    #[cfg(test)]
    pub(crate) fn set_host(&self, value: &str) {
        if let Ok(mut host) = self.host.lock() {
            *host = value.to_string();
        }
        *self.fixed_host.lock().expect("host") = Some(value.to_string());
    }

    fn detected_host(&self) -> String {
        #[cfg(test)]
        if let Some(host) = self.fixed_host.lock().expect("host").clone() {
            return host;
        }
        // Fail closed: when Tailscale is requested but not detected,
        // `tailscale_ip()` returns `None` and this resolves to an empty
        // string, which fails `IpAddr` parsing in `bind_listener` — the
        // listener then refuses to bind at all instead of silently falling
        // back to the LAN (or any wider) address.
        if self.use_tailscale.load(Ordering::Relaxed) {
            tailscale_ip().unwrap_or_default()
        } else {
            local_ip()
        }
    }

    /// Whether the listeners sit on an address this computer lost, and it has another one.
    pub(crate) fn has_moved(&self) -> bool {
        let bound = self.host();
        is_left_behind(&bound, is_own_address)
            && is_better_than(&bound, &self.detected_host(), is_own_address)
    }

    pub(crate) fn refresh_host(&self) {
        let ip = self.detected_host();
        if let Ok(mut host) = self.host.lock() {
            *host = ip;
        }
        if let Ok(mut cache) = self.qr_cache.lock() {
            *cache = None;
        }
    }

    pub(crate) fn open_pairing_window(&self) {
        if let Ok(mut token) = self.pairing_token.lock() {
            *token = nanoid::nanoid!(32);
        }
        if let Ok(mut until) = self.pairing_until.lock() {
            *until = Some(Instant::now() + Duration::from_secs(PAIRING_WINDOW_SECS));
        }
        if let Ok(mut cache) = self.qr_cache.lock() {
            *cache = None;
        }
    }

    pub(crate) fn close_pairing_window(&self) {
        if let Ok(mut token) = self.pairing_token.lock() {
            *token = nanoid::nanoid!(32);
        }
        if let Ok(mut until) = self.pairing_until.lock() {
            *until = None;
        }
        if let Ok(mut cache) = self.qr_cache.lock() {
            *cache = None;
        }
    }

    /// The token of the pairing link on screen, while its window is open.
    pub(crate) fn open_pairing_token(&self) -> Option<String> {
        if self.pairing_remaining() == 0 {
            return None;
        }
        self.pairing_token.lock().ok().map(|token| token.clone())
    }

    /// Spends the pairing link: true for the first caller only, and the window closes with it.
    pub(crate) fn consume_pairing_token(&self, token: &str) -> bool {
        {
            let Ok(mut current) = self.pairing_token.lock() else {
                return false;
            };
            if self.pairing_remaining() == 0 || !tokens_equal(token, &current) {
                return false;
            }
            *current = nanoid::nanoid!(32);
        }
        self.close_pairing_window();
        true
    }

    pub(crate) fn pairing_remaining(&self) -> u64 {
        if !self.enabled() {
            return 0;
        }
        self.pairing_until
            .lock()
            .ok()
            .and_then(|until| *until)
            .map(|until| until.saturating_duration_since(Instant::now()).as_secs())
            .unwrap_or(0)
    }

    /// Where this computer answers, while remote control is on.
    pub(crate) fn http_url(&self) -> Option<String> {
        let port = self.http_port.load(Ordering::SeqCst);
        (self.enabled() && port != 0).then(|| format!("http://{}:{port}", self.host()))
    }

    pub(crate) fn pairing_url(&self) -> Option<String> {
        if self.pairing_remaining() == 0 {
            return None;
        }
        let port = self.http_port.load(Ordering::SeqCst);
        let token = self.pairing_token.lock().ok()?.clone();
        (port != 0).then(|| format!("http://{}:{}/?pair={}", self.host(), port, token))
    }

    pub(crate) fn info(&self) -> RemoteInfo {
        self.prune_expired();
        let enabled = self.enabled();
        let ws_port = self.ws_port.load(Ordering::SeqCst);
        let host = self.host();
        let pairing_url = self.pairing_url();
        let qr_svg = pairing_url.as_ref().and_then(|url| self.qr_svg(url));
        let devices: Vec<RemoteDeviceInfo> = self
            .sessions
            .lock()
            .map(|sessions| {
                sessions
                    .iter()
                    .map(|session| RemoteDeviceInfo {
                        id: session.id,
                        name: session.name.clone(),
                        address: session.address.clone(),
                        connected_at: session
                            .connected_at
                            .duration_since(UNIX_EPOCH)
                            .unwrap_or_default()
                            .as_secs(),
                        expires_at: session.expires_at_unix,
                        online: session.sender.is_some(),
                    })
                    .collect()
            })
            .unwrap_or_default();
        RemoteInfo {
            enabled,
            connected_devices: devices.len(),
            online_devices: devices.iter().filter(|device| device.online).count(),
            max_devices: self.max_devices.load(Ordering::Relaxed),
            session_expiry_secs: self.session_expiry_secs.load(Ordering::Relaxed),
            read_only: self.read_only.load(Ordering::Relaxed),
            allow_shell_input: self.allow_shell_input.load(Ordering::Relaxed),
            reach_mode: if self.use_tailscale() {
                "tailscale".into()
            } else {
                "lan".into()
            },
            pairing_open: pairing_url.is_some(),
            pairing_expires_in: self.pairing_remaining(),
            devices,
            pairing_url,
            qr_svg,
            http_url: self.http_url(),
            ws_url: (enabled && ws_port != 0).then(|| format!("ws://{host}:{ws_port}")),
        }
    }

    fn qr_svg(&self, url: &str) -> Option<String> {
        let mut cache = self.qr_cache.lock().ok()?;
        if let Some((cached_url, svg)) = cache.as_ref() {
            if cached_url == url {
                return Some(svg.clone());
            }
        }
        let svg = QrCode::new(url.as_bytes())
            .ok()?
            .render::<svg::Color>()
            .min_dimensions(220, 220)
            .build();
        *cache = Some((url.to_string(), svg.clone()));
        Some(svg)
    }

    pub(crate) fn connected_device_count(&self) -> usize {
        if !self.enabled() {
            return 0;
        }
        self.prune_expired();
        self.sessions
            .lock()
            .map(|sessions| sessions.len())
            .unwrap_or(0)
    }

    fn prune_expired(&self) {
        let now = Instant::now();
        if let Ok(mut sessions) = self.sessions.lock() {
            sessions.retain(|session| session.expires_at > now);
        }
    }
}

fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn idle_expired(now_secs: u64, last_active_secs: u64, threshold_secs: u64) -> bool {
    threshold_secs > 0 && now_secs.saturating_sub(last_active_secs) >= threshold_secs
}

#[cfg(test)]
mod tests;

/// An app that opened before the network did listens on the loopback, where nobody else reaches it.
fn is_left_behind(bound: &str, is_own: impl Fn(&str) -> bool) -> bool {
    bound == LOOPBACK || !is_own(bound)
}

fn is_better_than(bound: &str, host: &str, is_own: impl Fn(&str) -> bool) -> bool {
    host != bound && host != LOOPBACK && is_own(host)
}
