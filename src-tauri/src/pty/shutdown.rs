use std::sync::atomic::Ordering;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use super::lifecycle::TEARDOWN_SHUTDOWN;
use super::session::PtySessions;
use super::teardown::terminate_session;

#[cfg(windows)]
pub(crate) static PTY_JOB_HANDLE: OnceLock<isize> = OnceLock::new();

/// How long shutdown waits for terminal processes to die before giving up on them.
const SHUTDOWN_KILL_TIMEOUT: Duration = Duration::from_secs(4);

/// Removes every session from shared state immediately and terminates their process trees in
/// parallel, waiting at most `SHUTDOWN_KILL_TIMEOUT`. The caller's thread blocks for that wait, so
/// the app hides its windows first (#275). Returns how many sessions it tore down.
pub fn kill_all_sessions_background(sessions: &PtySessions) -> usize {
    let drained = sessions
        .lock()
        .ok()
        .map(|mut sessions| {
            sessions
                .drain()
                .map(|(_, session)| session)
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    if drained.is_empty() {
        return 0;
    }

    // One thread per session, then wait for them. Two reasons this is not fire-and-forget:
    // terminating a session runs `taskkill` and waits for it, so doing them in sequence costs the
    // sum of every kill; and a detached thread dies with the process, which on shutdown is
    // immediate — the agents were simply left running, and the next attempt to resume one of their
    // sessions found the old process still holding it.
    let total = drained.len();
    let (done, finished) = std::sync::mpsc::channel::<()>();
    for session in drained {
        session.teardown.store(TEARDOWN_SHUTDOWN, Ordering::SeqCst);
        let done = done.clone();
        let _ = std::thread::Builder::new()
            .name("alethe-pty-shutdown".to_string())
            .spawn(move || {
                terminate_session(session);
                let _ = done.send(());
            });
    }
    drop(done);

    // Bounded: a kill that will not finish must not hold the window open forever.
    let deadline = Instant::now() + SHUTDOWN_KILL_TIMEOUT;
    for _ in 0..total {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() || finished.recv_timeout(remaining).is_err() {
            break;
        }
    }
    total
}

static JOB_GUARD_ACTIVE: OnceLock<bool> = OnceLock::new();

pub fn job_guard_active() -> bool {
    JOB_GUARD_ACTIVE.get().copied().unwrap_or(false)
}

// Every PTY child inherits a kill-on-close job, so terminals die with the app.
#[cfg(windows)]
pub fn install_kill_on_close_guard() {
    use std::mem::{size_of, zeroed};
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows_sys::Win32::System::Threading::GetCurrentProcess;

    let active = unsafe {
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if job.is_null() {
            eprintln!("[pty] install_kill_on_close_guard: CreateJobObjectW failed (GetLastError not captured)");
            false
        } else {
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            if SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                (&info as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            ) == 0
            {
                eprintln!("[pty] install_kill_on_close_guard: SetInformationJobObject failed");
                let _ = CloseHandle(job);
                false
            } else if AssignProcessToJobObject(job, GetCurrentProcess()) != 0 {
                // Keep the handle open for the app lifetime; closing it kills every terminal.
                let _ = PTY_JOB_HANDLE.set(job as isize);
                true
            } else {
                eprintln!(
                    "[pty] install_kill_on_close_guard: AssignProcessToJobObject failed; \
                     the orphan terminal safety net is INACTIVE for this session"
                );
                let _ = CloseHandle(job);
                false
            }
        }
    };
    let _ = JOB_GUARD_ACTIVE.set(active);
}

#[cfg(not(windows))]
pub fn install_kill_on_close_guard() {
    // On Linux there is no equivalent of a Windows Job Object. Instead, the shutdown
    // handler in lib.rs calls kill_all_sessions_background() on ExitRequested, which
    // now works thanks to the SIGTERM/SIGKILL process-group kill in kill_process_tree.
    // On the next startup, sweep_orphans_from_previous_session() kills any grandchild
    // processes that escaped the previous shutdown.
    let _ = JOB_GUARD_ACTIVE.set(true);
}
