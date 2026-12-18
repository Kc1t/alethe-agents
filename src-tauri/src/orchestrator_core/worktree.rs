//! Isolated git worktrees for workers delegated with `isolate`.

use super::*;

pub(super) fn git(cwd: &std::path::Path, args: &[&str]) -> Result<String, String> {
    let mut command = Command::new("git");
    command.args(args).current_dir(cwd).stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let output = command
        .output()
        .map_err(|error| format!("git not available: {error}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

/// Same path/branch convention as `worktrees.rs` (`<repo>/.alethe/worktrees/<id>/`,
/// `alethe/agent-<id>`) on purpose, so its functions can later commit/fetch/remove this worktree —
/// this module stays crate-free (see file header), so it can't call `worktrees.rs` directly.
pub(super) fn isolate_worktree(cwd: &str, job_id: &str) -> Result<String, String> {
    let origin = PathBuf::from(cwd);
    let root = git(&origin, &["rev-parse", "--show-toplevel"])
        .map_err(|error| format!("isolate needs a git repository at {cwd}: {error}"))?;
    let root = PathBuf::from(root.replace('/', std::path::MAIN_SEPARATOR_STR));
    let base = root.join(".alethe").join("worktrees");
    std::fs::create_dir_all(&base)
        .map_err(|error| format!("could not create {}: {error}", base.display()))?;
    // Job counters restart per build (dev and installed keep separate ones), so ids alone collide.
    let id = format!("{job_id}-{}", worktree_suffix());
    let target = base.join(&id);
    if target.exists() {
        return Err(format!(
            "a worktree folder already exists at {}",
            target.display()
        ));
    }
    let branch = format!("alethe/agent-{id}");
    if git(
        &root,
        &[
            "rev-parse",
            "--verify",
            "--quiet",
            &format!("refs/heads/{branch}"),
        ],
    )
    .is_ok()
    {
        return Err(format!(
            "branch {branch} already exists in {}",
            root.display()
        ));
    }
    git(
        &root,
        &[
            "worktree",
            "add",
            "-b",
            &branch,
            &target.to_string_lossy(),
            "HEAD",
        ],
    )
    .map_err(|error| {
        format!(
            "git could not add a worktree at {}: {error}",
            target.display()
        )
    })?;
    Ok(target.to_string_lossy().into_owned())
}

pub(super) fn worktree_suffix() -> String {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    let mut hasher = RandomState::new().build_hasher();
    hasher.write_u128(
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|elapsed| elapsed.as_nanos())
            .unwrap_or_default(),
    );
    format!("{:06x}", hasher.finish() & 0xff_ffff)
}
