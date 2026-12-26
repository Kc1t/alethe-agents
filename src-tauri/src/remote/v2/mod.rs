//! Remote control v2: phones pair once, with a QR code or a typed code confirmed by the same four
//! words on both screens, and then follow every agent tab (chat timeline, live terminal,
//! questions and approvals) over contract v2 (`docs/contract-v2.md` in the mobile repository).
//! `alethe-host` serves it on its own port next to v1, which it leaves unchanged.

mod app_desktop;
mod backend;
pub(crate) mod commands;
mod desktop;
mod engine;
mod machine;
mod settings;
pub(crate) mod timeline;
pub(crate) mod transcript;
mod trust;
mod worker;
mod workspace;

#[cfg(test)]
mod tests;

use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::Duration;

use alethe_host::{Host, HostBackend, HostConfig, HostHandle, PairingOffer, TrustStore};
use alethe_proto::messages::{features, ByeReason};
use alethe_proto::model::Decision;
use tauri::{AppHandle, Manager};

use crate::agents::events::PermissionBehavior;
use app_desktop::AppDesktop;
use desktop::Desktop;
use engine::Engine;
use worker::Worker;

pub(crate) use engine::HeldRequest;

/// Under the app's local data folder: one per computer, not per profile.
const DATA_DIR: &str = "remote-v2";
/// How long quitting waits for phones to hear goodbye.
const BYE_GRACE: Duration = Duration::from_millis(500);
const QR_SIZE: u32 = 220;

/// The saved setting, read by the hook settings writer and the hook listener.
static ENABLED: AtomicBool = AtomicBool::new(false);
static APP: OnceLock<AppHandle> = OnceLock::new();
static SERVICE: Mutex<Service> = Mutex::new(Service {
    running: None,
    starting: false,
    error: None,
    generation: 0,
});

struct Service {
    running: Option<Running>,
    starting: bool,
    error: Option<String>,
    /// Bumped by every start and stop, so a start that ends after a stop is undone.
    generation: u64,
}

struct Running {
    engine: Arc<Engine>,
    desktop: Arc<AppDesktop>,
    handle: HostHandle,
    host: Host,
    port: u16,
    worker: Worker,
    offer: Option<Offer>,
    /// The host's trust store, to tell which removed phones it still lists.
    trust: Arc<trust::DesktopTrustStore>,
}

/// The open pairing window, as the remote control page shows it.
#[derive(Clone)]
pub(crate) struct Offer {
    pub(crate) offer: PairingOffer,
    pub(crate) qr_svg: String,
}

fn service() -> MutexGuard<'static, Service> {
    SERVICE
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Never call with the service lock held.
fn engine() -> Option<Arc<Engine>> {
    service()
        .running
        .as_ref()
        .map(|running| Arc::clone(&running.engine))
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_local_data_dir()
        .map(|dir| dir.join(DATA_DIR))
        .map_err(|error| error.to_string())
}

/// Called once at launch: starts the host when the setting is on. Unlike v1, the setting
/// survives a restart, because paired phones reconnect on their own.
pub fn start_if_enabled(app: &AppHandle) {
    let _ = APP.set(app.clone());
    let Ok(dir) = data_dir(app) else {
        return;
    };
    if settings::load(&dir).enabled {
        ENABLED.store(true, Ordering::SeqCst);
        start(app);
    }
}

pub(crate) fn set_enabled(app: &AppHandle, enabled: bool) -> Result<(), String> {
    settings::save(&data_dir(app)?, settings::Settings { enabled })?;
    ENABLED.store(enabled, Ordering::SeqCst);
    if enabled {
        start(app);
    } else {
        stop();
    }
    Ok(())
}

fn start(app: &AppHandle) {
    let generation = {
        let mut service = service();
        if service.running.is_some() || service.starting {
            return;
        }
        service.starting = true;
        service.error = None;
        service.generation += 1;
        service.generation
    };
    app_desktop::track_focus(app);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let result = launch(&app).await;
        let undone = {
            let mut service = service();
            if service.generation == generation {
                service.starting = false;
                match result {
                    Ok(running) => service.running = Some(running),
                    Err(error) => {
                        eprintln!("[remote-v2] could not start: {error}");
                        service.error = Some(error);
                    }
                }
                None
            } else {
                result.ok()
            }
        };
        if let Some(running) = undone {
            running.stop().await;
        }
        app_desktop::notify_changed(&app);
    });
}

