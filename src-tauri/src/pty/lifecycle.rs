use std::sync::{Arc, Mutex};

pub(super) const TEARDOWN_NORMAL: u8 = 0;
pub(super) const TEARDOWN_KILLED: u8 = 1;
pub(super) const TEARDOWN_SUSPENDED: u8 = 2;
pub(super) const TEARDOWN_RESTARTED: u8 = 3;
pub(super) const TEARDOWN_SHUTDOWN: u8 = 4;
pub(super) const CHILD_EXIT_POLL_MS: u64 = 150;
// Fallback poll for one-shot PTYs where no blocking wait for the child exists.
pub(super) const ONE_SHOT_EXIT_POLL_MS: u64 = 250;
const CHILD_EXIT_GRACE_MS: u128 = 500;

pub(super) fn watcher_should_close(child_exited: bool, elapsed_since_exit_ms: u128) -> bool {
    child_exited && elapsed_since_exit_ms >= CHILD_EXIT_GRACE_MS
}

pub(super) fn exit_reason(teardown: u8) -> &'static str {
    match teardown {
        TEARDOWN_KILLED => "killed",
        TEARDOWN_SUSPENDED => "suspended",
        TEARDOWN_RESTARTED => "restarted",
        TEARDOWN_SHUTDOWN => "shutdown",
        _ => "exited",
    }
}

pub(super) fn child_has_exited(
    child: &Arc<Mutex<Box<dyn portable_pty::Child + Send + Sync>>>,
) -> bool {
    match child.lock() {
        Ok(mut child) => child
            .try_wait()
            .map(|status| status.is_some())
            .unwrap_or(true),
        Err(_) => true,
    }
}
