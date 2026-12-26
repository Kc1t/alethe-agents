//! 9router — locally managed OpenAI/Anthropic-compatible proxy.
//!
//! Installed into a private prefix under the active profile so it never touches the global npm
//! tree, pinned to a known version, and started only on explicit user action. Nothing here runs
//! on its own: the app never installs, updates, or launches 9router without a click.

use std::fs;
use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::AppHandle;

use crate::agents::cli_resolver::{cli_version_at, find_windows_cli_launcher};
use crate::git::control::hide_console;
use crate::system::paths::profile_data_dir;

pub const PINNED_VERSION: &str = "0.5.59";
pub const DEFAULT_PORT: u16 = 20128;

const PACKAGE: &str = "9router";
const PORT_PROBE_TIMEOUT_MS: u64 = 400;
const VERSION_RESPONSE_MAX_BYTES: u64 = 8192;

#[derive(Default)]
pub struct Router9Process(Mutex<Option<Child>>);

/// One place 9router can come from. `path` is set only for an install found on PATH.
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Router9Install {
    installed: bool,
    version: Option<String>,
    path: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Router9Status {
    /// The copy Alethe installed into its own profile folder.
    managed: Router9Install,
    /// A 9router the user installed themselves, resolved off PATH.
    external: Router9Install,
    /// The child this app started is still alive.
    running: bool,
    /// A 9router this app did not start answers on the port (a terminal, tray or login item
    /// launched it). Alethe can route through it but cannot stop it.
    external_running: bool,
    /// Something answers on the port. With `running` false this means another process owns it.
    port_in_use: bool,
    port: u16,
    install_dir: String,
    data_dir: String,
    log_path: String,
    dashboard_url: String,
    pinned_version: String,
}

/// Which install a start request should launch.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
#[derive(Default)]
pub enum Router9Source {
    #[default]
    Managed,
    External,
}

fn external_install() -> Router9Install {
    let Some(path) = find_windows_cli_launcher(PACKAGE) else {
        return Router9Install::default();
    };
    Router9Install {
        installed: true,
        version: cli_version_at(&path),
        path: Some(path.to_string_lossy().into_owned()),
    }
}

fn install_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(profile_data_dir(app)?.join("tools").join(PACKAGE))
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(profile_data_dir(app)?.join("tools").join("9router-data"))
}

fn log_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(profile_data_dir(app)?.join("9router.log"))
}

fn entry_script(dir: &Path) -> PathBuf {
    dir.join("node_modules").join(PACKAGE).join("cli.js")
}

fn installed_version(dir: &Path) -> Option<String> {
    let manifest = dir.join("node_modules").join(PACKAGE).join("package.json");
    let raw = fs::read_to_string(manifest).ok()?;
    let value: serde_json::Value = serde_json::from_str(&raw).ok()?;
    value
        .get("version")
        .and_then(|v| v.as_str())
        .map(|v| v.to_string())
}

fn port_in_use(port: u16) -> bool {
    let addr = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    TcpStream::connect_timeout(&addr, Duration::from_millis(PORT_PROBE_TIMEOUT_MS)).is_ok()
}

/// CLI flags for a non-interactive, loopback-only start. Without a mode flag the 9router CLI
/// opens its "Choose Interface" menu, which reads EOF on the null stdin and exits. The CLI also
/// sets the server's HOSTNAME from `--host` (default 0.0.0.0) and its port from `--port`, so the
/// env vars set on the command are not enough on their own.
fn launch_args(port: u16) -> Vec<String> {
    vec![
        "--tray".to_string(),
        "--no-browser".to_string(),
        "--skip-update".to_string(),
        "--host".to_string(),
        "127.0.0.1".to_string(),
        "--port".to_string(),
        port.to_string(),
    ]
}

/// Asks the process on `port` for 9router's `/api/version`, so a port held by some other program
/// is not mistaken for a running 9router.
fn external_router9_answers(port: u16) -> bool {
    let addr = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let timeout = Duration::from_millis(PORT_PROBE_TIMEOUT_MS);
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, timeout) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));
    let request =
        format!("GET /api/version HTTP/1.0\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
    if stream.write_all(request.as_bytes()).is_err() {
        return false;
    }
    let mut raw = Vec::new();
    let _ = stream
        .take(VERSION_RESPONSE_MAX_BYTES)
        .read_to_end(&mut raw);
    is_router9_version_response(&String::from_utf8_lossy(&raw))
}

