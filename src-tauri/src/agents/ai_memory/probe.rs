use std::collections::HashMap;
use std::io::Read;
use std::net::{TcpStream, ToSocketAddrs};
use std::process::{Command, Stdio};
use std::sync::{mpsc, Mutex, OnceLock};
use std::time::Duration;

use crate::git::control::hide_console;

// Read the major version from ai-memory version output.
pub(super) fn parse_major(version_output: &str) -> Option<u32> {
    let version = version_output.split_whitespace().find(|word| {
        word.trim_start_matches('v')
            .starts_with(|c: char| c.is_ascii_digit())
    })?;
    version
        .trim_start_matches('v')
        .split('.')
        .next()?
        .parse()
        .ok()
}

// Cache versions per binary; detection refreshes them and installation clears them.
pub(super) fn version_cache() -> &'static Mutex<HashMap<String, Option<u32>>> {
    static CACHE: OnceLock<Mutex<HashMap<String, Option<u32>>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

// ADR-012: version detection must not leave terminal launches waiting indefinitely.
pub(super) const VERSION_PROBE_TIMEOUT: Duration = Duration::from_secs(3);
const VERSION_PROBE_POLL_INTERVAL: Duration = Duration::from_millis(10);
const MAX_VERSION_OUTPUT_BYTES: u64 = 4 * 1024;

pub(super) fn probe_version(cmd: &str) -> Option<String> {
    let mut probe = crate::process::child_env::command(cmd);
    probe.arg("--version");
    hide_console(&mut probe);
    probe_version_with_timeout(probe, VERSION_PROBE_TIMEOUT)
}

pub(super) fn probe_version_with_timeout(probe: Command, timeout: Duration) -> Option<String> {
    let started = std::time::Instant::now();
    let mut command = probe;
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let Some(stdout) = child.stdout.take() else {
        let _ = child.kill();
        let _ = child.wait();
        return None;
    };
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let result = stdout
            .take(MAX_VERSION_OUTPUT_BYTES)
            .read_to_end(&mut bytes);
        let _ = tx.send(result.map(|_| bytes));
    });
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if started.elapsed() < timeout => {
                std::thread::sleep(VERSION_PROBE_POLL_INTERVAL);
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    };
    if !status.success() {
        return None;
    }
    let bytes = rx
        .recv_timeout(timeout.saturating_sub(started.elapsed()))
        .ok()?
        .ok()?;
    let version = String::from_utf8_lossy(&bytes).trim().to_string();
    Some(version)
}

pub(super) fn remember_major(cmd: &str, version: Option<&str>) -> Option<u32> {
    let major = version.and_then(parse_major);
    if let Ok(mut cache) = version_cache().lock() {
        cache.insert(cmd.to_string(), major);
    }
    major
}

pub(super) fn major_version(cmd: &str) -> Option<u32> {
    if let Some(cached) = version_cache()
        .lock()
        .ok()
        .and_then(|cache| cache.get(cmd).copied())
    {
        return cached;
    }
    remember_major(cmd, probe_version(cmd).as_deref())
}

pub(super) fn endpoint_alive(endpoint: &str) -> bool {
    let Ok(mut addrs) = endpoint.to_socket_addrs() else {
        return false;
    };
    addrs.any(|addr| TcpStream::connect_timeout(&addr, Duration::from_millis(250)).is_ok())
}
