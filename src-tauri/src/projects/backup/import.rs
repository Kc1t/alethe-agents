//! Importing a backup. The archive is unpacked and checked in a folder of its own first, and what
//! it replaces is kept in a dated folder, so an import that stops halfway leaves the profile as it
//! was.

use std::fs;
use std::io::{self, Read, Seek};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::Value;
use tauri::AppHandle;
use zip::ZipArchive;

use super::{
    is_device_bound_entry, is_manifest_entry, is_runtime_archive_entry, read_manifest, sessions,
    ImportReport,
};
use crate::system::archive_entry::safe_entry_path;
use crate::system::paths::app_data_dir;

/// Inside the profile: moving a file there is a rename, and deleting the profile deletes it too.
pub(super) const KEPT_DIR: &str = "import-backups";
const STAGING_PREFIX: &str = "incoming-";
const MAX_KEPT: usize = 3;
const PROJECTS_FILE: &str = "projects.json";
/// State that must not survive the import when the backup does not carry it.
const CLEARED: &[&str] = &["scrollback", "activity-stats.json"];

pub(super) fn import_backup_inner(
    app: AppHandle,
    source_path: String,
) -> Result<ImportReport, String> {
    let dir = app_data_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let profile_id = crate::projects::profiles::ensure_profiles_index(&app)?.active_profile_id;

    let file = fs::File::open(&source_path).map_err(|e| e.to_string())?;
    let mut archive = ZipArchive::new(file).map_err(|e| e.to_string())?;
    let manifest = read_manifest(&mut archive);

    replace_profile(&dir, &mut archive, || {
        crate::integrations::spotify::migrate_profile_plaintext_files(
            &dir,
            &profile_id,
            &crate::system::secure_store::OsSecretStore,
        )?;
        crate::projects::cloud_sync::reset_sync_state(&dir)
    })?;

    let mut report = ImportReport {
        agent_sessions: restore_sessions(&mut archive),
        ..ImportReport::default()
    };
    if let Some(manifest) = manifest {
        report.local_storage = manifest.local_storage;
        if let Some(name) = manifest.profile_name.filter(|name| !name.trim().is_empty()) {
            // A name another profile already uses keeps the current one.
            if crate::projects::profiles::rename_profile_state(&app, &profile_id, name.clone())
                .is_ok()
            {
                report.profile_name = Some(name);
            }
        }
    }
    Ok(report)
}

/// Swaps the profile's files for the archive's. `finish` runs on the new files; when it fails, or
/// anything before it does, the profile goes back to the files it had.
fn replace_profile<R: Read + Seek>(
    dir: &Path,
    archive: &mut ZipArchive<R>,
    finish: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    let kept_root = dir.join(KEPT_DIR);
    remove_abandoned_staging(&kept_root);
    let staging = kept_root.join(format!("{STAGING_PREFIX}{}", nanoid::nanoid!(8)));
    let result = unpack(archive, &staging).and_then(|()| {
        let mut swap = Swap::new(dir, kept_root.join(timestamp()));
        let done = swap.run(&staging).and_then(|()| finish());
        if done.is_err() {
            swap.undo();
        }
        done
    });
    let _ = fs::remove_dir_all(&staging);
    if result.is_ok() {
        prune_kept(&kept_root);
    }
    // Only when nothing is kept in it.
    let _ = fs::remove_dir(&kept_root);
    result
}

fn unpack<R: Read + Seek>(archive: &mut ZipArchive<R>, staging: &Path) -> Result<(), String> {
    fs::create_dir_all(staging).map_err(|e| e.to_string())?;
    for index in 0..archive.len() {
        let mut entry = archive.by_index(index).map_err(|e| e.to_string())?;
        if entry.is_dir() {
            continue;
        }
        let entry_name = entry.name().to_string();
        let relative = match safe_entry_path(&entry_name) {
            Ok(relative) => relative,
            Err(reason) => {
                eprintln!("backup: entry left out of the import: {reason}");
                continue;
            }
        };
        if !belongs_to_profile(&relative) {
            continue;
        }
        let target = staging.join(&relative);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut out = fs::File::create(&target).map_err(|e| e.to_string())?;
        // Reading to the end is what checks the entry against its checksum.
        io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
    }

    let projects = staging.join(PROJECTS_FILE);
    if !projects.is_file() {
        return Err("backup_missing_projects".to_string());
    }
    fs::read_to_string(projects)
        .ok()
        .and_then(|content| serde_json::from_str::<Value>(&content).ok())
        .map(|_| ())
        .ok_or_else(|| "invalid_projects_file".to_string())
}

/// WebView caches, data tied to the computer it came from, the manifest and the agents'
/// transcripts stay out of the profile.
fn belongs_to_profile(relative: &Path) -> bool {
    let name = relative.to_string_lossy();
    !(is_runtime_archive_entry(&name)
        || is_device_bound_entry(&name)
        || is_manifest_entry(&name)
        || sessions::is_session_entry(&name))
}

fn restore_sessions<R: Read + Seek>(archive: &mut ZipArchive<R>) -> sessions::ImportedSessions {
    let mut restored = sessions::ImportedSessions::default();
    for index in 0..archive.len() {
        if let Ok(mut entry) = archive.by_index(index) {
            restored.take(&mut entry);
        }
    }
    restored
}

