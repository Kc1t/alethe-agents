//! What a clean exit does to this instance's PTY root registry (`pty_roots-<pid>.json`).

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

/// Set on a clean exit: the registry is final, and the background writer must not bring it back.
pub(super) static ROOTS_CLOSED: AtomicBool = AtomicBool::new(false);

/// On a clean exit, removes this instance's registry when no terminal is left in it, so the next
/// start finds no foreign registry and skips the full process scan of the orphan sweep. A registry
/// that still lists a terminal (a kill that timed out) stays, for that sweep to reap it.
pub fn forget_roots_file_on_exit() {
    ROOTS_CLOSED.store(true, Ordering::SeqCst);
    let live_roots = super::roots().lock().map(|roots| roots.len()).ok();
    if let Some(path) = super::roots_file_path() {
        forget_roots_file(&path, live_roots);
    }
}

/// Removes `path` when the registry is known to be empty. Returns whether it was removed.
fn forget_roots_file(path: &Path, live_roots: Option<usize>) -> bool {
    live_roots == Some(0) && std::fs::remove_file(path).is_ok()
}

#[cfg(test)]
mod tests {
    use super::forget_roots_file;

    #[test]
    fn only_an_empty_registry_is_forgotten() {
        let dir = std::env::temp_dir().join(format!("alethe-roots-exit-{}", nanoid::nanoid!(8)));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("pty_roots-1.json");
        std::fs::write(&path, "{}").unwrap();
        assert!(!forget_roots_file(&path, Some(2)));
        assert!(!forget_roots_file(&path, None));
        assert!(path.exists());
        assert!(forget_roots_file(&path, Some(0)));
        assert!(!path.exists());
        let _ = std::fs::remove_dir_all(dir);
    }
}
