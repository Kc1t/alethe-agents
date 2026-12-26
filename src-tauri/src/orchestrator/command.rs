//! The `/orchestrate` command of a Claude terminal.
//!
//! Claude Code reads commands from any folder it is given with `--add-dir`, so this one is handed
//! over per session instead of being installed in the person's own configuration.

use std::path::{Path, PathBuf};

use tauri::AppHandle;

const COMMAND: &str = include_str!("../../assets/orchestrate-command.md");
const COMMAND_FILE: &str = ".claude/skills/orchestrate/SKILL.md";

/// The command with one kind of line ending: a Windows checkout may build it in with the other.
fn command_text() -> String {
    COMMAND.replace("\r\n", "\n")
}

/// Writes the command under `base` and returns the folder to hand to Claude. A file that is already
/// right is left alone: every session shares it, and one may be reading it.
fn write_command(base: &Path) -> Result<PathBuf, String> {
    let dir = base.join("claude-commands");
    let file = dir.join(COMMAND_FILE);
    let text = command_text();
    if std::fs::read_to_string(&file).is_ok_and(|current| current == text) {
        return Ok(dir);
    }
    let parent = file.parent().unwrap_or(&dir);
    std::fs::create_dir_all(parent).map_err(|error| format!("write_failed:{error}"))?;
    std::fs::write(&file, text).map_err(|error| format!("write_failed:{error}"))?;
    Ok(dir)
}

#[tauri::command(async)]
pub fn orchestrate_command_dir(app: AppHandle) -> Result<String, String> {
    let dir = write_command(&crate::system::paths::app_data_dir(&app)?)?;
    Ok(dir.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_command_is_written_once_and_repaired_when_it_changed() {
        let base = std::env::temp_dir().join(format!("alethe-command-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);

        let dir = write_command(&base).expect("written");
        let file = dir.join(COMMAND_FILE);
        let written = std::fs::read_to_string(&file).expect("the command");
        assert!(written.starts_with("---\nname: orchestrate\n"), "{written}");
        assert!(written.contains("$ARGUMENTS"), "{written}");

        std::fs::write(&file, "edited").expect("an edit");
        write_command(&base).expect("written again");
        assert_eq!(
            std::fs::read_to_string(&file).expect("the command"),
            command_text()
        );
        let _ = std::fs::remove_dir_all(&base);
    }
}
