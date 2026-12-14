use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;

use super::capsule::redact;
use super::{HandoffArtifact, HANDOFF_ID_ATTEMPTS, MATERIALIZED_BYTE_LIMIT};

pub(super) fn validate_handoff_id(value: &str) -> Result<(), String> {
    if value.is_empty()
        || value.len() > 64
        || !value.chars().all(|character| {
            character.is_ascii_alphanumeric() || character == '-' || character == '_'
        })
    {
        return Err("invalid handoff id".to_string());
    }
    Ok(())
}

pub(super) fn finalize_materialized_content(content: &str) -> Result<String, String> {
    if content.trim().is_empty() {
        return Err("handoff content is empty".to_string());
    }
    if content.len() > MATERIALIZED_BYTE_LIMIT {
        return Err(format!(
            "handoff content exceeds {MATERIALIZED_BYTE_LIMIT} bytes"
        ));
    }
    Ok(redact(content.to_string()).0)
}

fn create_private_dir(path: &Path) -> std::io::Result<()> {
    let builder = fs::DirBuilder::new();
    #[cfg(unix)]
    let builder = {
        use std::os::unix::fs::DirBuilderExt;
        let mut builder = builder;
        builder.mode(0o700);
        builder
    };
    builder.create(path)
}

fn create_private_file(path: &Path, content: &[u8]) -> std::io::Result<()> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path)?;
    file.write_all(content)?;
    file.sync_all()
}

pub(super) fn materialize_in_root(
    root: &Path,
    content: &str,
    mut next_id: impl FnMut() -> String,
) -> Result<HandoffArtifact, String> {
    let content = finalize_materialized_content(content)?;
    fs::create_dir_all(root).map_err(|error| error.to_string())?;

    for _ in 0..HANDOFF_ID_ATTEMPTS {
        let handoff_id = next_id();
        validate_handoff_id(&handoff_id)?;
        let context_dir = root.join(&handoff_id);
        match create_private_dir(&context_dir) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error.to_string()),
        }

        let context_path = context_dir.join("context.md");
        if let Err(error) = create_private_file(&context_path, content.as_bytes()) {
            let _ = fs::remove_dir_all(&context_dir);
            return Err(error.to_string());
        }
        return Ok(HandoffArtifact {
            handoff_id,
            context_dir: context_dir.to_string_lossy().to_string(),
            context_path: context_path.to_string_lossy().to_string(),
        });
    }

    Err("could not allocate a unique handoff id".to_string())
}

// A packet written moments ago may belong to a pane that projects.json does not list yet.
pub(super) const ORPHAN_HANDOFF_MIN_AGE: std::time::Duration =
    std::time::Duration::from_secs(10 * 60);

pub(super) fn prune_in_root(root: &Path, keep: &[String], min_age: std::time::Duration) -> usize {
    let Ok(entries) = fs::read_dir(root) else {
        return 0;
    };
    let mut removed = 0;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if validate_handoff_id(&name).is_err() || keep.contains(&name) {
            continue;
        }
        let Ok(metadata) = fs::symlink_metadata(entry.path()) else {
            continue;
        };
        let old_enough = metadata
            .modified()
            .ok()
            .and_then(|modified| modified.elapsed().ok())
            .is_some_and(|age| age >= min_age);
        if metadata.is_dir() && old_enough && fs::remove_dir_all(entry.path()).is_ok() {
            removed += 1;
        }
    }
    removed
}
