use std::io::Read;
use std::path::Path;

use crate::system::archive_entry::safe_entry_path;

use super::release::{MAX_ENTRIES, MAX_UNPACKED_BYTES};

/// Unpacks a `.tar.gz` release, refusing any entry whose path leaves `destination`.
///
/// The same rule `extract_zip` applies, through the same `safe_entry_path`: an archive from the
/// internet does not choose where its files land.
pub fn extract_tar_gz(bytes: &[u8], destination: &Path) -> Result<(), String> {
    extract_tar_gz_bounded(bytes, destination, MAX_ENTRIES, MAX_UNPACKED_BYTES)
}

// Recognize only archive root entries.
pub(super) fn is_archive_root(name: &str) -> bool {
    name.replace('\\', "/")
        .split('/')
        .all(|part| part.is_empty() || part == ".")
}

/// Bounded variant of extract_tar_gz, with configurable limits for different callers.
/// Counts actual bytes written (not header claims) and refuses when entry count or
/// unpacked bytes exceed the limits.
pub fn extract_tar_gz_bounded(
    bytes: &[u8],
    destination: &Path,
    max_entries: usize,
    max_bytes: u64,
) -> Result<(), String> {
    let decoder = flate2::read::GzDecoder::new(bytes);
    let mut archive = tar::Archive::new(decoder);
    std::fs::create_dir_all(destination).map_err(|e| format!("mkdir_failed:{e}"))?;
    let mut entry_count: usize = 0;
    let mut written: u64 = 0;
    for entry in archive
        .entries()
        .map_err(|e| format!("tar_read_failed:{e}"))?
    {
        entry_count += 1;
        if entry_count > max_entries {
            return Err("tar_too_many_entries".to_string());
        }
        let mut entry = entry.map_err(|e| format!("tar_read_failed:{e}"))?;
        let name = entry.path().map_err(|e| format!("tar_read_failed:{e}"))?;
        let name = name.to_string_lossy();
        // `tar -C dir .` stores the folder itself as `./`, which is `destination` already.
        if entry.header().entry_type().is_dir() && is_archive_root(&name) {
            continue;
        }
        let target = destination.join(safe_entry_path(&name)?);
        if entry.header().entry_type().is_dir() {
            std::fs::create_dir_all(&target).map_err(|e| format!("mkdir_failed:{e}"))?;
            continue;
        }
        if !entry.header().entry_type().is_file() {
            return Err("tar_entry_not_a_file".to_string());
        }
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("mkdir_failed:{e}"))?;
        }
        let mut body = Vec::new();
        entry
            .read_to_end(&mut body)
            .map_err(|e| format!("tar_read_failed:{e}"))?;
        written = written.saturating_add(body.len() as u64);
        if written > max_bytes {
            return Err("tar_too_large".to_string());
        }
        std::fs::write(&target, &body).map_err(|e| format!("write_failed:{e}"))?;
    }
    Ok(())
}

/// Runs after extraction, so a failure partway through — a cap tripped, a corrupt archive — leaves
/// nothing behind either. Without this, only the "binary missing" path cleaned up, and a plain
/// extraction error would leave whatever was written so far sitting in `dir`; harmless in practice,
/// since the next install removes `dir` first, but no failure path should rely on the next one.
pub(super) fn cleanup_on_extract_failure(
    dir: &Path,
    result: Result<(), String>,
) -> Result<(), String> {
    if result.is_err() {
        let _ = std::fs::remove_dir_all(dir);
    }
    result
}
