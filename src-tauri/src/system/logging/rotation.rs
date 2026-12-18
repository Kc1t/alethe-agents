//! Size caps for the append-only logs. A log that passes its cap moves to `<name>.1`, replacing the
//! copy kept from the previous rotation, so each log takes at most about twice its cap on disk.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

/// The size at which `app-events.log`, `resource.log`, `spawn.log` and `9router.log` rotate.
pub const MAX_LOG_BYTES: u64 = 5 * 1024 * 1024;

/// The suffix of the one older copy kept beside a rotated log.
const ROTATED_SUFFIX: &str = ".1";

/// `<name>.1` beside `path`.
pub fn rotated_path(path: &Path) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(ROTATED_SUFFIX);
    path.with_file_name(name)
}

/// Moves `path` to `<name>.1` when it holds `limit` bytes or more. Returns whether it moved.
pub fn rotate_if_over(path: &Path, limit: u64) -> bool {
    match fs::metadata(path) {
        Ok(metadata) if metadata.len() >= limit => rotate(path),
        _ => false,
    }
}

fn rotate(path: &Path) -> bool {
    let older = rotated_path(path);
    // `rename` replaces the target on every platform, but a read-only leftover would not be.
    let _ = fs::remove_file(&older);
    fs::rename(path, older).is_ok()
}

/// Opens `path` for appending, creating its folder, after rotating it if it passed `limit`. For
/// logs written now and then, which open the file for each line.
pub fn open_capped(path: &Path, limit: u64) -> std::io::Result<fs::File> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    rotate_if_over(path, limit);
    fs::OpenOptions::new().create(true).append(true).open(path)
}

/// A log whose file stays open between lines and rotates once the next line would pass `limit`.
pub struct KeptLog {
    file: Option<(PathBuf, fs::File)>,
    written: u64,
    limit: u64,
}

impl KeptLog {
    pub const fn new(limit: u64) -> Self {
        Self {
            file: None,
            written: 0,
            limit,
        }
    }

    /// Appends `line` to `path` as one write, reopening the file once if a write fails (for
    /// example after its folder was removed).
    pub fn append(&mut self, path: &Path, line: &str) {
        let bytes = line.as_bytes();
        let incoming = bytes.len() as u64;
        let fits = self.file.as_ref().is_some_and(|(at, _)| at == path)
            && self.written + incoming <= self.limit;
        if !fits && !self.open(path, incoming) {
            return;
        }
        for attempt in 0..2 {
            let Some((_, handle)) = self.file.as_mut() else {
                return;
            };
            if handle.write_all(bytes).is_ok() {
                self.written += incoming;
                return;
            }
            if attempt == 1 || !self.open(path, incoming) {
                self.file = None;
                return;
            }
        }
    }

    /// Opens `path`, first moving it aside if `incoming` more bytes would take it past the cap.
    fn open(&mut self, path: &Path, incoming: u64) -> bool {
        // Closed first: Windows refuses to rename a file that is still open without sharing.
        self.file = None;
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let current = fs::metadata(path)
            .map(|metadata| metadata.len())
            .unwrap_or(0);
        if current > 0 && current + incoming > self.limit {
            rotate(path);
        }
        let Ok(handle) = fs::OpenOptions::new().create(true).append(true).open(path) else {
            return false;
        };
        self.written = handle
            .metadata()
            .map(|metadata| metadata.len())
            .unwrap_or(0);
        self.file = Some((path.to_path_buf(), handle));
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "alethe-log-rotation-{label}-{}",
            nanoid::nanoid!(8)
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn the_older_copy_sits_beside_the_log() {
        assert_eq!(
            rotated_path(Path::new("logs/app-events.log")),
            PathBuf::from("logs/app-events.log.1")
        );
    }

    #[test]
    fn a_log_under_its_cap_stays_put() {
        let dir = temp_dir("under");
        let path = dir.join("spawn.log");
        fs::write(&path, "1234").unwrap();
        assert!(!rotate_if_over(&path, 5));
        assert!(!rotate_if_over(&dir.join("missing.log"), 0));
        assert_eq!(fs::read_to_string(&path).unwrap(), "1234");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_full_log_replaces_the_older_copy() {
        let dir = temp_dir("over");
        let path = dir.join("9router.log");
        fs::write(rotated_path(&path), "oldest").unwrap();
        fs::write(&path, "12345").unwrap();
        assert!(rotate_if_over(&path, 5));
        assert!(!path.exists());
        assert_eq!(fs::read_to_string(rotated_path(&path)).unwrap(), "12345");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn opening_a_full_log_starts_a_new_file() {
        let dir = temp_dir("open").join("nested");
        let path = dir.join("spawn.log");
        fs::create_dir_all(&dir).unwrap();
        fs::write(&path, "0123456789").unwrap();
        let mut file = open_capped(&path, 10).unwrap();
        file.write_all(b"new").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "new");
        assert_eq!(
            fs::read_to_string(rotated_path(&path)).unwrap(),
            "0123456789"
        );
        let _ = fs::remove_dir_all(dir.parent().unwrap());
    }

    #[test]
    fn a_kept_log_rotates_before_the_line_that_would_pass_its_cap() {
        let dir = temp_dir("kept");
        let path = dir.join("app-events.log");
        let mut log = KeptLog::new(10);
        log.append(&path, "aaaa\n");
        log.append(&path, "bbbb\n");
        log.append(&path, "cccc\n");
        assert_eq!(fs::read_to_string(&path).unwrap(), "cccc\n");
        assert_eq!(
            fs::read_to_string(rotated_path(&path)).unwrap(),
            "aaaa\nbbbb\n"
        );
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_kept_log_counts_what_the_file_already_held() {
        let dir = temp_dir("existing");
        let path = dir.join("resource.log");
        fs::write(&path, "12345678").unwrap();
        let mut log = KeptLog::new(10);
        log.append(&path, "abc\n");
        assert_eq!(fs::read_to_string(&path).unwrap(), "abc\n");
        assert_eq!(fs::read_to_string(rotated_path(&path)).unwrap(), "12345678");
        let _ = fs::remove_dir_all(dir);
    }
}
