//! App-wide plumbing: paths, logging, diagnostics, windows, secure storage, WSL, telemetry and the event bus.

pub(crate) mod app_exit;
pub(crate) mod archive_entry;
#[cfg(desktop)]
pub(crate) mod desktop_window;
pub(crate) mod diagnostics;
pub(crate) mod event_bus;
pub(crate) mod filesystem;
pub(crate) mod logging;
pub(crate) mod paths;
pub(crate) mod release_install;
#[cfg(target_os = "linux")]
pub(crate) mod running_copy;
pub(crate) mod secure_store;
// The handoff it reports goes over D-Bus, which only the Linux build links (zbus).
#[cfg(target_os = "linux")]
pub(crate) mod single_instance_probe;
pub(crate) mod stats;
pub(crate) mod telemetry;
pub(crate) mod validation;
#[cfg(target_os = "linux")]
pub(crate) mod webview_rendering;
pub(crate) mod wsl;