/// The replacement in progress. One name can be in both lists: a cleared file the archive brings
/// back.
struct Swap<'a> {
    dir: &'a Path,
    kept: PathBuf,
    /// Files whose old contents are safe in `kept`.
    moved_out: Vec<PathBuf>,
    /// Files written, or about to be, from the archive.
    placed: Vec<PathBuf>,
}

impl<'a> Swap<'a> {
    fn new(dir: &'a Path, kept: PathBuf) -> Self {
        Self {
            dir,
            kept,
            moved_out: Vec::new(),
            placed: Vec::new(),
        }
    }

    fn run(&mut self, staging: &Path) -> Result<(), String> {
        for root in CLEARED {
            for relative in files_under(self.dir, Path::new(root)).map_err(|e| e.to_string())? {
                let live = self.dir.join(&relative);
                put(&live, &self.kept.join(&relative)).map_err(|e| e.to_string())?;
                self.moved_out.push(relative);
                remove_if_present(&live).map_err(|e| e.to_string())?;
            }
        }

        let mut incoming = files_under(staging, Path::new("")).map_err(|e| e.to_string())?;
        incoming.sort();
        // Last: until it lands, the profile still opens with the projects it had.
        incoming.sort_by_key(|relative| relative == Path::new(PROJECTS_FILE));
        for relative in incoming {
            self.place(staging, relative).map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    fn place(&mut self, staging: &Path, relative: PathBuf) -> io::Result<()> {
        let live = self.dir.join(&relative);
        let kept = self.kept.join(&relative);
        if live.is_dir() {
            return Err(io::Error::other(format!(
                "{} is a folder in the profile",
                relative.display()
            )));
        }
        if relative == Path::new(PROJECTS_FILE) && live.exists() {
            // Copied, so there is no moment without a projects file.
            copy(&live, &kept)?;
            self.moved_out.push(relative.clone());
        } else if live.symlink_metadata().is_ok() {
            put(&live, &kept)?;
            self.moved_out.push(relative.clone());
        }
        self.placed.push(relative.clone());
        put(&staging.join(&relative), &live)
    }

    fn undo(self) {
        let mut restored = true;
        let mut check = |relative: &Path, result: io::Result<()>| {
            if let Err(error) = result {
                restored = false;
                eprintln!("backup: could not put {} back: {error}", relative.display());
            }
        };
        // Decided while `kept` is still whole: once a file goes back, it no longer shows there.
        for relative in &self.placed {
            if self.kept.join(relative).symlink_metadata().is_err() {
                check(relative, remove_if_present(&self.dir.join(relative)));
            }
        }
        for relative in self.moved_out.iter().rev() {
            let result = put(&self.kept.join(relative), &self.dir.join(relative));
            check(relative, result);
        }
        // Otherwise it still holds the only copy of something.
        if restored {
            let _ = fs::remove_dir_all(&self.kept);
        }
    }
}

/// Moves a file over `to`. When a rename is refused, as on Windows for a file another process has
/// open, the contents are copied and `from` stays.
fn put(from: &Path, to: &Path) -> io::Result<()> {
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::rename(from, to).or_else(|_| copy(from, to))
}

fn copy(from: &Path, to: &Path) -> io::Result<()> {
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::copy(from, to).map(|_| ())
}

fn remove_if_present(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    }
}

/// Every file at or below `root.join(relative)`, relative to `root`. Links are not followed.
fn files_under(root: &Path, relative: &Path) -> io::Result<Vec<PathBuf>> {
    let path = root.join(relative);
    let Ok(metadata) = path.symlink_metadata() else {
        return Ok(Vec::new());
    };
    if !metadata.is_dir() {
        return Ok(vec![relative.to_path_buf()]);
    }
    let mut files = Vec::new();
    for entry in fs::read_dir(&path)? {
        files.extend(files_under(root, &relative.join(entry?.file_name()))?);
    }
    Ok(files)
}

/// Left by an import that was interrupted while it unpacked.
fn remove_abandoned_staging(kept_root: &Path) {
    for path in children(kept_root) {
        if file_name(&path).starts_with(STAGING_PREFIX) {
            let _ = fs::remove_dir_all(path);
        }
    }
}

fn prune_kept(kept_root: &Path) {
    let mut kept: Vec<PathBuf> = children(kept_root)
        .into_iter()
        .filter(|path| !file_name(path).starts_with(STAGING_PREFIX))
        .collect();
    // The names are timestamps, so the oldest sort first.
    kept.sort();
    let extra = kept.len().saturating_sub(MAX_KEPT);
    for path in kept.into_iter().take(extra) {
        let _ = fs::remove_dir_all(path);
    }
}

fn children(dir: &Path) -> Vec<PathBuf> {
    fs::read_dir(dir)
        .map(|entries| entries.flatten().map(|entry| entry.path()).collect())
        .unwrap_or_default()
}

fn file_name(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// UTC, down to the millisecond so two imports in a row never share a folder.
fn timestamp() -> String {
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as i64)
        .unwrap_or_default();
    chrono::DateTime::from_timestamp_millis(millis)
        .unwrap_or_default()
        .format("%Y%m%d-%H%M%S-%3f")
        .to_string()
}

#[cfg(test)]
#[path = "import_tests.rs"]
mod tests;
