// Detects an unclean previous exit through a `clean_exit` marker in `last_session.json`.
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Condvar, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

const HEARTBEAT_SECS: u64 = 30;

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct SessionRecord {
    pub started_at_ms: u64,
    pub clean_exit: bool,
    pub app_version: String,

    pub last_heartbeat_ms: u64,
    pub total_mb: f64,
    pub ptys_mb: f64,
    pub webview_mb: f64,
    pub process_count: usize,

    #[serde(default)]
    pub job_guard_active: bool,
}

#[derive(Serialize, Clone)]
pub struct CrashReport {
    pub session: SessionRecord,
    pub orphans_reaped: usize,
}

static STATE: OnceLock<Mutex<SessionRecord>> = OnceLock::new();
static FILE: OnceLock<PathBuf> = OnceLock::new();

/// Set once the previous session's record was read: until then this session's record must not
/// overwrite it.
static RECORD_LIVE: AtomicBool = AtomicBool::new(false);

/// How long `get_last_crash_report` waits for the startup check before it answers that there was
/// no crash. The check runs at the start of the housekeeping thread, so this is only reached if
/// that thread never ran.
const CRASH_REPORT_WAIT: Duration = Duration::from_secs(30);

/// A value published once by one thread and awaited by others.
struct Published<T> {
    value: Mutex<Option<T>>,
    ready: Condvar,
}

impl<T: Clone> Published<T> {
    const fn new() -> Self {
        Self {
            value: Mutex::new(None),
            ready: Condvar::new(),
        }
    }

    fn publish(&self, value: T) {
        let mut slot = self.value.lock().unwrap_or_else(|p| p.into_inner());
        if slot.is_none() {
            *slot = Some(value);
        }
        self.ready.notify_all();
    }

    /// The published value, waiting up to `timeout` for it.
    fn wait(&self, timeout: Duration) -> Option<T> {
        let slot = self.value.lock().unwrap_or_else(|p| p.into_inner());
        let (slot, _) = self
            .ready
            .wait_timeout_while(slot, timeout, |slot| slot.is_none())
            .unwrap_or_else(|p| p.into_inner());
        slot.clone()
    }
}

static LAST_CRASH: Published<Option<CrashReport>> = Published::new();

use crate::agents::provider_common::now_ms;

fn unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn write_record(rec: &SessionRecord) {
    let Some(path) = FILE.get() else {
        return;
    };
    let Ok(json) = serde_json::to_vec(rec) else {
        return;
    };
    let tmp = path.with_extension("json.tmp");
    if fs::write(&tmp, &json).is_ok() {
        let _ = fs::rename(&tmp, path);
    }
}

fn append_unclean_log(dir: &Path, prev: &SessionRecord, orphans_reaped: usize) {
    let path = dir.join(format!("unclean-exit-{}.log", unix_secs()));
    if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(
            file,
            "previous session did NOT exit cleanly (likely crash/kill/OOM)\n\
             app_version={} started_at_ms={} last_heartbeat_ms={} job_guard_active={}\n\
             last memory: total={:.0} MB · ptys={:.0} MB · webview={:.0} MB · {} processes\n\
             orphan sweep at this boot: {orphans_reaped} process tree(s) killed",
            prev.app_version,
            prev.started_at_ms,
            prev.last_heartbeat_ms,
            prev.job_guard_active,
            prev.total_mb,
            prev.ptys_mb,
            prev.webview_mb,
            prev.process_count,
        );
    }
    crate::system::logging::prune(dir, "unclean-exit-");
}