fn is_router9_version_response(raw: &str) -> bool {
    let ok = raw
        .lines()
        .next()
        .is_some_and(|line| line.split_whitespace().nth(1) == Some("200"));
    ok && raw.contains("\"currentVersion\"")
}

fn quote(path: &Path) -> String {
    format!("\"{}\"", path.to_string_lossy())
}

fn child_alive(slot: &mut Option<Child>) -> bool {
    let Some(child) = slot.as_mut() else {
        return false;
    };
    match child.try_wait() {
        Ok(None) => true,
        _ => {
            *slot = None;
            false
        }
    }
}

#[cfg(windows)]
fn kill_tree(pid: u32) {
    let mut command = crate::process::child_env::command("taskkill");
    command.args(["/T", "/F", "/PID", &pid.to_string()]);
    hide_console(&mut command);
    let _ = command.status();
}

#[cfg(not(windows))]
fn kill_tree(_pid: u32) {}

/// Best-effort teardown used both by the command and by app exit.
pub fn stop_managed(state: &Router9Process) {
    let Ok(mut slot) = state.0.lock() else {
        return;
    };
    if let Some(mut child) = slot.take() {
        kill_tree(child.id());
        let _ = child.kill();
        let _ = child.wait();
    }
}

/// The port probe can wait 400 ms and an install on PATH is asked for its version, so this runs
/// off the main thread, which also carries the window's input.
#[tauri::command]
pub async fn router9_status(
    app: AppHandle,
    state: tauri::State<'_, Router9Process>,
    port: Option<u16>,
) -> Result<Router9Status, String> {
    let running = state
        .0
        .lock()
        .map(|mut slot| child_alive(&mut slot))
        .unwrap_or(false);
    crate::agents::provider_common::run_blocking("router9_status", move || {
        router9_status_blocking(&app, running, port)
    })
    .await
}

fn router9_status_blocking(
    app: &AppHandle,
    running: bool,
    port: Option<u16>,
) -> Result<Router9Status, String> {
    let port = port.unwrap_or(DEFAULT_PORT);
    let dir = install_dir(app)?;
    let version = installed_version(&dir);
    let port_in_use = port_in_use(port);

    Ok(Router9Status {
        managed: Router9Install {
            installed: version.is_some(),
            version,
            path: None,
        },
        external: external_install(),
        running,
        external_running: !running && port_in_use && external_router9_answers(port),
        port_in_use,
        port,
        install_dir: dir.to_string_lossy().into_owned(),
        data_dir: data_dir(app)?.to_string_lossy().into_owned(),
        log_path: log_path(app)?.to_string_lossy().into_owned(),
        dashboard_url: format!("http://127.0.0.1:{port}/dashboard"),
        pinned_version: PINNED_VERSION.to_string(),
    })
}

/// The exact shell line the install PTY runs. Built here so the pinned version and the private
/// prefix have a single source of truth; the frontend never composes it.
#[tauri::command]
pub fn router9_install_command(app: AppHandle) -> Result<String, String> {
    let dir = install_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|e| format!("create_dir_failed:{e}"))?;
    Ok(format!(
        "npm install --prefix {} {}@{}",
        quote(&dir),
        PACKAGE,
        PINNED_VERSION
    ))
}

#[tauri::command]
pub fn router9_uninstall_command(app: AppHandle) -> Result<String, String> {
    let dir = install_dir(&app)?;
    Ok(format!(
        "npm uninstall --prefix {} {}",
        quote(&dir),
        PACKAGE
    ))
}

