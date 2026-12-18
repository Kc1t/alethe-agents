use std::process::Child;

#[cfg(unix)]
const REAPER_THREAD_NAME: &str = "alethe-child-reaper";

#[cfg(unix)]
pub(super) fn reap(mut child: Child) {
    let _ = std::thread::Builder::new()
        .name(REAPER_THREAD_NAME.to_string())
        .spawn(move || {
            let _ = child.wait();
        });
}

// Windows has no zombies: dropping the child only closes its handle.
#[cfg(not(unix))]
pub(super) fn reap(_child: Child) {}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use std::path::Path;
    use std::time::{Duration, Instant};

    const REAP_DEADLINE: Duration = Duration::from_secs(5);
    const REAP_POLL: Duration = Duration::from_millis(20);

    #[test]
    fn a_launcher_that_exits_leaves_no_zombie() {
        let child = std::process::Command::new("true")
            .spawn()
            .expect("spawn true");
        let proc_entry = format!("/proc/{}", child.id());
        super::reap(child);
        let started = Instant::now();
        while Path::new(&proc_entry).exists() && started.elapsed() < REAP_DEADLINE {
            std::thread::sleep(REAP_POLL);
        }
        assert!(!Path::new(&proc_entry).exists());
    }
}
