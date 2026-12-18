use super::*;

/// Holds a profile's folder between its removal from the index and the deletion of its keychain
/// secrets. It sits beside `profiles/`, not inside it, so profile discovery never takes it for a
/// profile.
const DELETING_DIR_NAME: &str = "profiles-deleting";

pub(super) fn staged_dir(root: &Path, id: &str) -> PathBuf {
    root.join(DELETING_DIR_NAME).join(id)
}

/// Moves a profile's folder out of `profiles/` in one rename. A folder with a file still open
/// (the managed ai-memory binary or its database, on Windows) fails here as a whole, before
/// anything is deleted, instead of half way through a recursive delete. `None` when the profile
/// has no folder.
pub(super) fn stage_profile_dir(root: &Path, id: &str) -> Result<Option<PathBuf>, String> {
    let source = profile_dir(root, id);
    if !source.exists() {
        return Ok(None);
    }
    let staged = staged_dir(root, id);
    if staged.exists() {
        // Left by an earlier deletion whose cleanup failed; the rename below reports it if it stays.
        let _ = fs::remove_dir_all(&staged);
    }
    if let Some(parent) = staged.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    fs::rename(&source, &staged).map_err(|error| error.to_string())?;
    Ok(Some(staged))
}

/// Puts a staged folder back, when the index could not be updated after staging it.
pub(super) fn unstage_profile_dir(root: &Path, id: &str, staged: &Path) -> Result<(), String> {
    fs::rename(staged, profile_dir(root, id)).map_err(|error| error.to_string())
}

/// Deletes the keychain secrets of a profile that is already out of the index, reading which ones
/// exist from its folder (`dir`), then the folder itself when it was staged. Every step runs even
/// if an earlier one fails: the profile is gone, so there is nothing left to retry from. Returns
/// the failed steps with their errors.
pub(super) fn delete_profile_leftovers(
    id: &str,
    dir: &Path,
    staged: bool,
) -> Vec<(&'static str, String)> {
    let mut failures = Vec::new();
    let mut run = |step: &'static str, result: Result<(), String>| {
        if let Err(error) = result {
            failures.push((step, error));
        }
    };
    if dir.join("github_sync.json").is_file() {
        run(
            "github_sync",
            crate::system::secure_store::delete_github_sync_token(id),
        );
    }
    if dir.join("cloud_sync.json").is_file() {
        run(
            "cloud_sync",
            crate::projects::cloud_sync::delete_profile_session(id),
        );
    }
    run(
        "spotify",
        crate::integrations::spotify::delete_profile_secrets(id),
    );
    run(
        "voice_providers",
        crate::voice_providers::keys::delete_profile_keys(id),
    );
    run(
        "openrouter",
        crate::voice_providers::keys::delete_secret(
            id,
            crate::system::secure_store::SecretKind::OpenrouterManagementKey,
        ),
    );
    run(
        "voice_servers",
        crate::voice_servers::delete_profile_keys(id, dir),
    );
    if staged {
        run(
            "folder",
            fs::remove_dir_all(dir).map_err(|error| error.to_string()),
        );
    }
    failures
}
