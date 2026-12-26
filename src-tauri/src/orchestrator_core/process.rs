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
    // A CLI installed through npm is a small launcher around the real program, which a kill of the
    // launcher alone would leave working. Only a worker started as the head of its own group is
    // taken down as one, so this never reaches Alethe's own group.
    #[cfg(unix)]
    if let Ok(pid) = i32::try_from(child.id()) {
        if pid > 1 && unsafe { libc::getpgid(pid) } == pid {
            unsafe { libc::kill(-pid, libc::SIGKILL) };
        }
    }
    let _ = child.kill();
}

/// Starts the process as the head of its own group, so `kill_tree` can end all of it on Unix.
/// Windows needs nothing: `taskkill /T` already follows the tree.
pub(super) fn lead_own_group(command: &mut Command) {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    #[cfg(not(unix))]
    let _ = command;
}

fn hide_window(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = command;
}

/// Whether a CLI's help lists `flag`, or `None` when the CLI did not answer in time.
pub(super) fn help_mentions(program: &std::path::Path, args: &[&str], flag: &str) -> Option<bool> {
    let mut command = Command::new(program);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    command.env_remove(PLANNER_ENV);
    lead_own_group(&mut command);
    hide_window(&mut command);
    let mut child = command.spawn().ok()?;
    // Some CLIs print their help on stderr. Both are read at once so neither pipe fills up.
    let (sender, receiver) = channel();
    let pipes: [Option<Box<dyn Read + Send>>; 2] = [
        child.stdout.take().map(|pipe| Box::new(pipe) as _),
        child.stderr.take().map(|pipe| Box::new(pipe) as _),
    ];
    for mut pipe in pipes.into_iter().flatten() {
        let sender = sender.clone();
        thread::spawn(move || {
            let mut text = Vec::new();
            let _ = pipe.read_to_end(&mut text);
            let _ = sender.send(String::from_utf8_lossy(&text).into_owned());
        });
    }
    drop(sender);
    let deadline = Instant::now() + Duration::from_secs(10);
    let found = loop {
        let left = deadline.saturating_duration_since(Instant::now());
        match receiver.recv_timeout(left) {
            Ok(text) if text.split_whitespace().any(|word| word == flag) => break Some(true),
            Ok(_) => {}
            Err(RecvTimeoutError::Disconnected) => break Some(false),
            Err(RecvTimeoutError::Timeout) => break None,
        }
    };
    kill_tree(&mut child);
    let _ = child.wait();
    found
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

    #[cfg(unix)]
    #[test]
    fn a_worker_in_its_own_group_takes_what_it_started_with_it() {
        let marker = std::env::temp_dir().join(format!("alethe-group-{}", std::process::id()));
        let _ = std::fs::remove_file(&marker);
        let mut command = Command::new("sh");
        // The outer shell stands for the npm launcher, the inner one for the program doing the work.
        command.args([
            "-c",
            &format!("sh -c 'sleep 1; touch {}' ; true", marker.display()),
        ]);
        super::lead_own_group(&mut command);
        let mut child = command.spawn().expect("a launcher");
        std::thread::sleep(Duration::from_millis(300));

        kill_tree(&mut child);
        let _ = child.wait();

        std::thread::sleep(Duration::from_millis(1500));
        assert!(!marker.exists(), "the program outlived its launcher");
    }

    #[cfg(unix)]
    #[test]
    fn the_help_is_read_from_either_pipe_and_matched_by_the_whole_flag() {
        let sh = std::path::Path::new("sh");
        let mentions =
            |script: &str| super::help_mentions(sh, &["-c", script], "--standalone") == Some(true);
        assert!(mentions(
            "echo '  --standalone   Run with a private server'"
        ));
        assert!(mentions(
            "echo '  --standalone   Run with a private server' >&2"
        ));
        assert!(!mentions("echo '  --standalone-mode   Something else'"));
        assert!(!mentions("exit 1"));
    }
}
