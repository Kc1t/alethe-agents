//! The merge environment on disk: ids, paths, the metadata file, events and the agent's prompt.

use super::MergeMeta;
use crate::git::merge_analyzer::{class_strategy, merge_envs_dir, ConflictFile};
use std::path::{Path, PathBuf};

pub(super) const PROMPT_FILE: &str = "ALETHE_CONFLICT.md";

pub(super) fn validate_env_id(id: &str) -> Result<(), String> {
    if id.is_empty()
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("invalid_env_id".to_string());
    }
    Ok(())
}

pub(super) fn env_dir(root: &Path, id: &str) -> PathBuf {
    merge_envs_dir(root).join(id)
}

pub(super) fn meta_path(root: &Path, id: &str) -> PathBuf {
    merge_envs_dir(root).join(format!("{id}.json"))
}

pub(super) fn read_meta(root: &Path, id: &str) -> Result<MergeMeta, String> {
    let raw = std::fs::read_to_string(meta_path(root, id))
        .map_err(|_| "merge_env_not_found".to_string())?;
    serde_json::from_str(&raw).map_err(|e| format!("invalid_merge_meta:{e}"))
}

pub(super) fn emit(event_type: &str, meta: &MergeMeta, data: serde_json::Value) {
    crate::system::event_bus::publish_event_simple(
        event_type,
        &format!("merge-{}", meta.id),
        meta.project_id.clone(),
        None,
        data,
    );
}

pub(super) fn build_prompt(meta: &MergeMeta, conflicts: &[ConflictFile]) -> String {
    let mut lines = vec![
        "# Merge conflict resolution (Alethe)".to_string(),
        String::new(),
        format!("Merge from `{}` into `{}`. This directory is an EPHEMERAL environment for this integration only.", meta.source, meta.target),
        String::new(),
        "## Rules (locked scope)".to_string(),
        "- Resolve ONLY the conflicts listed below. Nothing beyond that.".to_string(),
        "- NEVER implement features, change requirements, or change architecture.".to_string(),
        "- Preserve the intent of BOTH branches; confirm nothing was lost.".to_string(),
        "- When done, just save the resolved files (no commit — Alethe commits after validation).".to_string(),
        String::new(),
        "## Conflicted files".to_string(),
    ];
    for conflict in conflicts {
        lines.push(format!(
            "- `{}` — {:?}: {}",
            conflict.path,
            conflict.class,
            class_strategy(conflict.class)
        ));
    }
    lines.push(String::new());
    lines.push(
        "Use `git diff` in this directory to see the markers (`<<<<<<<`/`>>>>>>>`).".to_string(),
    );
    lines.join("\n")
}
