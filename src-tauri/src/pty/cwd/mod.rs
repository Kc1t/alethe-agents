use portable_pty::{Child, CommandBuilder, SlavePty};
use std::path::Path;

/// Prefix of the error returned when a caller requested a folder that cannot host the PTY.
pub const CWD_UNAVAILABLE_PREFIX: &str = "cwd_unavailable:";

/// Reject an unusable explicit directory while preserving the platform default for no CWD.
pub(crate) fn resolve_requested_cwd(cwd: Option<String>) -> Result<Option<String>, String> {
    let Some(requested) = cwd else {
        return Ok(None);
    };
    if requested.trim().is_empty() {
        return Ok(None);
    }
    if !crate::system::wsl::path_is_dir(&requested) {
        return Err(format!("{CWD_UNAVAILABLE_PREFIX}{requested}"));
    }
    Ok(Some(requested))
}

/// Spawn `command` on the PTY, in `cwd` when one was resolved.
pub(crate) fn spawn_in_resolved_cwd(
    slave: &(dyn SlavePty + Send),
    mut command: CommandBuilder,
    cwd: Option<&str>,
) -> Result<Box<dyn Child + Send + Sync>, String> {
    if let Some(value) = cwd {
        command.cwd(crate::git::worktrees::git_arg(Path::new(value)));
    }
    slave
        .spawn_command(command)
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests;
