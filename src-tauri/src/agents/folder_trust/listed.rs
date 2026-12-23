//! The person's list, and which folder it lets an agent trust.

use std::fs;
use std::path::{Component, Path, PathBuf};

const WORKTREE_POINTER: &str = "gitdir:";

/// The listed folders as they are on disk, links followed. One that is gone or too broad counts
/// for nothing, whatever the settings file says.
pub(super) struct TrustedFolders {
    roots: Vec<PathBuf>,
}

impl TrustedFolders {
    pub(super) fn new(listed: &[String], home: &Path) -> Self {
        Self {
            roots: listed
                .iter()
                .filter_map(|folder| allowed(Path::new(folder), home))
                .collect(),
        }
    }

    /// The folder agents ask about when they start in `folder`: the whole repository, which for a
    /// linked worktree is its main checkout, or the folder itself outside one. None unless the
    /// list covers both.
    pub(super) fn folder_to_trust(&self, folder: &Path) -> Option<PathBuf> {
        if self.roots.is_empty() {
            return None;
        }
        let folder = folder.canonicalize().ok()?;
        if !self.covers(&folder) {
            return None;
        }
        let target = checkout(&folder).unwrap_or(folder);
        self.covers(&target).then_some(target)
    }

    fn covers(&self, folder: &Path) -> bool {
        self.roots.iter().any(|root| folder.starts_with(root))
    }
}

/// The real path of a folder that may be listed: never the home folder, one that holds it, or the
/// root of a disk or of a network share.
pub(super) fn allowed(folder: &Path, home: &Path) -> Option<PathBuf> {
    if !folder.is_absolute() {
        return None;
    }
    let folder = folder.canonicalize().ok()?;
    let home = home.canonicalize().ok()?;
    let is_named = folder
        .components()
        .any(|component| matches!(component, Component::Normal(_)));
    (is_named && folder.is_dir() && !home.starts_with(&folder)).then_some(folder)
}

fn checkout(folder: &Path) -> Option<PathBuf> {
    let root = folder
        .ancestors()
        .find(|folder| folder.join(".git").exists())?;
    Some(main_checkout(root).unwrap_or_else(|| root.to_path_buf()))
}

/// A linked worktree has a `.git` file that leads to the repository it was made from.
fn main_checkout(worktree: &Path) -> Option<PathBuf> {
    let marker = worktree.join(".git");
    if !marker.is_file() {
        return None;
    }
    let pointer = fs::read_to_string(marker).ok()?;
    let folder = worktree.join(pointer.strip_prefix(WORKTREE_POINTER)?.trim());
    let shared = fs::read_to_string(folder.join("commondir")).ok()?;
    let repository = folder.join(shared.trim()).canonicalize().ok()?;
    if repository.file_name()? != ".git" {
        return None;
    }
    repository.parent().map(Path::to_path_buf)
}
