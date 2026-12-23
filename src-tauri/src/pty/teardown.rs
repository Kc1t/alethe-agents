use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

use crate::process::tree;
use crate::system::diagnostics::append_spawn_log;

use super::lifecycle::TEARDOWN_SUSPENDED;
use super::session::{PtySession, PtySessions, PtySuspendedPayload};

/// Reads the pid, releases the lock, and only then kills the tree.
/// `kill_process_tree` runs `taskkill` and waits for it, which under load takes anywhere from
/// hundreds of milliseconds to seconds. Holding the child lock across that stalls the snapshot
/// path, which takes the global session lock before this one — and `write_pty` starts by taking
/// that same global lock, so a single slow kill stops every terminal in the app from accepting a
/// keystroke while output, which never touches the lock, keeps arriving.
pub(super) fn kill_tree_without_holding_child(
    child: &Arc<Mutex<Box<dyn portable_pty::Child + Send + Sync>>>,
    tree_already_killed: bool,
) {
    // Scoped so the guard is visibly dropped before the kill, not merely at the end of a line.
    let pid = { child.lock().ok().and_then(|child| child.process_id()) };
    if let Some(pid) = pid.filter(|_| !tree_already_killed) {
        kill_process_tree(pid);
    }
    if let Ok(mut child) = child.lock() {
        let _ = child.kill();
    }
}

#[cfg(windows)]
pub(crate) fn kill_process_tree(pid: u32) {
    tree::kill_tree_by_root(pid);
}

/// The `kill(2)` target for the process group led by `pid`. 0 and 1 are refused: as
/// group ids they mean "our own group" and "every process we may signal".
#[cfg(not(windows))]
pub(super) fn process_group_target(pid: u32) -> Option<i32> {
    i32::try_from(pid)
        .ok()
        .filter(|&pid| pid > 1)
        .map(|pid| -pid)
}

#[cfg(not(windows))]
pub(crate) fn kill_process_tree(pid: u32) {
    // portable-pty calls setsid() on Linux, so the shell owns its own process
    // group. Sending a signal to the negative PID targets the entire group.
    // kill(2) directly, not the `kill` binary: procps reads `kill -TERM -<pid>` as an
    // unknown option and keeps only its first digit, so a PID starting with 1 became
    // `kill(-1)` and signalled every process of the user (#222).
    let Some(group) = process_group_target(pid) else {
        return;
    };
    unsafe { libc::kill(group, libc::SIGTERM) };
    // Give well-behaved processes a moment to exit cleanly, then escalate.
    std::thread::sleep(std::time::Duration::from_millis(200));
    unsafe { libc::kill(group, libc::SIGKILL) };
}

pub(super) fn killed_by_job(result: Result<tree::KilledTree, String>) -> bool {
    result.is_ok_and(|killed| killed.by_job)
}

pub(super) fn terminate_session(session: PtySession) {
    let tree_killed = killed_by_job(tree::kill_pty_tree(&session.pty_id));
    tree::unregister_pty(&session.pty_id);
    {
        let (lock, cvar) = &*session.read_active;
        if let Ok(mut active) = lock.lock() {
            *active = true;
            cvar.notify_all();
        }
    }
    kill_tree_without_holding_child(&session.child, tree_killed);
}

///

pub fn suspend_session(app: &AppHandle, sessions: &PtySessions, id: &str) -> Result<bool, String> {
    suspend_session_with_reason(app, sessions, id, "user-request")
}

pub fn suspend_session_with_reason(
    app: &AppHandle,
    sessions: &PtySessions,
    id: &str,
    reason: &'static str,
) -> Result<bool, String> {
    let session = {
        let mut sessions = sessions
            .lock()
            .map_err(|_| "PTY sessions lock poisoned".to_string())?;
        sessions.remove(id)
    };
    let Some(session) = session else {
        return Ok(false);
    };

    session.teardown.store(TEARDOWN_SUSPENDED, Ordering::SeqCst);
    let tree_killed = killed_by_job(tree::kill_pty_tree(&session.pty_id));
    kill_tree_without_holding_child(&session.child, tree_killed);
    {
        let (lock, cvar) = &*session.read_active;
        if let Ok(mut active) = lock.lock() {
            *active = true;
            cvar.notify_all();
        }
    }
    // Close the pseudoconsole BEFORE waiting on the barrier. On Windows ConPTY,
    // killing the child does not close the output pipe — the blocking reader
    // stays in read() until the master (HPCON) is dropped. Holding the session
    // across the wait would deadlock the reader against its own flush barrier.
    let reader_done = Arc::clone(&session.reader_done);
    drop(session);

    let (done_lock, done_ready) = &*reader_done;
    let done = done_lock
        .lock()
        .map_err(|_| "PTY reader barrier lock poisoned".to_string())?;
    let (done, timeout) = done_ready
        .wait_timeout_while(done, Duration::from_secs(5), |status| status.is_none())
        .map_err(|_| "PTY reader barrier lock poisoned".to_string())?;
    if timeout.timed_out() && done.is_none() {
        return Err("PTY reader flush barrier timed out".to_string());
    }
    if *done != Some(true) {
        return Err("PTY reader failed to persist scrollback".to_string());
    }
    let _ = app.emit(
        "resource://pty-suspended",
        PtySuspendedPayload {
            id: id.to_string(),
            reason,
        },
    );
    let _ = append_spawn_log(app, &format!("suspend id={id} reason={reason}"));
    if let Ok(mut sessions) = sessions.lock() {
        sessions.remove(id);
    }
    Ok(true)
}