/// Sets up this session's record and its heartbeat. Reading the previous record, and the orphan
/// sweep that follows an unclean exit, wait for `check_previous_session` on the housekeeping
/// thread: the sweep lists every process on the system, and it ran on the main thread before the
/// first paint. Called before that thread starts, so the check finds this record set up.
pub fn start(app: AppHandle) {
    let Ok(dir) = crate::system::logging::logs_dir(&app) else {
        return;
    };
    let _ = fs::create_dir_all(&dir);
    let fresh = SessionRecord {
        started_at_ms: now_ms(),
        clean_exit: false,
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        job_guard_active: crate::pty::job_guard_active(),
        ..Default::default()
    };
    let _ = FILE.set(dir.join("last_session.json"));
    let _ = STATE.set(Mutex::new(fresh));

    thread::spawn(|| loop {
        thread::sleep(Duration::from_secs(HEARTBEAT_SECS));
        let stats = crate::system::stats::memory_stats_cached();
        if let Some(state) = STATE.get() {
            let mut rec = state.lock().unwrap_or_else(|p| p.into_inner());
            rec.last_heartbeat_ms = now_ms();
            rec.total_mb = stats.total_mb;
            rec.ptys_mb = stats.ptys_mb;
            rec.webview_mb = stats.webview_mb;
            rec.process_count = stats.process_count;
            if RECORD_LIVE.load(Ordering::SeqCst) {
                write_record(&rec);
            }
        }
    });
}

/// The previous session's record, if it did not exit cleanly.
fn unclean_previous(bytes: &[u8]) -> Option<SessionRecord> {
    serde_json::from_slice::<SessionRecord>(bytes)
        .ok()
        .filter(|prev| !prev.clean_exit)
}

/// Runs on the housekeeping thread: reads the previous session's record, replaces it with this
/// one's, runs the orphan sweep (needed after any exit, and the one the report counts) and
/// publishes the report `get_last_crash_report` waits for.
pub fn check_previous_session() {
    let previous = FILE
        .get()
        .and_then(|path| fs::read(path).ok())
        .and_then(|bytes| unclean_previous(&bytes));
    if let Some(state) = STATE.get() {
        write_record(&state.lock().unwrap_or_else(|p| p.into_inner()));
    }
    RECORD_LIVE.store(true, Ordering::SeqCst);
    let orphans_reaped = crate::process::tree::sweep_orphans_from_previous_session();
    let report = previous.map(|prev| {
        if let Some(dir) = FILE.get().and_then(|path| path.parent()) {
            append_unclean_log(dir, &prev, orphans_reaped);
        }
        CrashReport {
            session: prev,
            orphans_reaped,
        }
    });
    LAST_CRASH.publish(report);
}

pub fn mark_clean_exit() {
    crate::process::tree::forget_roots_file_on_exit();
    if let Some(state) = STATE.get() {
        let mut rec = state.lock().unwrap_or_else(|p| p.into_inner());
        rec.clean_exit = true;
        write_record(&rec);
    }
}

/// Waits, off the main thread, for the startup check when the frontend asks before it finished.
#[tauri::command]
pub async fn get_last_crash_report() -> Option<CrashReport> {
    tokio::task::spawn_blocking(|| LAST_CRASH.wait(CRASH_REPORT_WAIT))
        .await
        .ok()
        .flatten()
        .flatten()
}

#[tauri::command]
pub fn get_job_guard_status() -> bool {
    crate::pty::job_guard_active()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_an_unclean_previous_session_is_reported() {
        let unclean = br#"{"started_at_ms":1,"clean_exit":false,"app_version":"1.0.0","last_heartbeat_ms":2,"total_mb":3.0,"ptys_mb":0.0,"webview_mb":0.0,"process_count":4}"#;
        let clean = br#"{"started_at_ms":1,"clean_exit":true,"app_version":"1.0.0","last_heartbeat_ms":2,"total_mb":3.0,"ptys_mb":0.0,"webview_mb":0.0,"process_count":4}"#;
        assert_eq!(unclean_previous(unclean).map(|r| r.process_count), Some(4));
        assert!(unclean_previous(clean).is_none());
        assert!(unclean_previous(b"not json").is_none());
    }

    #[test]
    fn a_waiter_gets_the_value_published_later() {
        static SLOT: Published<Option<u32>> = Published::new();
        let waiter = std::thread::spawn(|| SLOT.wait(Duration::from_secs(5)));
        std::thread::sleep(Duration::from_millis(20));
        SLOT.publish(Some(7));
        SLOT.publish(Some(8));
        assert_eq!(waiter.join().unwrap(), Some(Some(7)));
        assert_eq!(SLOT.wait(Duration::ZERO), Some(Some(7)));
    }

    #[test]
    fn a_waiter_gives_up_when_nothing_is_published() {
        let slot: Published<u32> = Published::new();
        assert_eq!(slot.wait(Duration::from_millis(10)), None);
    }
}
