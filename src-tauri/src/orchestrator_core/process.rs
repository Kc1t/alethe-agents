//! Waiting on and killing worker processes.

use super::*;

/// Whether the process ended within `limit`. Never waits past it, even when the OS cannot say.
pub(super) fn exited_within(child: &mut Child, limit: Duration) -> bool {
    let deadline = Instant::now() + limit;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => return true,
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(50)),
            _ => return false,
        }
    }
}

/// Kills a process and what it started. On Windows the child is often the `cmd.exe` running
/// `codex.cmd`, and killing only that would leave Codex running. `taskkill` gets at most five
/// seconds, so call this off the orchestrator lock.
pub(super) fn kill_tree(child: &mut Child) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let taskkill = Command::new("taskkill")
            .args(["/T", "/F", "/PID", &child.id().to_string()])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn();
        // taskkill walks the tree from the root, so the root must still be alive while it does.
        if let Ok(mut taskkill) = taskkill {
            if !exited_within(&mut taskkill, Duration::from_secs(5)) {
                let _ = taskkill.kill();
            }
            let _ = taskkill.wait();
        }
    }
    let _ = child.kill();
}

#[cfg(test)]
mod process_tests {
    use super::{exited_within, kill_tree};
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    fn long_running() -> std::process::Child {
        #[cfg(windows)]
        let mut command = {
            let mut command = Command::new("cmd");
            command.args(["/c", "ping -n 30 127.0.0.1 >NUL"]);
            command
        };
        #[cfg(not(windows))]
        let mut command = {
            let mut command = Command::new("sh");
            command.args(["-c", "sleep 30"]);
            command
        };
        command
            .stdout(Stdio::null())
            .spawn()
            .expect("a long-running process")
    }

    #[test]
    fn a_process_that_does_not_end_is_waited_on_only_as_long_as_allowed() {
        let mut child = long_running();
        let started = Instant::now();
        assert!(!exited_within(&mut child, Duration::from_millis(300)));
        assert!(started.elapsed() < Duration::from_secs(3));

        kill_tree(&mut child);
        assert!(
            exited_within(&mut child, Duration::from_secs(10)),
            "the process survived the kill"
        );
    }
}
