//! Brings the executable that is running up to date after a deb/rpm update. The package manager only
//! writes to `/usr/bin`, so an app started from a copy elsewhere would relaunch the old version.

use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};

use tauri::utils::config::BundleType;
use tauri::utils::platform::bundle_type;
use tauri::{AppHandle, Manager};

const PACKAGED_APP: &str = "/usr/bin/alethe";
const HELPER_NAME: &str = "alethe-orchestrator-mcp";
const STAGED_SUFFIX: &str = ".update-tmp";
/// Matched by `updateFailureReason` in `src/lib/platform/updater.ts`.
const NOT_REPLACED_ERROR: &str = "running_copy_not_replaced";

pub fn sync_with_package(app: &AppHandle) -> Result<(), String> {
    // A development build must not be overwritten by a release
    if cfg!(debug_assertions) || !matches!(bundle_type(), Some(BundleType::Deb | BundleType::Rpm)) {
        return Ok(());
    }
    let running = tauri::process::current_binary(&app.env()).map_err(|error| error.to_string())?;
    replace_copy(Path::new(PACKAGED_APP), &running).map_err(|error| {
        eprintln!("[update] could not replace {}: {error}", running.display());
        format!("{NOT_REPLACED_ERROR}:{}", running.display())
    })
}

fn replace_copy(packaged: &Path, running: &Path) -> io::Result<()> {
    let packaged = packaged.canonicalize()?;
    if running.canonicalize().is_ok_and(|path| path == packaged) {
        return Ok(());
    }

    let mut targets = Vec::new();
    let helper = running.with_file_name(HELPER_NAME);
    let packaged_helper = packaged.with_file_name(HELPER_NAME);
    if helper.exists() && packaged_helper.exists() {
        targets.push((packaged_helper, helper));
    }
    targets.push((packaged, running.to_path_buf()));

    // Everything is staged before the first rename, so a full disk leaves the old copy working
    let staged: Vec<PathBuf> = targets.iter().map(|(_, to)| staged_path(to)).collect();
    let result = targets
        .iter()
        .zip(&staged)
        .try_for_each(|((from, _), temp)| {
            fs::copy(from, temp)?;
            File::open(temp)?.sync_all()
        })
        .and_then(|()| {
            // A rename, not a write: Linux refuses to write to an executable that is running
            targets
                .iter()
                .zip(&staged)
                .try_for_each(|((_, to), temp)| fs::rename(temp, to))
        });
    if result.is_err() {
        for temp in &staged {
            let _ = fs::remove_file(temp);
        }
    }
    result
}

fn staged_path(target: &Path) -> PathBuf {
    let mut name = target.as_os_str().to_owned();
    name.push(STAGED_SUFFIX);
    PathBuf::from(name)
}

#[cfg(test)]
mod tests {
    use std::os::unix::fs::PermissionsExt;

    use super::*;

    struct Dirs {
        root: PathBuf,
        packaged: PathBuf,
        running: PathBuf,
    }

    impl Dirs {
        fn new(label: &str) -> Self {
            let root = std::env::temp_dir().join(format!(
                "alethe-running-copy-{label}-{}",
                std::process::id()
            ));
            let _ = fs::remove_dir_all(&root);
            for dir in ["package", "copy"] {
                fs::create_dir_all(root.join(dir)).unwrap();
            }
            let packaged = root.join("package/alethe");
            fs::write(&packaged, "new").unwrap();
            fs::set_permissions(&packaged, fs::Permissions::from_mode(0o755)).unwrap();
            fs::write(root.join("package").join(HELPER_NAME), "new helper").unwrap();
            let running = root.join("copy/alethe");
            Self {
                root,
                packaged,
                running,
            }
        }
    }

    impl Drop for Dirs {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    #[test]
    fn replaces_a_copy_while_it_is_running() {
        let dirs = Dirs::new("running");
        fs::copy("/bin/sleep", &dirs.running).unwrap();
        let helper = dirs.running.with_file_name(HELPER_NAME);
        fs::write(&helper, "old helper").unwrap();
        let mut child = std::process::Command::new(&dirs.running)
            .arg("30")
            .spawn()
            .unwrap();

        let result = replace_copy(&dirs.packaged, &dirs.running);
        let _ = child.kill();
        let _ = child.wait();

        result.unwrap();
        assert_eq!(fs::read_to_string(&dirs.running).unwrap(), "new");
        assert_eq!(fs::read_to_string(&helper).unwrap(), "new helper");
        let mode = fs::metadata(&dirs.running).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o755);
        assert_eq!(fs::read_dir(dirs.root.join("copy")).unwrap().count(), 2);
    }

    #[test]
    fn leaves_the_packaged_app_alone_when_it_is_the_one_running() {
        let dirs = Dirs::new("same");
        std::os::unix::fs::symlink(&dirs.packaged, &dirs.running).unwrap();

        replace_copy(&dirs.packaged, &dirs.running).unwrap();

        assert!(fs::symlink_metadata(&dirs.running).unwrap().is_symlink());
        assert_eq!(fs::read_to_string(&dirs.packaged).unwrap(), "new");
    }

    #[test]
    fn a_failed_copy_keeps_the_old_app_and_leaves_no_staged_file() {
        let dirs = Dirs::new("failed");
        fs::write(&dirs.running, "old").unwrap();
        fs::write(dirs.running.with_file_name(HELPER_NAME), "old helper").unwrap();
        // A directory in the way of the staged app makes the copy fail
        fs::create_dir(staged_path(&dirs.running)).unwrap();

        assert!(replace_copy(&dirs.packaged, &dirs.running).is_err());

        let helper = dirs.running.with_file_name(HELPER_NAME);
        assert_eq!(fs::read_to_string(&dirs.running).unwrap(), "old");
        assert_eq!(fs::read_to_string(&helper).unwrap(), "old helper");
        assert!(!staged_path(&helper).exists());
    }
}
