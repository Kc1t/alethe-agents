//! Guard for the orchestrator's one-time setup (store restore, launchers, shell host).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard};

static SETUP_LOCK: Mutex<()> = Mutex::new(());

/// The stamp of the newest settings applied. Applying runs on worker threads, so two quick changes
/// can start out of order: holding this lock serializes them and an older stamp is dropped.
static APPLIED_SETTINGS: Mutex<u64> = Mutex::new(0);

/// Claims the setup step guarded by `flag`. Commands that reach the setup run on worker threads,
/// so a second caller waits for the first to finish and then gets `None` instead of a core that is
/// only half prepared.
pub fn claim(flag: &AtomicBool) -> Option<MutexGuard<'static, ()>> {
    let guard = SETUP_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    (!flag.swap(true, Ordering::SeqCst)).then_some(guard)
}

/// Runs `apply` for the settings stamped `sequence`, unless newer settings were already applied.
/// A call without a stamp is only serialized.
pub fn apply_in_order(
    sequence: Option<u64>,
    apply: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    apply_in_order_with(&APPLIED_SETTINGS, sequence, apply)
}

fn apply_in_order_with(
    newest: &Mutex<u64>,
    sequence: Option<u64>,
    apply: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    let mut newest = newest
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some(sequence) = sequence {
        if sequence <= *newest {
            return Ok(());
        }
        *newest = sequence;
    }
    apply()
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

    #[test]
    fn older_settings_arriving_late_are_dropped() {
        let newest = Mutex::new(0);
        let mut applied = Vec::new();
        for sequence in [Some(5), Some(3), None, Some(5), Some(9)] {
            apply_in_order_with(&newest, sequence, || {
                applied.push(sequence);
                Ok(())
            })
            .unwrap();
        }
        assert_eq!(applied, vec![Some(5), None, Some(9)]);
    }
}
