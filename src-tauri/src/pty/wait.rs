//! Blocking waits for a PTY child to end, used by the watchers in `pty.rs` so they sleep in the
//! kernel instead of polling `try_wait` on a timer.

use std::sync::{Arc, Mutex};

type SharedChild = Arc<Mutex<Box<dyn portable_pty::Child + Send + Sync>>>;

/// Blocks until the child's process ends. The child lock is held only to read the pid, so kills
/// and snapshots never queue behind the wait. Returns at once where no blocking wait exists; the
/// caller's `try_wait` loop then covers the exit.
pub(crate) fn block_until_child_exits(child: &SharedChild) {
    let pid = child.lock().ok().and_then(|child| child.process_id());
    if let Some(pid) = pid {
        wait_for_process_exit(pid);
    }
}

// Safe against PID reuse: portable-pty keeps the child's handle open while the session holds it.
#[cfg(windows)]
fn wait_for_process_exit(pid: u32) {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{
        OpenProcess, WaitForSingleObject, INFINITE, PROCESS_SYNCHRONIZE,
    };
    unsafe {
        let process = OpenProcess(PROCESS_SYNCHRONIZE, 0, pid);
        if process.is_null() {
            return;
        }
        WaitForSingleObject(process, INFINITE);
        CloseHandle(process);
    }
}

// A pidfd becomes readable when the process ends. Safe against PID reuse: the child stays a
// zombie, so its pid stays taken, until portable-pty reaps it. Kernels before 5.3 have no
// pidfd_open; the caller then falls back to polling.
#[cfg(target_os = "linux")]
fn wait_for_process_exit(pid: u32) {
    let Ok(pid) = libc::pid_t::try_from(pid) else {
        return;
    };
    let flags: libc::c_uint = 0;
    // SAFETY: pidfd_open takes a pid and flags and returns a new descriptor or -1.
    let fd = unsafe { libc::syscall(libc::SYS_pidfd_open, pid, flags) };
    let Ok(fd) = libc::c_int::try_from(fd) else {
        return;
    };
    if fd < 0 {
        return;
    }
    let mut poll_fd = libc::pollfd {
        fd,
        events: libc::POLLIN,
        revents: 0,
    };
    loop {
        // SAFETY: one valid pollfd, no timeout.
        let ready = unsafe { libc::poll(&mut poll_fd, 1, -1) };
        let interrupted =
            ready < 0 && std::io::Error::last_os_error().kind() == std::io::ErrorKind::Interrupted;
        if !interrupted {
            break;
        }
    }
    // SAFETY: `fd` was opened above and is closed once.
    unsafe { libc::close(fd) };
}

#[cfg(not(any(windows, target_os = "linux")))]
fn wait_for_process_exit(_pid: u32) {}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    #[test]
    fn the_wait_returns_when_the_process_ends() {
        let mut child = std::process::Command::new("sleep")
            .arg("0.3")
            .spawn()
            .expect("sleep runs");
        let started = Instant::now();
        wait_for_process_exit(child.id());
        let waited = started.elapsed();
        let _ = child.wait();
        assert!(
            waited >= Duration::from_millis(250),
            "returned early: {waited:?}"
        );
        assert!(
            waited < Duration::from_secs(5),
            "never returned: {waited:?}"
        );
    }

    #[test]
    fn the_wait_returns_at_once_for_a_missing_process() {
        let started = Instant::now();
        wait_for_process_exit(u32::MAX - 7);
        assert!(started.elapsed() < Duration::from_secs(1));
    }
}