/// Off the main thread: the port probe can wait up to `PORT_PROBE_TIMEOUT_MS`, and autostart
/// calls this while the window first paints.
#[tauri::command(async)]
pub fn router9_start(
    app: AppHandle,
    state: tauri::State<'_, Router9Process>,
    port: Option<u16>,
    source: Option<Router9Source>,
) -> Result<(), String> {
    let port = port.unwrap_or(DEFAULT_PORT);
    let source = source.unwrap_or_default();
    let mut slot = state.0.lock().map_err(|_| "lock_poisoned".to_string())?;
    if child_alive(&mut slot) {
        return Ok(());
    }
    if port_in_use(port) {
        return Err("port_in_use".to_string());
    }

    let dir = install_dir(&app)?;
    let log = log_path(&app)?;
    if let Some(parent) = log.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("create_dir_failed:{e}"))?;
    }
    // Each start appends to the same log, so it moves to 9router.log.1 once it is full.
    let out = crate::system::logging::open_capped(&log, crate::system::logging::MAX_LOG_BYTES)
        .map_err(|e| format!("log_open_failed:{e}"))?;
    let err = out
        .try_clone()
        .map_err(|e| format!("log_open_failed:{e}"))?;

    let mut command = match source {
        Router9Source::Managed => {
            let script = entry_script(&dir);
            if !script.is_file() {
                return Err("not_installed".to_string());
            }
            let node = which::which("node").map_err(|_| "node_not_found".to_string())?;
            let data = data_dir(&app)?;
            fs::create_dir_all(&data).map_err(|e| format!("create_dir_failed:{e}"))?;
            let mut command = crate::process::child_env::command(node);
            // The managed copy keeps its data beside the profile so it never shares state with an
            // install the user maintains themselves.
            command
                .arg(&script)
                .current_dir(&dir)
                .env("DATA_DIR", &data);
            command
        }
        Router9Source::External => {
            let bin = find_windows_cli_launcher(PACKAGE).ok_or("not_installed")?;
            // No DATA_DIR override: the user's own install keeps using its own configuration.
            crate::process::child_env::command(bin)
        }
    };

    command
        .args(launch_args(port))
        .env("PORT", port.to_string())
        .env("NEXT_PUBLIC_BASE_URL", format!("http://127.0.0.1:{port}"))
        // 9router serves a Next.js app, which binds 0.0.0.0 unless HOSTNAME says otherwise. Alethe
        // only ever routes over loopback, so the listener must not be reachable from the LAN.
        .env("HOSTNAME", "127.0.0.1")
        .stdin(Stdio::null())
        .stdout(Stdio::from(out))
        .stderr(Stdio::from(err));
    hide_console(&mut command);

    let child = command.spawn().map_err(|e| format!("spawn_failed:{e}"))?;
    *slot = Some(child);
    Ok(())
}

#[tauri::command]
pub fn router9_stop(state: tauri::State<'_, Router9Process>) -> Result<(), String> {
    stop_managed(state.inner());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn launch_args_start_without_the_interactive_menu() {
        let args = launch_args(DEFAULT_PORT);
        assert!(args.iter().any(|a| a == "--tray"));
        assert!(args.iter().any(|a| a == "--no-browser"));
        assert!(args.iter().any(|a| a == "--skip-update"));
    }

    #[test]
    fn launch_args_bind_loopback_on_the_requested_port() {
        let args = launch_args(20199);
        let value_of = |flag: &str| {
            let at = args.iter().position(|a| a == flag).expect(flag);
            args[at + 1].clone()
        };
        assert_eq!(value_of("--host"), "127.0.0.1");
        assert_eq!(value_of("--port"), "20199");
    }

    #[test]
    fn recognises_a_9router_version_reply() {
        let reply = "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\n\r\n\
                     {\"currentVersion\":\"0.5.119\",\"latestVersion\":\"0.5.119\",\"hasUpdate\":false}";
        assert!(is_router9_version_response(reply));
    }

    #[test]
    fn rejects_other_programs_and_errors_on_the_port() {
        assert!(!is_router9_version_response(
            "HTTP/1.1 200 OK\r\n\r\n{\"ok\":true}"
        ));
        assert!(!is_router9_version_response(
            "HTTP/1.1 404 Not Found\r\n\r\n{\"currentVersion\":\"x\"}"
        ));
        assert!(!is_router9_version_response(""));
    }
}
