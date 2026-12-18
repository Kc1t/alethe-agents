use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

#[derive(Default)]
pub(super) struct HookSettingsFiles {
    owners: HashMap<PathBuf, String>,
    closing: bool,
}

impl HookSettingsFiles {
    pub(super) fn write(&mut self, path: &Path, planner: &str, body: &[u8]) -> Result<(), String> {
        if self.closing {
            return Err("the agent hook settings are shutting down".to_string());
        }
        super::write_private_file(path, body)?;
        self.owners.insert(path.to_path_buf(), planner.to_string());
        Ok(())
    }

    fn release(&mut self, planner: &str) -> Result<(), String> {
        self.remove_owned_by(|owner| owner == planner)
    }

    fn cleanup(&mut self) -> Result<(), String> {
        self.closing = true;
        self.remove_owned_by(|_| true)
    }

    fn remove_owned_by(&mut self, owned: impl Fn(&str) -> bool) -> Result<(), String> {
        let mut failed = 0usize;
        self.owners.retain(|path, owner| {
            if !owned(owner) {
                return true;
            }
            let kept = matches!(
                std::fs::remove_file(path),
                Err(error) if error.kind() != std::io::ErrorKind::NotFound
            );
            failed += usize::from(kept);
            kept
        });
        if failed == 0 {
            return Ok(());
        }
        Err(format!(
            "could not remove {failed} agent hook settings files"
        ))
    }
}

pub(super) fn hook_settings_files() -> &'static Mutex<HookSettingsFiles> {
    static FILES: OnceLock<Mutex<HookSettingsFiles>> = OnceLock::new();
    FILES.get_or_init(|| Mutex::new(HookSettingsFiles::default()))
}

fn with_files(kind: &str, action: impl FnOnce(&mut HookSettingsFiles) -> Result<(), String>) {
    let result = hook_settings_files()
        .lock()
        .map_err(|_| "the agent hook settings lock is poisoned".to_string())
        .and_then(|mut files| action(&mut files));
    if let Err(error) = result {
        let _ = crate::system::logging::record_app_event(kind.to_string(), error);
    }
}

// Track only this process's files; ADR-013 explains why cleanup never scans shared folders.
pub fn cleanup_settings_files() {
    with_files("agent.hooks.cleanup", HookSettingsFiles::cleanup);
}

// A terminal's planner id is its PTY id, so this takes the PTY id.
pub fn release_terminal_hooks(pty_id: &str) {
    with_files("agent.hooks.release", |files| files.release(pty_id));
    super::voice_hooked_ptys().note(pty_id, false);
}

#[cfg(test)]
mod tests {
    use super::{release_terminal_hooks, HookSettingsFiles};
    use std::path::PathBuf;

    fn scratch() -> PathBuf {
        let directory =
            std::env::temp_dir().join(format!("alethe-hooks-cleanup-{}", nanoid::nanoid!(8)));
        std::fs::create_dir(&directory).unwrap();
        directory
    }

    #[test]
    fn shutdown_removes_all_owned_variants_and_preserves_other_files() {
        let directory = scratch();
        let mut files = HookSettingsFiles::default();
        let paths: Vec<_> = [
            ("full-planner1.json", "planner1"),
            ("session-planner2.json", "planner2"),
            ("full-voice-planner1.json", "planner1"),
        ]
        .iter()
        .map(|(name, planner)| (directory.join(name), *planner))
        .collect();
        for (path, planner) in &paths {
            files.write(path, planner, b"first").unwrap();
        }
        files.write(&paths[0].0, "planner1", b"updated").unwrap();
        assert_eq!(std::fs::read(&paths[0].0).unwrap(), b"updated");
        let unrelated = directory.join("another-process.json");
        std::fs::write(&unrelated, b"keep").unwrap();
        std::fs::remove_file(&paths[1].0).unwrap();

        files.cleanup().unwrap();
        files.cleanup().unwrap();

        assert!(paths.iter().all(|(path, _)| !path.exists()));
        assert!(files.owners.is_empty());
        assert_eq!(std::fs::read(&unrelated).unwrap(), b"keep");
        std::fs::remove_file(unrelated).unwrap();
        std::fs::remove_dir(directory).unwrap();
    }

    #[test]
    fn cleanup_retries_failed_removals_on_the_next_exit_event() {
        let directory = scratch();
        let path = directory.join("settings.json");
        let mut files = HookSettingsFiles::default();
        files.write(&path, "planner", b"settings").unwrap();
        std::fs::remove_file(&path).unwrap();
        std::fs::create_dir(&path).unwrap();

        assert!(files.cleanup().is_err());
        assert!(files.owners.contains_key(&path));
        std::fs::remove_dir(&path).unwrap();
        std::fs::write(&path, b"settings").unwrap();
        files.cleanup().unwrap();

        assert!(!path.exists());
        assert!(files.owners.is_empty());
        std::fs::remove_dir(directory).unwrap();
    }

    #[test]
    fn failed_and_late_writes_do_not_leave_untracked_settings() {
        let directory = scratch();
        let mut files = HookSettingsFiles::default();
        let missing_parent = directory.join("missing").join("settings.json");
        assert!(files
            .write(&missing_parent, "planner", b"settings")
            .is_err());
        assert!(files.owners.is_empty());
        assert_eq!(std::fs::read_dir(&directory).unwrap().count(), 0);

        files.cleanup().unwrap();
        let late = directory.join("late.json");
        assert!(files.write(&late, "planner", b"settings").is_err());
        assert!(!late.exists());
        std::fs::remove_dir(directory).unwrap();
    }

    #[test]
    fn releasing_a_terminal_removes_only_its_own_variants() {
        let directory = scratch();
        let mut files = HookSettingsFiles::default();
        let full = directory.join("full-pty1.json");
        let voice = directory.join("full-voice-pty1.json");
        let other = directory.join("full-pty2.json");
        files.write(&full, "pty1", b"settings").unwrap();
        files.write(&voice, "pty1", b"settings").unwrap();
        files.write(&other, "pty2", b"settings").unwrap();

        files.release("pty1").unwrap();

        assert!(!full.exists() && !voice.exists());
        assert!(other.exists());
        assert_eq!(files.owners.len(), 1);
        files.write(&full, "pty1", b"relaunched").unwrap();
        assert!(full.exists());
        files.cleanup().unwrap();
        std::fs::remove_dir(directory).unwrap();
    }

    #[test]
    fn releasing_a_terminal_drops_it_from_the_voice_targets() {
        let pty = format!("pty-release-{}", nanoid::nanoid!(8));
        super::super::voice_hooked_ptys().note(&pty, true);
        release_terminal_hooks(&pty);
        assert!(!super::super::voice_hooked_ptys().list().contains(&pty));
    }
}
