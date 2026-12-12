//! Guard for the orchestrator's one-time setup (store restore, launchers, shell host).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard};

static SETUP_LOCK: Mutex<()> = Mutex::new(());

/// Claims the setup step guarded by `flag`. Commands that reach the setup run on worker threads,
/// so a second caller waits for the first to finish and then gets `None` instead of a core that is
/// only half prepared.
pub fn claim(flag: &AtomicBool) -> Option<MutexGuard<'static, ()>> {
    let guard = SETUP_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    (!flag.swap(true, Ordering::SeqCst)).then_some(guard)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claim_succeeds_once_per_flag() {
        let flag = AtomicBool::new(false);
        assert!(claim(&flag).is_some());
        assert!(claim(&flag).is_none());
    }
}