async fn launch(app: &AppHandle) -> Result<Running, String> {
    let dir = data_dir(app)?;
    let desktop = AppDesktop::new(app.clone());
    let engine = Engine::new(Arc::clone(&desktop) as Arc<dyn Desktop>);
    let warm = Arc::clone(&engine);
    let trust = tauri::async_runtime::spawn_blocking(move || {
        // Sessions are listed before the host first asks, and keys are read once here instead
        // of during a phone's handshake.
        warm.refresh();
        let trust = trust::DesktopTrustStore::open(&dir)?;
        trust.load_identity()?;
        trust.devices()?;
        Ok::<_, alethe_host::TrustError>(trust)
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error| error.to_string())?;
    let config = HostConfig {
        // Images are refused (terminal sessions take text), so phones do not offer them.
        features: vec![
            features::TERMINAL.to_owned(),
            features::ATTENTION.to_owned(),
        ],
        ..HostConfig::default()
    };
    let backend = Arc::clone(&engine) as Arc<dyn HostBackend>;
    let trust = Arc::new(trust);
    let (host, handle) = Host::start(config, backend, Arc::clone(&trust) as Arc<dyn TrustStore>)
        .await
        .map_err(|error| error.to_string())?;
    let port = host.local_addr().port();
    let worker = Worker::spawn(app, Arc::clone(&engine));
    Ok(Running {
        engine,
        desktop,
        handle,
        host,
        port,
        worker,
        offer: None,
        trust,
    })
}

impl Running {
    /// Stops reading, hands held requests back to the terminals and closes every connection.
    async fn stop(self) {
        let Running {
            engine,
            worker,
            host,
            ..
        } = self;
        let _ = tauri::async_runtime::spawn_blocking(move || {
            worker.stop();
            engine.shutdown();
        })
        .await;
        host.shutdown().await;
    }
}

fn stop() {
    let running = {
        let mut service = service();
        service.generation += 1;
        service.starting = false;
        service.error = None;
        service.running.take()
    };
    if let Some(running) = running {
        tauri::async_runtime::spawn(running.stop());
    }
}

/// The app is quitting: phones hear why before the connections close.
pub fn shutdown() {
    let running = {
        let mut service = service();
        service.generation += 1;
        service.starting = false;
        service.running.take()
    };
    let Some(running) = running else {
        return;
    };
    running.worker.stop();
    running.engine.shutdown();
    running.handle.say_bye(ByeReason::Shutdown);
    let (done, wait) = std::sync::mpsc::channel();
    let host = running.host;
    tauri::async_runtime::spawn(async move {
        host.shutdown().await;
        let _ = done.send(());
    });
    let _ = wait.recv_timeout(BYE_GRACE);
}

/// Whether new Claude Code sessions get the hook that lets a phone answer their permission
/// prompts. Sessions started while v2 was off get it on their next start.
pub(crate) fn approvals_enabled() -> bool {
    ENABLED.load(Ordering::SeqCst)
}

/// Whether the hook listener should hold this permission request for a phone.
pub(crate) fn wants_permission(planner: &str, tool: &str) -> bool {
    approvals_enabled() && engine().is_some_and(|engine| engine.wants_permission(planner, tool))
}

/// The hook listener holds `hold` for a phone.
pub(crate) fn permission_held(planner: &str, hold: &str, request: HeldRequest) {
    match engine() {
        Some(engine) => engine.permission_held(planner, hold, request),
        None => {
            if let Some(app) = APP.get() {
                crate::agents::events::remote_permission_release(app, &[hold.to_owned()]);
            }
        }
    }
}

/// A held request was answered: from a phone, by voice, or handed back (`None`).
pub(crate) fn permission_settled(hold: &str, behavior: Option<PermissionBehavior>) {
    let decision = match behavior {
        Some(PermissionBehavior::Allow) => Some(Decision::AllowOnce),
        Some(PermissionBehavior::Deny) => Some(Decision::Deny),
        Some(PermissionBehavior::Defer) | None => None,
    };
    if let Some(engine) = engine() {
        engine.permission_settled(hold, decision);
    }
}

/// The person is back at the computer: held requests go back to the terminal.
fn release_holds() {
    if let Some(engine) = engine() {
        engine.release_holds();
    }
}

/// What a phone should dial: this computer's LAN address and, when it is on a tailnet, its
/// Tailscale address. The host listens on IPv4.
fn pairing_addresses(port: u16) -> Vec<SocketAddr> {
    let lan = crate::remote::util::local_ip();
    let tailnet = crate::remote::util::tailscale_ip();
    [Some(lan), tailnet]
        .into_iter()
        .flatten()
        .filter_map(|ip| ip.parse::<IpAddr>().ok())
        .filter(|ip| ip.is_ipv4() && !ip.is_loopback())
        .map(|ip| SocketAddr::new(ip, port))
        .collect()
}

fn qr_svg(uri: &str) -> Result<String, String> {
    use qrcode::{render::svg, QrCode};
    let code = QrCode::new(uri.as_bytes()).map_err(|error| error.to_string())?;
    Ok(code
        .render::<svg::Color>()
        .min_dimensions(QR_SIZE, QR_SIZE)
        .build())
}
