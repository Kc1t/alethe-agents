use std::path::{Path, PathBuf};

use super::skill_policy::skill_policy_path;

// `user_playbooks_path` in the skill's orchestrate.py reads the same name and variable.
const SKILL_PLAYBOOKS_FILE: &str = "alethe-playbooks.yaml";
const SKILL_PLAYBOOKS_ENV: &str = "ALETHE_ORCHESTRATE_PLAYBOOKS";
pub(super) const BUNDLED_PLAYBOOKS: &str =
    include_str!("../../assets/skills/alethe/playbooks.yaml");
const MAX_PLAYBOOKS_BYTES: usize = 1 << 20;

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillPlaybooks {
    pub(super) text: String,
    path: String,
    pub(super) custom: bool,
}

fn skill_playbooks_path() -> Result<PathBuf, String> {
    if let Some(configured) =
        std::env::var_os(SKILL_PLAYBOOKS_ENV).filter(|value| !value.is_empty())
    {
        return Ok(PathBuf::from(configured));
    }
    Ok(skill_policy_path()?.with_file_name(SKILL_PLAYBOOKS_FILE))
}

pub(super) fn read_playbooks(path: &Path) -> Result<SkillPlaybooks, String> {
    let shown = path.display().to_string();
    match std::fs::read_to_string(path) {
        Ok(text) => Ok(SkillPlaybooks {
            text,
            path: shown,
            custom: true,
        }),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(SkillPlaybooks {
            text: BUNDLED_PLAYBOOKS.to_string(),
            path: shown,
            custom: false,
        }),
        Err(error) => Err(format!("read_failed:{error}")),
    }
}

pub(super) fn write_playbooks(path: &Path, text: &str) -> Result<SkillPlaybooks, String> {
    if text.trim().is_empty() || text.len() > MAX_PLAYBOOKS_BYTES {
        return Err("invalid_playbooks".to_string());
    }
    let parent = path
        .parent()
        .ok_or_else(|| "orchestrator_playbooks_parent_missing".to_string())?;
    std::fs::create_dir_all(parent).map_err(|error| format!("mkdir_failed:{error}"))?;
    let staging = path.with_extension("yaml.tmp");
    std::fs::write(&staging, text).map_err(|error| format!("write_failed:{error}"))?;
    if let Err(error) = std::fs::rename(&staging, path) {
        let _ = std::fs::remove_file(&staging);
        return Err(format!("write_failed:{error}"));
    }
    read_playbooks(path)
}

// The person's copy is moved aside, never deleted: a file that no longer parses may still be fixable.
pub(super) fn reset_playbooks(path: &Path) -> Result<SkillPlaybooks, String> {
    if path.exists() {
        std::fs::rename(path, path.with_extension("yaml.bak"))
            .map_err(|error| format!("backup_failed:{error}"))?;
    }
    write_playbooks(path, BUNDLED_PLAYBOOKS)
}

#[tauri::command]
pub fn orchestrator_reset_playbooks() -> Result<SkillPlaybooks, String> {
    reset_playbooks(&skill_playbooks_path()?)
}

/// The playbooks the skill plans with: the person's copy, or the bundled file until they save one.
#[tauri::command(async)]
pub fn orchestrator_playbooks() -> Result<SkillPlaybooks, String> {
    read_playbooks(&skill_playbooks_path()?)
}

#[tauri::command]
pub fn orchestrator_save_playbooks(text: String) -> Result<SkillPlaybooks, String> {
    write_playbooks(&skill_playbooks_path()?, &text)
}
